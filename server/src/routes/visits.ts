import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  CASE_PAPER,
  EYE_SECTIONS,
  ICD_FIELD,
  eyeSectionProblems,
  CancelRequest,
  CreateVisitRequest,
  SECTION,
  SaveSectionRequest,
  VISIT_STATUS,
  VisitStatusRequest,
  sectionFields,
} from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, appointment, observation, patient, visit, visitSection } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, can, parse, requireAny } from '../http.js';
import { nextNumber, todayLocal } from '../core/numbering.js';
import { soleDoctorId } from './lists.js';
import { icd10 } from '../clinical/masters.js';
import { assistForVisit } from '../clinical/assist.js';
import { AREA, moveToArea, queueTimeline } from '../core/timeline.js';
import { ruleValues } from './rules.js';
import { hasFollowUp } from './followup.js';
import { openNotes } from './frontdesk.js';
import { duesOf } from './money.js';

const CLINICAL = [SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests, SECTION.billing] as const;

/** Diagnosis workups (M3): one field per workup, DW-01 .. DW-99. */
const WORKUP_FIELD = /^DW-\d{2}$/;
/** Grade of a diagnosis line (M3): GR-01 .. GR-99. */
const GRADE_FIELD = /^GR-\d{2}$/;

/** A section that can be saved: a case paper section, an eye exam card or the workups (E-DW). */
export function findLayout(key: string) {
  if (key === 'E-DW') return { key, title: 'Diagnosis workups', access: SECTION.diagnosisRx, fields: { has: (f: string) => WORKUP_FIELD.test(f) }, eye: false };
  const cp = CASE_PAPER.find((s) => s.key === key);
  if (cp) {
    const fields = new Set(sectionFields(cp).map((f) => f.field));
    return { key: cp.key, title: cp.title, access: cp.access, fields: { has: (f: string) => fields.has(f) || (fields.has('GR') && GRADE_FIELD.test(f)) }, eye: false };
  }
  const ey = EYE_SECTIONS.find((s) => s.key === key);
  if (ey) return { key: ey.key, title: ey.title, access: ey.access, fields: new Set(ey.fields), eye: true };
  return null;
}

export async function createVisit(
  db: DbOrTx,
  req: FastifyRequest,
  v: { patientId: string; reason?: string | null; reasons?: string[] | null; mode?: string | null; doctorId?: string | null; appointmentId?: string | null },
) {
  const me = req.user!;
  const [p] = await db.select({ id: patient.id, cancelledAt: patient.cancelledAt }).from(patient).where(and(eq(patient.id, v.patientId), eq(patient.organisationId, me.organisationId)));
  if (!p || p.cancelledAt) throw new HttpError(404, 'Patient not found');
  const date = todayLocal();
  const open = await db
    .select({ id: visit.id })
    .from(visit)
    .where(and(eq(visit.patientId, v.patientId), eq(visit.visitDate, date), inArray(visit.status, [VISIT_STATUS.waiting, VISIT_STATUS.engaged])));
  if (open.length) throw new HttpError(409, 'This patient is already in today\'s queue');
  const queueNo = await nextNumber(db, me.organisationId, `queue:${me.branchId}`, Number(date.replace(/-/g, '')));
  const [row] = await db
    .insert(visit)
    .values({
      organisationId: me.organisationId,
      branchId: me.branchId,
      patientId: v.patientId,
      visitDate: date,
      queueNo,
      reason: v.reasons?.[0] ?? v.reason ?? null,
      reasons: v.reasons?.length ? [...new Set(v.reasons)].join(',') : (v.reason ?? null),
      ...(v.reasons?.length || v.reason ? { reasonBy: me.id, reasonAt: new Date() } : {}),
      mode: v.mode ?? (v.appointmentId ? 'VIS-10-002' : 'VIS-10-001'),
      status: VISIT_STATUS.waiting,
      // with one doctor in the clinic, the visit is theirs without anyone picking the name
      doctorId: v.doctorId ?? (await soleDoctorId(db, me.branchId)),
      appointmentId: v.appointmentId ?? null,
      createdBy: me.id,
    })
    .returning();
  if (v.appointmentId) await db.update(appointment).set({ status: 'APS-02', visitId: row!.id }).where(eq(appointment.id, v.appointmentId));
  await logActivity(db, actorOf(req), { action: 'visit.create', entity: 'visit', entityId: row!.id, section: SECTION.queue, after: row });
  return row!;
}

/**
 * A visit is locked some hours after it was completed (Settings > Rules RUL-020, 0 = never). A locked visit
 * can still be changed, but every change needs a reason, kept in the activity log.
 */
export async function lockInfo(db: DbOrTx, v: { completedAt: Date | null; status: string }) {
  const hours = (await ruleValues(db)).num('RUL-020', 24);
  const locked = hours > 0 && v.status === VISIT_STATUS.completed && !!v.completedAt && Date.now() - v.completedAt.getTime() > hours * 3600_000;
  return { locked, lockHours: hours };
}

async function loadVisit(db: DbOrTx, id: string, orgId: string) {
  const [v] = await db.select().from(visit).where(and(eq(visit.id, id), eq(visit.organisationId, orgId)));
  if (!v) throw new HttpError(404, 'Visit not found');
  return v;
}

type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };
const valKey = (entryId: string, v: Val) => [entryId, v.field, v.eye ?? '', v.code ?? '', v.num ?? '', v.text ?? '', v.unit ?? ''].join('\u0001');

export function visitRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { date?: string } }>('/api/queue', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    const me = req.user!;
    const date = req.query.date ?? todayLocal();
    const rows = await ctx.db
      .select({ visit, patient: { id: patient.id, patientNo: patient.patientNo, name: patient.name, sex: patient.sex, dob: patient.dob, mobile: patient.mobile, mobileVerifiedNumber: patient.mobileVerifiedNumber, allergies: patient.allergies, riskNote: patient.riskNote }, doctorName: appUser.displayName })
      .from(visit)
      .innerJoin(patient, eq(patient.id, visit.patientId))
      .leftJoin(appUser, eq(appUser.id, visit.doctorId))
      .where(and(eq(visit.branchId, me.branchId), eq(visit.visitDate, date)))
      .orderBy(asc(visit.queueNo));
    const t = await queueTimeline(ctx.db, rows.map((r) => r.visit.id));
    // staff notes (RUL-036): open notes per patient, shown as a 📝 mark on the row
    const notes = (await ruleValues(ctx.db)).on('RUL-036', true) ? await openNotes(ctx.db, me.organisationId, [...new Set(rows.map((r) => r.patient.id))]) : [];
    const notesOf = (pid: string) => notes.filter((n) => n.patientId === pid).map((n) => n.note);
    // pending dues (RUL-086)
    const dues = (await ruleValues(ctx.db)).on('RUL-086', true) ? await duesOf(ctx.db, me.organisationId, [...new Set(rows.map((r) => r.patient.id))]) : new Map();
    return { date, visits: rows.map((r) => ({ ...r, notes: notesOf(r.patient.id), duePaise: dues.get(r.patient.id)?.paise ?? 0, timeline: t.get(r.visit.id) ?? { area: null, areaSince: null, waitingSince: null, done: [] } })) };
  });

  app.post('/api/visits', { preHandler: requireAny([SECTION.queue, SECTION.registration], 'edit') }, async (req) => {
    const body = parse(CreateVisitRequest, req.body);
    return { visit: await ctx.db.transaction((tx) => createVisit(tx, req, body)) };
  });

  app.post<{ Params: { id: string } }>('/api/visits/:id/status', { preHandler: requireAny([SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests], 'edit') }, async (req) => {
    const body = parse(VisitStatusRequest, req.body);
    if (!Object.values(VISIT_STATUS).includes(body.status as never)) throw new HttpError(400, 'Unknown visit status');
    if (body.status === VISIT_STATUS.cancelled && !body.reason) throw new HttpError(400, 'Give a reason to cancel a visit');
    if (body.status === VISIT_STATUS.completed) {
      // forced checks (FC-01, SA-31, SA-57 ...): the doctor confirms or dismisses each before closing
      const a = await assistForVisit(ctx.db, req.params.id, req.user!.organisationId);
      if (a.blockers.close.length) throw new HttpError(409, 'Before closing this visit, confirm or dismiss these checks', a.blockers.close.map((m) => ({ path: 'Clinical assist', message: m })));
      // government rule (RUL-109): always give a follow-up (a date, or None / SOS with a reason)
      const rv = await ruleValues(ctx.db);
      if (rv.on('RUL-107', true) && rv.on('RUL-109', false)) {
        const cur = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
        if (!(await hasFollowUp(ctx.db, cur))) throw new HttpError(409, 'Fix the follow-up before closing this visit (F9 or the Follow-up button)');
      }
    }
    return ctx.db.transaction(async (tx) => {
      const before = await loadVisit(tx, req.params.id, req.user!.organisationId);
      const now = new Date();
      const [after] = await tx
        .update(visit)
        .set({
          status: body.status,
          ...(body.doctorId !== undefined && { doctorId: body.doctorId }),
          ...(body.status === VISIT_STATUS.engaged && { calledAt: now, doctorId: body.doctorId ?? before.doctorId ?? req.user!.id }),
          ...(body.status === VISIT_STATUS.completed && { completedAt: now }),
          ...(body.status === VISIT_STATUS.cancelled && { cancelReason: body.reason }),
        })
        .where(eq(visit.id, before.id))
        .returning();
      // patient timeline: Call in starts the time with the doctor; Complete or Cancel ends whatever is open
      if (body.status === VISIT_STATUS.engaged && before.status !== VISIT_STATUS.engaged)
        await moveToArea(tx, { organisationId: before.organisationId, visitId: before.id, area: AREA.doctor, userId: req.user!.id, at: now });
      if (body.status === VISIT_STATUS.completed || body.status === VISIT_STATUS.cancelled || body.status === VISIT_STATUS.waiting)
        await moveToArea(tx, { organisationId: before.organisationId, visitId: before.id, area: null, userId: req.user!.id, at: now });
      if (before.appointmentId) {
        const aps = { [VISIT_STATUS.engaged]: 'APS-03', [VISIT_STATUS.completed]: 'APS-04', [VISIT_STATUS.cancelled]: 'APS-05' }[body.status];
        if (aps) await tx.update(appointment).set({ status: aps }).where(eq(appointment.id, before.appointmentId));
      }
      await logActivity(tx, actorOf(req), {
        action: 'visit.status',
        entity: 'visit',
        entityId: before.id,
        section: SECTION.queue,
        before: { status: before.status, doctorId: before.doctorId },
        after: { status: after!.status, doctorId: after!.doctorId, reason: body.reason ?? null },
      });
      return { visit: after };
    });
  });

  /**
   * Queue side box (18 Dec 2026). Priority mark with the reason (RUL-159): moves the patient up the box;
   * null clears it. The number (token) never changes.
   */
  app.post<{ Params: { id: string } }>('/api/visits/:id/priority', { preHandler: requireAny([SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests], 'edit') }, async (req) => {
    const body = (req.body ?? {}) as { priority?: string | null; note?: string | null };
    const priority = body.priority ?? null;
    if (priority !== null && !['emergency', 'postop', 'senior', 'child', 'other'].includes(priority)) throw new HttpError(400, 'Unknown priority');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    if (priority && !note) throw new HttpError(400, 'Give the reason for moving the patient up');
    if (!(await ruleValues(ctx.db)).on('RUL-159', true)) throw new HttpError(403, 'Priority marks are switched off (Settings > Rules RUL-159)');
    return ctx.db.transaction(async (tx) => {
      const before = await loadVisit(tx, req.params.id, req.user!.organisationId);
      const [after] = await tx
        .update(visit)
        .set({ priority, priorityNote: priority ? note : null, priorityBy: priority ? req.user!.id : null, priorityAt: priority ? new Date() : null })
        .where(eq(visit.id, before.id))
        .returning();
      await logActivity(tx, actorOf(req), { action: 'visit.priority', entity: 'visit', entityId: before.id, section: SECTION.queue, before: { priority: before.priority, note: before.priorityNote }, after: { priority, note } });
      return { visit: after };
    });
  });

  /** Called but not present (RUL-160): the patient moves down the box and keeps their number; present = back in place. */
  app.post<{ Params: { id: string } }>('/api/visits/:id/presence', { preHandler: requireAny([SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests], 'edit') }, async (req) => {
    const present = Boolean((req.body as { present?: boolean } | undefined)?.present);
    if (!(await ruleValues(ctx.db)).on('RUL-160', true)) throw new HttpError(403, 'Not present is switched off (Settings > Rules RUL-160)');
    return ctx.db.transaction(async (tx) => {
      const before = await loadVisit(tx, req.params.id, req.user!.organisationId);
      const [after] = await tx
        .update(visit)
        .set(
          present
            ? { notPresentAt: null }
            : { notPresentAt: new Date(), notPresentCount: before.notPresentCount + 1, ...(before.status === VISIT_STATUS.engaged && { status: VISIT_STATUS.waiting }) },
        )
        .where(eq(visit.id, before.id))
        .returning();
      if (!present && before.status === VISIT_STATUS.engaged) await moveToArea(tx, { organisationId: before.organisationId, visitId: before.id, area: null, userId: req.user!.id, at: new Date() });
      await logActivity(tx, actorOf(req), { action: present ? 'visit.present' : 'visit.not-present', entity: 'visit', entityId: before.id, section: SECTION.queue });
      return { visit: after };
    });
  });

  /** The case paper: visit, patient, who filled each section, and the active values. */
  app.get<{ Params: { id: string } }>('/api/visits/:id', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const [p] = await ctx.db.select().from(patient).where(eq(patient.id, v.patientId));
    const sections = await ctx.db.select().from(visitSection).where(eq(visitSection.visitId, v.id));
    const obs = await ctx.db
      .select()
      .from(observation)
      .where(and(eq(observation.visitId, v.id), isNull(observation.cancelledAt)))
      .orderBy(asc(observation.section), asc(observation.position), asc(observation.performedAt));
    const [doctor] = v.doctorId ? await ctx.db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, v.doctorId)) : [];
    await logActivity(ctx.db, actorOf(req), { action: 'visit.view', entity: 'visit', entityId: v.id, section: SECTION.examination });
    return { visit: v, patient: p, doctorName: doctor?.name ?? null, sections, observations: obs, ...(await lockInfo(ctx.db, v)) };
  });

  /**
   * Save one section. Values that are unchanged stay as they are (with their original
   * "performed by"); removed or changed values are cancelled, never deleted; new values are added.
   */
  app.put<{ Params: { id: string; key: string } }>('/api/visits/:id/sections/:key', async (req) => {
    if (!req.user) throw new HttpError(401, 'Please sign in');
    const layout = findLayout(req.params.key);
    if (!layout) throw new HttpError(404, 'Unknown section');
    if (!can(req.user, layout.access, 'edit')) throw new HttpError(403, 'You do not have edit access to this section');
    const body = parse(SaveSectionRequest, req.body);
    const allowed = layout.fields;
    for (const e of body.entries) for (const v of e.values) if (!allowed.has(v.field)) throw new HttpError(400, `${v.field} does not belong to ${layout.title}`);
    const icd = body.entries.some((e) => e.values.some((v) => v.field === ICD_FIELD)) ? (await icd10(ctx.db)).lookup : null;
    for (const e of body.entries)
      for (const v of e.values) if (v.field === ICD_FIELD && !(v.text && icd?.isCode(v.text))) throw new HttpError(400, `${v.text ?? ''} is not an ICD-10 code in the eye list`);
    if (layout.eye) {
      const problems = eyeSectionProblems(body.entries);
      if (problems.length) throw new HttpError(400, 'Please check the values', problems.map((m) => ({ path: layout.title, message: m })));
    }
    const me = req.user;

    return ctx.db.transaction(async (tx) => {
      const v = await loadVisit(tx, req.params.id, me.organisationId);
      if (v.status === VISIT_STATUS.cancelled) throw new HttpError(409, 'This visit was cancelled');
      const lock = await lockInfo(tx, v);
      if (lock.locked && !body.reason) throw new HttpError(423, `This visit is locked (completed more than ${lock.lockHours} hours ago). Give a reason to change it.`);
      const existing = await tx
        .select()
        .from(observation)
        .where(and(eq(observation.visitId, v.id), eq(observation.section, layout.key), isNull(observation.cancelledAt)));
      const existingByKey = new Map(existing.map((o) => [valKey(o.entryId, { field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit }), o]));

      const keep = new Set<string>();
      const toInsert: (typeof observation.$inferInsert)[] = [];
      body.entries.forEach((e, position) => {
        const entryId = e.entryId ?? randomUUID();
        for (const val of e.values) {
          const k = valKey(entryId, val);
          const found = existingByKey.get(k);
          if (found) {
            keep.add(found.id);
            if (found.position !== position) found.position = position; // reorder only
          } else {
            toInsert.push({
              visitId: v.id,
              patientId: v.patientId,
              section: layout.key,
              fieldCode: val.field,
              entryId,
              position,
              eye: val.eye ?? null,
              valueCode: val.code ?? null,
              valueNum: val.num ?? null,
              valueText: val.text ?? null,
              unit: val.unit ?? null,
              performedBy: me.id,
            });
          }
        }
      });
      const cancel = existing.filter((o) => !keep.has(o.id));
      const now = new Date();
      if (cancel.length) {
        await tx.update(observation).set({ cancelledAt: now, cancelledBy: me.id }).where(inArray(observation.id, cancel.map((o) => o.id)));
      }
      for (const o of existing.filter((x) => keep.has(x.id))) {
        await tx.update(observation).set({ position: o.position }).where(eq(observation.id, o.id));
      }
      if (toInsert.length) await tx.insert(observation).values(toInsert);

      const [sec] = await tx.select().from(visitSection).where(and(eq(visitSection.visitId, v.id), eq(visitSection.section, layout.key)));
      if (!sec) {
        await tx.insert(visitSection).values({ visitId: v.id, section: layout.key, performedBy: me.id, performedByName: me.displayName });
      } else if (cancel.length || toInsert.length) {
        await tx.update(visitSection).set({ updatedBy: me.id, updatedAt: now }).where(and(eq(visitSection.visitId, v.id), eq(visitSection.section, layout.key)));
      }
      if (cancel.length || toInsert.length) {
        await logActivity(tx, actorOf(req), {
          action: 'visit.section.save',
          entity: 'visit',
          entityId: v.id,
          section: layout.access,
          before: cancel.map((o) => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit })),
          after: toInsert.map((o) => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit, ...(lock.locked ? { reason: body.reason } : {}) })),
        });
      }
      return { added: toInsert.length, cancelled: cancel.length, kept: keep.size };
    });
  });

  app.post<{ Params: { id: string } }>('/api/visits/:id/cancel', { preHandler: requireAny([SECTION.queue], 'edit') }, async (req) => {
    const { reason } = parse(CancelRequest, req.body);
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const [after] = await ctx.db.update(visit).set({ status: VISIT_STATUS.cancelled, cancelReason: reason }).where(eq(visit.id, v.id)).returning();
    await moveToArea(ctx.db, { organisationId: v.organisationId, visitId: v.id, area: null, userId: req.user!.id });
    await logActivity(ctx.db, actorOf(req), { action: 'visit.cancel', entity: 'visit', entityId: v.id, section: SECTION.queue, before: { status: v.status }, after: { status: after!.status, reason } });
    return { visit: after };
  });
}
