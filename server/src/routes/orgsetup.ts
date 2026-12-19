import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, gte, isNull, lt, ne } from 'drizzle-orm';
import {
  BranchRequest,
  DepartmentRequest,
  DoctorRequest,
  OrganisationRequest,
  ROLE_TEMPLATES,
  SECTION,
  SittingsRequest,
  StaffRequest,
  addDays,
  sitsOn,
  slotsOf,
  templateGrants,
  type SessionUser,
} from '@avc/shared';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, appointment, branch, department, doctorProfile, masterItem, organisation, session, sitting, staffProfile } from '../db/schema.js';
import { hashPassword } from '../auth/password.js';
import { COOKIE, deleteUserSessions, tokenHash } from '../auth/session.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { ruleValues } from './rules.js';
import { writeGrants } from './users.js';
import { branchHours, doctorDays, mainBranchId, nextDoctorDates, toSitting } from '../core/schedule.js';

/**
 * Organisation setup (Z1, user 17 Dec 2026): organisation -> branches -> departments -> doctors -> staff -> timings.
 * Doctors and staff are user rows (login_enabled false when they never sign in) with a profile row beside them, so
 * appointments, visits and prints keep pointing at one id. Branch admins see and change only their own branch
 * (RUL-131); the owner (all branches) can switch branch for the session.
 */

const DOCTOR_TEMPLATE = 'FAB-ROLE-04';
const ADMIN_TEMPLATE = 'FAB-ROLE-03';
const rupeesToPaise = (r: number | null | undefined) => (r == null ? null : Math.round(r * 100));

/** Is this user limited to their own branch? (RUL-131 on and not an all-branches user) */
async function branchLimited(db: DbOrTx, me: SessionUser): Promise<boolean> {
  if (me.allBranches) return false;
  return (await ruleValues(db)).on('RUL-131', true);
}

function needOwner(me: SessionUser) {
  if (!me.allBranches) throw new HttpError(403, 'Only the owner (a user who sees all branches) can change this');
}

/** A username for a person listed without a login: never typed, never used to sign in. */
async function quietUsername(db: DbOrTx, name: string): Promise<string> {
  const base = `nl.${name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'person'}`;
  for (;;) {
    const u = `${base}.${randomBytes(2).toString('hex')}`;
    const [dup] = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.username, u));
    if (!dup) return u;
  }
}

async function usernameFree(db: DbOrTx, username: string, exceptId?: string) {
  const [dup] = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(and(eq(appUser.username, username), exceptId ? ne(appUser.id, exceptId) : undefined));
  if (dup) throw new HttpError(409, `The username ${username} is taken`);
}

/** CORE "Form lists" STD: the access template a designation starts with ("Saved as"). */
async function designationTemplate(db: DbOrTx, code: string): Promise<string | null> {
  const [r] = await db
    .select({ data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Form lists'), eq(masterItem.code, code)));
  const t = String((r?.data as Record<string, unknown> | undefined)?.['Saved as'] ?? '');
  return ROLE_TEMPLATES.some((x) => x.code === t) ? t : null;
}

type Login = { username: string; password?: string | null } | null | undefined;

/**
 * Make or update the user row behind a doctor or staff member. login undefined = leave as it is; null = no login;
 * { username, password } = may sign in (a password is needed the first time).
 */
async function personUser(
  db: DbOrTx,
  me: SessionUser,
  opts: { id?: string; displayName: string; branchId: string; active: boolean; login: Login; template: string | null },
): Promise<string> {
  const { login } = opts;
  if (login) await usernameFree(db, login.username, opts.id);
  if (!opts.id) {
    if (login && !login.password) throw new HttpError(400, 'Give a password for the new login (at least 8 characters)');
    const [u] = await db
      .insert(appUser)
      .values({
        organisationId: me.organisationId,
        branchId: opts.branchId,
        username: login ? login.username : await quietUsername(db, opts.displayName),
        displayName: opts.displayName,
        passwordHash: await hashPassword(login?.password ?? randomBytes(24).toString('base64url')),
        loginEnabled: Boolean(login),
        active: opts.active,
      })
      .returning();
    const t = ROLE_TEMPLATES.find((x) => x.code === opts.template);
    if (t) await writeGrants(db, u!.id, templateGrants(t));
    return u!.id;
  }
  const [before] = await db.select().from(appUser).where(and(eq(appUser.id, opts.id), eq(appUser.organisationId, me.organisationId)));
  if (!before) throw new HttpError(404, 'Not found');
  if (login && !before.loginEnabled && !login.password) throw new HttpError(400, 'Give a password for the new login (at least 8 characters)');
  await db
    .update(appUser)
    .set({
      displayName: opts.displayName,
      branchId: opts.branchId,
      active: opts.active,
      ...(login !== undefined && { loginEnabled: Boolean(login) }),
      ...(login && { username: login.username }),
      ...(login?.password && { passwordHash: await hashPassword(login.password) }),
      updatedAt: new Date(),
    })
    .where(eq(appUser.id, opts.id));
  if (!opts.active || login === null || login?.password) await deleteUserSessions(db, opts.id);
  return opts.id;
}

const SwitchBranch = z.object({ branchId: z.string().uuid() });
const Range = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export function orgSetupRoutes(app: FastifyInstance, ctx: AppContext) {
  const viewOrg = requireAny([SECTION.settings, SECTION.users], 'view');
  const editOrg = requireAccess(SECTION.settings, 'edit');

  /** Everything the Z1 screen shows, limited to the user's branch for a branch admin (RUL-131). */
  app.get('/api/org', { preHandler: viewOrg }, async (req) => {
    const me = req.user!;
    const limited = await branchLimited(ctx.db, me);
    const [org] = await ctx.db.select().from(organisation).where(eq(organisation.id, me.organisationId));
    let branches = await ctx.db.select().from(branch).where(eq(branch.organisationId, me.organisationId)).orderBy(asc(branch.createdAt));
    const mainId = branches[0]?.id ?? null;
    if (limited) branches = branches.filter((b) => b.id === me.branchId);
    const admins = await ctx.db
      .select({ id: appUser.id, username: appUser.username, displayName: appUser.displayName, branchId: appUser.branchId })
      .from(appUser)
      .where(and(eq(appUser.organisationId, me.organisationId), eq(appUser.allBranches, false), eq(appUser.loginEnabled, true), eq(appUser.active, true)));
    const deps = (await ctx.db.select().from(department).where(eq(department.organisationId, me.organisationId)).orderBy(asc(department.name))).filter(
      (d) => !limited || d.branchIds.length === 0 || d.branchIds.includes(me.branchId),
    );
    const docs = (
      await ctx.db
        .select({ p: doctorProfile, u: { id: appUser.id, displayName: appUser.displayName, username: appUser.username, loginEnabled: appUser.loginEnabled, active: appUser.active, branchId: appUser.branchId } })
        .from(doctorProfile)
        .innerJoin(appUser, eq(appUser.id, doctorProfile.userId))
        .where(eq(doctorProfile.organisationId, me.organisationId))
        .orderBy(asc(appUser.displayName))
    ).filter((d) => !limited || d.p.branchIds.length === 0 || d.p.branchIds.includes(me.branchId));
    const staff = (
      await ctx.db
        .select({ p: staffProfile, u: { id: appUser.id, displayName: appUser.displayName, username: appUser.username, loginEnabled: appUser.loginEnabled, active: appUser.active, branchId: appUser.branchId } })
        .from(staffProfile)
        .innerJoin(appUser, eq(appUser.id, staffProfile.userId))
        .where(eq(staffProfile.organisationId, me.organisationId))
        .orderBy(asc(appUser.displayName))
    ).filter((s) => !limited || s.u.branchId === me.branchId);
    const sittings = (await ctx.db.select().from(sitting).where(eq(sitting.organisationId, me.organisationId)).orderBy(asc(sitting.rowNo))).map(toSitting);
    // which branch admins and doctors may sign in: shown on the branch row
    const adminByBranch = Object.fromEntries(branches.map((b) => [b.id, admins.filter((a) => a.branchId === b.id).map((a) => ({ username: a.username, name: a.displayName }))]));
    const doctorIds = new Set(docs.map((d) => d.u.id));
    const withSittings = new Set(sittings.filter((s) => s.doctorId && doctorIds.has(s.doctorId)).map((s) => s.doctorId));
    const details = (org?.details ?? {}) as Record<string, unknown>;
    const steps = {
      organisation: Boolean(details['address'] || details['phone']),
      branches: branches.length > 0 && branches.every((b) => b.code),
      departments: deps.length > 0,
      doctors: docs.length > 0,
      staff: staff.length > 0,
      timings: sittings.some((s) => !s.doctorId && s.branchId === mainId) && docs.filter((d) => d.u.active).every((d) => withSittings.has(d.u.id)),
    };
    return {
      organisation: { id: org!.id, code: org!.code, name: org!.name, details },
      mainBranchId: mainId,
      branches: branches.map((b) => ({ id: b.id, name: b.name, code: b.code, details: b.details ?? {}, ownTimings: b.ownTimings, active: b.active, admins: adminByBranch[b.id] ?? [], main: b.id === mainId })),
      departments: deps,
      doctors: docs.map((d) => ({
        id: d.u.id,
        name: d.u.displayName,
        username: d.u.loginEnabled ? d.u.username : null,
        active: d.u.active,
        ...d.p,
        feeRupees: d.p.feePaise == null ? null : d.p.feePaise / 100,
        followUpFeeRupees: d.p.followUpFeePaise == null ? null : d.p.followUpFeePaise / 100,
      })),
      staff: staff.map((s) => ({ id: s.u.id, name: s.u.displayName, username: s.u.loginEnabled ? s.u.username : null, active: s.u.active, branchId: s.u.branchId, ...s.p })),
      sittings,
      steps,
      limited,
    };
  });

  app.put('/api/org', { preHandler: editOrg }, async (req) => {
    const me = req.user!;
    needOwner(me);
    const body = parse(OrganisationRequest, req.body);
    const [before] = await ctx.db.select().from(organisation).where(eq(organisation.id, me.organisationId));
    const { name, ...details } = body;
    await ctx.db.update(organisation).set({ name, details }).where(eq(organisation.id, me.organisationId));
    await logActivity(ctx.db, actorOf(req), { action: 'org.update', entity: 'organisation', entityId: me.organisationId, section: SECTION.settings, before: { name: before?.name, details: before?.details }, after: body });
    return { ok: true };
  });

  /* ---------------------------------------------------------------- branches */

  const saveBranch = async (req: FastifyRequest, id?: string) => {
    const me = req.user!;
    const body = parse(BranchRequest, req.body);
    if (!id) needOwner(me);
    else if (!me.allBranches && id !== me.branchId) throw new HttpError(403, 'You can change only your own branch');
    return ctx.db.transaction(async (tx) => {
      const [dup] = await tx
        .select({ id: branch.id })
        .from(branch)
        .where(and(eq(branch.organisationId, me.organisationId), eq(branch.code, body.code), id ? ne(branch.id, id) : undefined));
      if (dup) throw new HttpError(409, `Another branch already has the code ${body.code}`);
      const values = {
        name: body.name,
        code: body.code,
        details: { address: body.address, city: body.city, phone: body.phone, email: body.email },
        ownTimings: body.ownTimings,
        active: body.active,
      };
      let row;
      if (id) {
        const [before] = await tx.select().from(branch).where(and(eq(branch.id, id), eq(branch.organisationId, me.organisationId)));
        if (!before) throw new HttpError(404, 'Branch not found');
        if (!body.active && id === (await mainBranchId(tx, me.organisationId))) throw new HttpError(409, 'The main branch cannot be closed');
        [row] = await tx.update(branch).set(values).where(eq(branch.id, id)).returning();
        await logActivity(tx, actorOf(req), { action: 'branch.update', entity: 'branch', entityId: id, section: SECTION.settings, before, after: row });
      } else {
        [row] = await tx.insert(branch).values({ organisationId: me.organisationId, ...values }).returning();
        await logActivity(tx, actorOf(req), { action: 'branch.create', entity: 'branch', entityId: row!.id, section: SECTION.settings, after: row });
      }
      if (body.admin) {
        // the branch's own admin: every tick box, but only this branch (RUL-131)
        await usernameFree(tx, body.admin.username);
        const [a] = await tx
          .insert(appUser)
          .values({
            organisationId: me.organisationId,
            branchId: row!.id,
            username: body.admin.username,
            displayName: body.admin.displayName,
            passwordHash: await hashPassword(body.admin.password),
            allBranches: false,
          })
          .returning();
        await writeGrants(tx, a!.id, templateGrants(ROLE_TEMPLATES.find((t) => t.code === ADMIN_TEMPLATE)!));
        await logActivity(tx, actorOf(req), { action: 'branch.admin', entity: 'user', entityId: a!.id, section: SECTION.users, after: { branch: row!.name, username: a!.username } });
      }
      return { branch: row };
    });
  };
  app.post('/api/org/branches', { preHandler: editOrg }, (req) => saveBranch(req));
  app.put<{ Params: { id: string } }>('/api/org/branches/:id', { preHandler: editOrg }, (req) => saveBranch(req, req.params.id));

  /** The owner works in another branch for this session (top bar picker). */
  app.post('/api/auth/branch', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    needOwner(me);
    const { branchId } = parse(SwitchBranch, req.body);
    const [b] = await ctx.db.select().from(branch).where(and(eq(branch.id, branchId), eq(branch.organisationId, me.organisationId)));
    if (!b) throw new HttpError(404, 'Branch not found');
    const token = req.cookies[COOKIE];
    if (!token) throw new HttpError(401, 'Please sign in');
    await ctx.db.update(session).set({ branchId: b.id === me.homeBranchId ? null : b.id }).where(eq(session.tokenHash, tokenHash(token)));
    await logActivity(ctx.db, { ...actorOf(req), branchId: b.id }, { action: 'branch.switch', entity: 'branch', entityId: b.id, after: { branch: b.name } });
    return { ok: true };
  });

  /** Branches for the top bar picker. */
  app.get('/api/branches', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const rows = await ctx.db
      .select({ id: branch.id, name: branch.name, code: branch.code, active: branch.active })
      .from(branch)
      .where(eq(branch.organisationId, me.organisationId))
      .orderBy(asc(branch.createdAt));
    return { branches: me.allBranches ? rows.filter((b) => b.active || b.id === me.branchId) : rows.filter((b) => b.id === me.branchId), current: me.branchId };
  });

  /* ---------------------------------------------------------------- departments */

  const saveDepartment = async (req: FastifyRequest, id?: string) => {
    const me = req.user!;
    const body = parse(DepartmentRequest, req.body);
    const [dup] = await ctx.db
      .select({ id: department.id })
      .from(department)
      .where(and(eq(department.organisationId, me.organisationId), eq(department.code, body.code), id ? ne(department.id, id) : undefined));
    if (dup) throw new HttpError(409, `Another department already has the code ${body.code}`);
    if (id) {
      const [before] = await ctx.db.select().from(department).where(and(eq(department.id, id), eq(department.organisationId, me.organisationId)));
      if (!before) throw new HttpError(404, 'Department not found');
      const [row] = await ctx.db.update(department).set(body).where(eq(department.id, id)).returning();
      await logActivity(ctx.db, actorOf(req), { action: 'department.update', entity: 'department', entityId: id, section: SECTION.settings, before, after: row });
      return { department: row };
    }
    const [row] = await ctx.db.insert(department).values({ organisationId: me.organisationId, ...body }).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'department.create', entity: 'department', entityId: row!.id, section: SECTION.settings, after: row });
    return { department: row };
  };
  app.post('/api/org/departments', { preHandler: editOrg }, (req) => saveDepartment(req));
  app.put<{ Params: { id: string } }>('/api/org/departments/:id', { preHandler: editOrg }, (req) => saveDepartment(req, req.params.id));

  /* ---------------------------------------------------------------- doctors */

  const saveDoctor = async (req: FastifyRequest, id?: string) => {
    const me = req.user!;
    const body = parse(DoctorRequest, req.body);
    const limited = await branchLimited(ctx.db, me);
    const branchIds = limited ? [...new Set([...body.branchIds, me.branchId])] : body.branchIds;
    return ctx.db.transaction(async (tx) => {
      if (id) {
        const [p] = await tx.select().from(doctorProfile).where(and(eq(doctorProfile.userId, id), eq(doctorProfile.organisationId, me.organisationId)));
        if (!p) throw new HttpError(404, 'Doctor not found');
        if (limited && p.branchIds.length && !p.branchIds.includes(me.branchId)) throw new HttpError(403, 'This doctor does not work in your branch');
      }
      const displayName = [body.title, body.name].filter(Boolean).join(' ');
      const userId = await personUser(tx, me, {
        id,
        displayName,
        branchId: branchIds[0] ?? me.branchId,
        active: body.active,
        login: body.login,
        template: DOCTOR_TEMPLATE,
      });
      const values = {
        title: body.title,
        qualification: body.qualification,
        registrationNo: body.registrationNo,
        council: body.council,
        specialty: body.specialty,
        departmentId: body.departmentId ?? null,
        kind: body.kind,
        branchIds,
        phone: body.phone,
        email: body.email,
        feePaise: rupeesToPaise(body.feeRupees),
        followUpFeePaise: rupeesToPaise(body.followUpFeeRupees),
        slotMinutes: body.slotMinutes ?? null,
        maxPerDay: body.maxPerDay ?? null,
        signatureLine: body.signatureLine,
        updatedAt: new Date(),
      };
      const [before] = await tx.select().from(doctorProfile).where(eq(doctorProfile.userId, userId));
      if (before) await tx.update(doctorProfile).set(values).where(eq(doctorProfile.userId, userId));
      else await tx.insert(doctorProfile).values({ userId, organisationId: me.organisationId, ...values });
      const after = { name: displayName, ...values, login: body.login ? body.login.username : body.login === null ? 'none' : 'unchanged' };
      await logActivity(tx, actorOf(req), { action: id ? 'doctor.update' : 'doctor.create', entity: 'user', entityId: userId, section: SECTION.settings, before: before ?? null, after });
      return { id: userId };
    });
  };
  app.post('/api/org/doctors', { preHandler: editOrg }, (req) => saveDoctor(req));
  app.put<{ Params: { id: string } }>('/api/org/doctors/:id', { preHandler: editOrg }, (req) => saveDoctor(req, req.params.id));

  /* ---------------------------------------------------------------- staff */

  const saveStaff = async (req: FastifyRequest, id?: string) => {
    const me = req.user!;
    const body = parse(StaffRequest, req.body);
    if ((await branchLimited(ctx.db, me)) && body.branchId !== me.branchId) throw new HttpError(403, 'You can add staff only to your own branch');
    return ctx.db.transaction(async (tx) => {
      if (id) {
        const [p] = await tx.select().from(staffProfile).where(and(eq(staffProfile.userId, id), eq(staffProfile.organisationId, me.organisationId)));
        if (!p) throw new HttpError(404, 'Staff member not found');
      }
      const userId = await personUser(tx, me, {
        id,
        displayName: body.name,
        branchId: body.branchId,
        active: body.active,
        login: body.login,
        template: await designationTemplate(tx, body.designation),
      });
      const values = { designation: body.designation, departmentId: body.departmentId ?? null, phone: body.phone, email: body.email, joinedOn: body.joinedOn ?? null, updatedAt: new Date() };
      const [before] = await tx.select().from(staffProfile).where(eq(staffProfile.userId, userId));
      if (before) await tx.update(staffProfile).set(values).where(eq(staffProfile.userId, userId));
      else await tx.insert(staffProfile).values({ userId, organisationId: me.organisationId, ...values });
      await logActivity(tx, actorOf(req), { action: id ? 'staff.update' : 'staff.create', entity: 'user', entityId: userId, section: SECTION.settings, before: before ?? null, after: { name: body.name, ...values } });
      return { id: userId };
    });
  };
  app.post('/api/org/staff', { preHandler: editOrg }, (req) => saveStaff(req));
  app.put<{ Params: { id: string } }>('/api/org/staff/:id', { preHandler: editOrg }, (req) => saveStaff(req, req.params.id));

  /* ---------------------------------------------------------------- timings */

  /** Replace the hours of one branch, or all sittings of one doctor. */
  app.put('/api/org/sittings', { preHandler: editOrg }, async (req) => {
    const me = req.user!;
    const body = parse(SittingsRequest, req.body);
    const limited = await branchLimited(ctx.db, me);
    const byBranch = 'branchId' in body.owner ? body.owner.branchId : null;
    const byDoctor = 'doctorId' in body.owner ? body.owner.doctorId : null;
    if (byBranch) {
      const [b] = await ctx.db.select().from(branch).where(and(eq(branch.id, byBranch), eq(branch.organisationId, me.organisationId)));
      if (!b) throw new HttpError(404, 'Branch not found');
      if (limited && byBranch !== me.branchId) throw new HttpError(403, 'You can change only your own branch');
    }
    if (byDoctor) {
      const [p] = await ctx.db.select().from(doctorProfile).where(and(eq(doctorProfile.userId, byDoctor), eq(doctorProfile.organisationId, me.organisationId)));
      if (!p) throw new HttpError(404, 'Doctor not found');
      if (limited && p.branchIds.length && !p.branchIds.includes(me.branchId)) throw new HttpError(403, 'This doctor does not work in your branch');
      if (limited && body.sittings.some((s) => s.branchId && s.branchId !== me.branchId)) throw new HttpError(403, 'You can set sittings only in your own branch');
    }
    return ctx.db.transaction(async (tx) => {
      const where = byDoctor ? eq(sitting.doctorId, byDoctor) : and(eq(sitting.branchId, byBranch!), isNull(sitting.doctorId));
      const before = (await tx.select().from(sitting).where(where)).map(toSitting);
      // a branch admin replaces only the doctor's sittings in their own branch
      const keep = byDoctor && limited ? before.filter((s) => s.branchId && s.branchId !== me.branchId) : [];
      await tx.delete(sitting).where(where);
      const rows = [...keep, ...body.sittings.map((s) => ({ ...s, doctorId: byDoctor, branchId: byDoctor ? s.branchId : byBranch }))];
      if (rows.length)
        await tx.insert(sitting).values(
          rows.map((s, i) => ({
            organisationId: me.organisationId,
            branchId: s.branchId,
            doctorId: s.doctorId,
            pattern: s.pattern,
            weekdays: s.weekdays,
            weeks: s.weeks,
            monthDays: s.monthDays,
            dates: s.dates,
            fromTime: s.from,
            toTime: s.to,
            session: s.session ?? null,
            slotMinutes: s.slotMinutes ?? null,
            maxPatients: s.maxPatients ?? null,
            validFrom: s.validFrom ?? null,
            validTo: s.validTo ?? null,
            note: s.note ?? null,
            rowNo: i,
          })),
        );
      await logActivity(tx, actorOf(req), { action: 'sittings.replace', entity: byDoctor ? 'user' : 'branch', entityId: byDoctor ?? byBranch, section: SECTION.settings, before, after: rows });
      return { saved: rows.length };
    });
  });

  /* ---------------------------------------------------------------- schedule for booking (R3) and the follow-up box */

  /** Every doctor's sitting days in a range (the month calendar on R3), in this branch. */
  app.get<{ Querystring: { from: string; to: string; doctorId?: string } }>('/api/schedule', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const { from, to } = parse(Range, req.query);
    if (to < from || addDays(from, 92) < to) throw new HttpError(400, 'Ask for at most three months at a time');
    const days = await doctorDays(ctx.db, { doctorId: req.query.doctorId || null, branchId: me.branchId, from, to });
    const hours = await branchHours(ctx.db, me.organisationId, me.branchId);
    return { days, branchHours: hours };
  });

  /**
   * One day for booking: who sits, their times, slots (taken or free) and the day's count against the most patients.
   * Doctors with no sitting at all are listed under `unscheduled` so a clinic that has not set timings still books.
   */
  app.get<{ Querystring: { date: string } }>('/api/schedule/day', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const date = String(req.query.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Date as yyyy-mm-dd');
    const days = await doctorDays(ctx.db, { branchId: me.branchId, from: date, to: date });
    const start = new Date(`${date}T00:00:00`);
    const booked = await ctx.db
      .select({ doctorId: appointment.doctorId, startAt: appointment.startAt, minutes: appointment.minutes, status: appointment.status })
      .from(appointment)
      .where(and(eq(appointment.branchId, me.branchId), gte(appointment.startAt, start), lt(appointment.startAt, new Date(start.getTime() + 24 * 3600_000))));
    const live = booked.filter((b) => b.status !== 'APS-05' && b.status !== 'APS-06');
    const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const sittings = days.map((d) => {
      const mine = live.filter((b) => b.doctorId === d.doctorId).map((b) => ({ time: hhmm(b.startAt), minutes: b.minutes }));
      const inSession = mine.filter((b) => b.time >= d.from && b.time < d.to).length;
      return { ...d, booked: inSession, full: d.maxPatients != null && inSession >= d.maxPatients, slots: slotsOf(d, d.slotMinutes, mine) };
    });
    const sched = new Set((await ctx.db.selectDistinct({ id: sitting.doctorId }).from(sitting)).map((r) => r.id));
    const hours = (await branchHours(ctx.db, me.organisationId, me.branchId)).filter((s) => sitsOn(s, date));
    return { date, sittings, scheduled: [...sched].filter(Boolean), branchHours: hours.map((h) => ({ from: h.from, to: h.to, session: h.session ?? null })) };
  });

  /** A doctor's next sitting dates (the follow-up box: "next visit of the visiting doctor"). */
  app.get<{ Querystring: { doctorId: string; from?: string; n?: string } }>('/api/schedule/next', { preHandler: requireLogin }, async (req) => {
    const doctorId = String(req.query.doctorId ?? '');
    if (!/^[0-9a-f-]{36}$/.test(doctorId)) throw new HttpError(400, 'Pick a doctor');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from)) ? String(req.query.from) : new Date().toLocaleDateString('en-CA');
    return { dates: await nextDoctorDates(ctx.db, doctorId, from, Math.min(12, Number(req.query.n) || 4)) };
  });

}
