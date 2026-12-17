import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import {
  ACCESS_SECTIONS,
  CreateUserRequest,
  ROLE_TEMPLATES,
  SECTION,
  SetGrantsRequest,
  UpdateUserRequest,
  templateGrants,
  type UserSummary,
  type Language,
} from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, userGrant } from '../db/schema.js';
import { hashPassword } from '../auth/password.js';
import { deleteUserSessions, loadGrants } from '../auth/session.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { ruleValues } from './rules.js';

export type GrantIn = { section: string; view: boolean; edit: boolean };

function normalise(grants: GrantIn[]): GrantIn[] {
  const by = new Map(grants.map((g) => [g.section, g]));
  return ACCESS_SECTIONS.map((s) => {
    const g = by.get(s.code);
    const edit = Boolean(g?.edit);
    return { section: s.code, view: edit || Boolean(g?.view), edit };
  });
}

export async function writeGrants(db: DbOrTx, userId: string, grants: GrantIn[]) {
  await db.delete(userGrant).where(eq(userGrant.userId, userId));
  const rows = normalise(grants)
    .filter((g) => g.view || g.edit)
    .map((g) => ({ userId, section: g.section, canView: g.view, canEdit: g.edit }));
  if (rows.length) await db.insert(userGrant).values(rows);
}

async function summary(db: DbOrTx, id: string): Promise<UserSummary> {
  const [u] = await db.select().from(appUser).where(eq(appUser.id, id));
  if (!u) throw new HttpError(404, 'User not found');
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    language: u.language as Language,
    active: u.active,
    createdAt: u.createdAt.toISOString(),
    grants: await loadGrants(db, u.id),
  };
}

/** At least one active user must keep Edit on Users and access, or nobody could fix access again. */
async function assertAdminRemains(db: DbOrTx) {
  const rows = await db
    .select({ id: appUser.id })
    .from(userGrant)
    .innerJoin(appUser, eq(appUser.id, userGrant.userId))
    .where(and(eq(userGrant.section, SECTION.users), eq(userGrant.canEdit, true), eq(appUser.active, true)))
    .limit(1);
  if (rows.length === 0) throw new HttpError(409, 'At least one active user must keep Edit access to Users and access');
}

/** A branch admin (RUL-131) may change only the people of their own branch, never an all-branches user. */
async function assertSameBranch(db: DbOrTx, me: { allBranches?: boolean; branchId: string }, id: string) {
  if (me.allBranches || !(await ruleValues(db)).on('RUL-131', true)) return;
  const [u] = await db.select({ branchId: appUser.branchId, allBranches: appUser.allBranches }).from(appUser).where(eq(appUser.id, id));
  if (u && (u.branchId !== me.branchId || u.allBranches)) throw new HttpError(403, 'You can change only the people of your own branch');
}

export function userRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/access/sections', async () => ({ sections: ACCESS_SECTIONS }));
  app.get('/api/access/templates', async () => ({
    templates: ROLE_TEMPLATES.map((t) => ({ code: t.code, name: t.name, grants: templateGrants(t) })),
  }));

  app.get('/api/users', { preHandler: requireAccess(SECTION.users, 'view') }, async (req) => {
    const me = req.user!;
    // a branch admin sees only the people of their own branch (RUL-131); people with no login are in Z1
    const limited = !me.allBranches && (await ruleValues(ctx.db)).on('RUL-131', true);
    const users = await ctx.db
      .select({ id: appUser.id })
      .from(appUser)
      .where(and(eq(appUser.loginEnabled, true), limited ? eq(appUser.branchId, me.branchId) : undefined))
      .orderBy(asc(appUser.displayName));
    return { users: await Promise.all(users.map((u) => summary(ctx.db, u.id))) };
  });

  app.post('/api/users', { preHandler: requireAccess(SECTION.users, 'edit') }, async (req) => {
    const body = parse(CreateUserRequest, req.body);
    const me = req.user!;
    let grants: GrantIn[] = body.grants ?? [];
    if (body.template) {
      const t = ROLE_TEMPLATES.find((x) => x.code === body.template);
      if (!t) throw new HttpError(400, 'Unknown template');
      if (!body.grants) grants = templateGrants(t);
    }
    const passwordHash = await hashPassword(body.password);
    return ctx.db.transaction(async (tx) => {
      const [dup] = await tx.select({ id: appUser.id }).from(appUser).where(eq(appUser.username, body.username));
      if (dup) throw new HttpError(409, 'That username is taken');
      const [u] = await tx
        .insert(appUser)
        .values({
          organisationId: me.organisationId,
          branchId: me.branchId,
          username: body.username,
          displayName: body.displayName,
          language: body.language,
          passwordHash,
        })
        .returning();
      await writeGrants(tx, u!.id, grants);
      const after = await summary(tx, u!.id);
      await logActivity(tx, actorOf(req), { action: 'user.create', entity: 'user', entityId: u!.id, section: SECTION.users, after: { ...after, template: body.template ?? null } });
      return { user: after };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', { preHandler: requireAccess(SECTION.users, 'edit') }, async (req) => {
    await assertSameBranch(ctx.db, req.user!, req.params.id);
    const body = parse(UpdateUserRequest, req.body);
    const id = req.params.id;
    const passwordHash = body.password ? await hashPassword(body.password) : undefined;
    return ctx.db.transaction(async (tx) => {
      const before = await summary(tx, id);
      await tx
        .update(appUser)
        .set({
          ...(body.displayName !== undefined && { displayName: body.displayName }),
          ...(body.language !== undefined && { language: body.language }),
          ...(body.active !== undefined && { active: body.active }),
          ...(passwordHash && { passwordHash }),
          updatedAt: new Date(),
        })
        .where(eq(appUser.id, id));
      if (body.active === false) await assertAdminRemains(tx);
      if (body.active === false || passwordHash) await deleteUserSessions(tx, id);
      const after = await summary(tx, id);
      await logActivity(tx, actorOf(req), {
        action: passwordHash ? 'user.update+password' : 'user.update',
        entity: 'user',
        entityId: id,
        section: SECTION.users,
        before: { displayName: before.displayName, language: before.language, active: before.active },
        after: { displayName: after.displayName, language: after.language, active: after.active, passwordChanged: Boolean(passwordHash) },
      });
      return { user: after };
    });
  });

  app.put<{ Params: { id: string } }>('/api/users/:id/grants', { preHandler: requireAccess(SECTION.users, 'edit') }, async (req) => {
    await assertSameBranch(ctx.db, req.user!, req.params.id);
    const body = parse(SetGrantsRequest, req.body);
    const id = req.params.id;
    return ctx.db.transaction(async (tx) => {
      const before = await summary(tx, id);
      await writeGrants(tx, id, body.grants);
      await assertAdminRemains(tx);
      const after = await summary(tx, id);
      await logActivity(tx, actorOf(req), { action: 'user.grants', entity: 'user', entityId: id, section: SECTION.users, before: before.grants, after: after.grants });
      return { user: after };
    });
  });
}
