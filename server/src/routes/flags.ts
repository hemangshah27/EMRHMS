/**
 * Reason for visit and attention flags (user request, 16 Dec 2026).
 *
 * Reason for visit: several VIS-01 codes on the visit, one shared value that reception, the
 * optometrist, a counsellor or the doctor can change; every screen shows the same value with who
 * set it last.
 *
 * Attention flags (CORE "Attention flags", ATN-xx): a patient who needs special attention
 * (first high glasses power, proposed cataract surgery, fever follow-up ...) is flagged. Staff add
 * follow-up remarks (FUP-xx outcome + words) until the flag is resolved with a note. The recall
 * list in Reports filters flags by kind, status and dates.
 */
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { SECTION, FlagNoteRequest, RaiseFlagRequest, ResolveFlagRequest, VisitReasonsRequest } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, masterItem, masterOption, patient, patientFlag, patientFlagNote, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { enabledModules } from './lists.js';

/** Who can set the reason for visit: reception, queue desk, optometrist, examination (counsellor, physio), doctor. */
const REASON_EDITORS = [SECTION.registration, SECTION.queue, SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx];
/** Who can raise, follow up and resolve a flag: anyone who sees patients, plus reports (the recall desk). */
const FLAG_EDITORS = [...REASON_EDITORS, SECTION.reports];

export type FlagKind = { code: string; label: string; module: string; when: string; recallDays: number | null; note: string };

/** Attention flags of the modules switched on (a GP clinic sees only CORE ones). */
export async function flagKinds(db: DbOrTx, all = false): Promise<FlagKind[]> {
  const modules = await enabledModules(db);
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Attention flags')))
    .orderBy(asc(masterItem.rowNo));
  return rows
    .map((r) => {
      const d = r.data as Record<string, unknown>;
      const days = Number(d['Recall after (days)']);
      return {
        code: r.code!,
        label: String(d['Flag'] ?? r.code),
        module: String(d['Module'] ?? 'CORE'),
        when: String(d['Suggested when'] ?? ''),
        recallDays: Number.isFinite(days) && d['Recall after (days)'] != null ? days : null,
        note: String(d['Note'] ?? ''),
      };
    })
    .filter((f) => all || modules.includes(f.module));
}

async function outcomes(db: DbOrTx) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists'), sql`${masterItem.data}->>'List code' = 'FUP'`))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => ({ code: r.code!, label: String((r.data as Record<string, unknown>)['Item'] ?? r.code) }));
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

/** Flags of the given patients (or by filter), with their follow-up notes, newest first. */
async function flagRows(db: DbOrTx, orgId: string, where: ReturnType<typeof and>[]) {
  const rows = await db
    .select({ f: patientFlag, patientNo: patient.patientNo, name: patient.name, mobile: patient.mobile, sex: patient.sex, dob: patient.dob, city: patient.city })
    .from(patientFlag)
    .innerJoin(patient, eq(patient.id, patientFlag.patientId))
    .where(and(eq(patientFlag.organisationId, orgId), ...where))
    .orderBy(desc(patientFlag.raisedAt))
    .limit(2000);
  const ids = rows.map((r) => r.f.id);
  const notes = ids.length ? await db.select().from(patientFlagNote).where(inArray(patientFlagNote.flagId, ids)).orderBy(asc(patientFlagNote.at)) : [];
  const kinds = new Map((await flagKinds(db, true)).map((k) => [k.code, k]));
  const outs = new Map((await outcomes(db)).map((o) => [o.code, o.label]));
  return rows.map(({ f, ...p }) => ({
    id: f.id,
    patientId: f.patientId,
    visitId: f.visitId,
    code: f.flagCode,
    label: kinds.get(f.flagCode)?.label ?? f.flagCode,
    module: kinds.get(f.flagCode)?.module ?? 'CORE',
    note: f.note,
    status: f.status,
    dueDate: f.dueDate,
    overdue: f.status === 'open' && !!f.dueDate && f.dueDate < today(),
    raisedBy: f.raisedByName,
    raisedAt: f.raisedAt,
    resolvedBy: f.resolvedByName,
    resolvedAt: f.resolvedAt,
    resolution: f.resolution,
    patient: p,
    notes: notes
      .filter((n) => n.flagId === f.id)
      .map((n) => ({ id: n.id, outcome: n.outcome, outcomeLabel: n.outcome ? (outs.get(n.outcome) ?? n.outcome) : null, note: n.note, by: n.byName, at: n.at })),
  }));
}

/** Open flag codes of a patient (the assist does not suggest these again). */
export async function openFlagCodes(db: DbOrTx, patientId: string): Promise<string[]> {
  const rows = await db.select({ c: patientFlag.flagCode }).from(patientFlag).where(and(eq(patientFlag.patientId, patientId), eq(patientFlag.status, 'open')));
  return [...new Set(rows.map((r) => r.c))];
}

export function flagRoutes(app: FastifyInstance, ctx: AppContext) {
  /* ---------------------------------------------------------------- reason for visit */
  async function reasonsOf(visitId: string, orgId: string) {
    const [v] = await ctx.db
      .select({ reasons: visit.reasons, reason: visit.reason, at: visit.reasonAt, by: appUser.displayName })
      .from(visit)
      .leftJoin(appUser, eq(appUser.id, visit.reasonBy))
      .where(and(eq(visit.id, visitId), eq(visit.organisationId, orgId)));
    if (!v) throw new HttpError(404, 'Visit not found');
    const codes = v.reasons ? v.reasons.split(',') : v.reason ? [v.reason] : [];
    return { codes, by: v.by, at: v.at };
  }

  app.get<{ Params: { id: string } }>('/api/visits/:id/reasons', { preHandler: requireLogin }, async (req) => reasonsOf(req.params.id, req.user!.organisationId));

  app.put<{ Params: { id: string } }>('/api/visits/:id/reasons', { preHandler: requireAny(REASON_EDITORS, 'edit') }, async (req) => {
    const { reasons } = parse(VisitReasonsRequest, req.body);
    const me = req.user!;
    const codes = [...new Set(reasons)];
    if (codes.length) {
      const known = await ctx.db.select({ c: masterOption.optionCode }).from(masterOption).where(and(eq(masterOption.fieldCode, 'VIS-01'), inArray(masterOption.optionCode, codes)));
      const bad = codes.find((c) => !known.some((k) => k.c === c));
      if (bad) throw new HttpError(400, `${bad} is not a reason for visit`);
    }
    const before = await reasonsOf(req.params.id, me.organisationId);
    await ctx.db
      .update(visit)
      .set({ reasons: codes.length ? codes.join(',') : null, reason: codes[0] ?? null, reasonBy: me.id, reasonAt: new Date() })
      .where(eq(visit.id, req.params.id));
    await logActivity(ctx.db, actorOf(req), { action: 'visit.reasons', entity: 'visit', entityId: req.params.id, section: SECTION.queue, before: before.codes, after: codes });
    return { codes, by: me.displayName, at: new Date() };
  });

  /* ---------------------------------------------------------------- attention flags */
  app.get('/api/lists/flags', { preHandler: requireLogin }, async () => ({ flags: await flagKinds(ctx.db), outcomes: await outcomes(ctx.db) }));

  app.get<{ Params: { id: string } }>('/api/patients/:id/flags', { preHandler: requireLogin }, async (req) => ({
    flags: await flagRows(ctx.db, req.user!.organisationId, [eq(patientFlag.patientId, req.params.id)]),
  }));

  app.post<{ Params: { id: string } }>('/api/patients/:id/flags', { preHandler: requireAny(FLAG_EDITORS, 'edit') }, async (req) => {
    const body = parse(RaiseFlagRequest, req.body);
    const me = req.user!;
    const kind = (await flagKinds(ctx.db, true)).find((k) => k.code === body.code);
    if (!kind) throw new HttpError(400, `${body.code} is not an attention flag`);
    const [p] = await ctx.db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    if (body.visitId) {
      const [v] = await ctx.db.select({ id: visit.id }).from(visit).where(and(eq(visit.id, body.visitId), eq(visit.patientId, p.id)));
      if (!v) throw new HttpError(400, 'That visit is not this patient’s');
    }
    // one open flag of a kind per patient: a second raise adds its words as a note instead
    const [open] = await ctx.db.select().from(patientFlag).where(and(eq(patientFlag.patientId, p.id), eq(patientFlag.flagCode, body.code), eq(patientFlag.status, 'open')));
    if (open) {
      if (body.note) await ctx.db.insert(patientFlagNote).values({ flagId: open.id, note: body.note, byId: me.id, byName: me.displayName });
      return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, open.id)]))[0], existing: true };
    }
    const dueDate = body.dueDate ?? (kind.recallDays != null ? addDays(today(), kind.recallDays) : null);
    const [row] = await ctx.db
      .insert(patientFlag)
      .values({ organisationId: me.organisationId, patientId: p.id, visitId: body.visitId ?? null, flagCode: body.code, note: body.note ?? null, dueDate, raisedBy: me.id, raisedByName: me.displayName })
      .returning();
    await logActivity(ctx.db, actorOf(req), { action: 'flag.raise', entity: 'patient_flag', entityId: row!.id, section: SECTION.queue, after: { patientId: p.id, code: body.code, note: body.note, dueDate } });
    return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, row!.id)]))[0], existing: false };
  });

  async function myFlag(id: string, orgId: string) {
    const [f] = await ctx.db.select().from(patientFlag).where(and(eq(patientFlag.id, id), eq(patientFlag.organisationId, orgId)));
    if (!f) throw new HttpError(404, 'Flag not found');
    return f;
  }

  /** A follow-up remark: what was done (FUP outcome) and words; may move the recall date. */
  app.post<{ Params: { id: string } }>('/api/flags/:id/notes', { preHandler: requireAny(FLAG_EDITORS, 'edit') }, async (req) => {
    const body = parse(FlagNoteRequest, req.body);
    const me = req.user!;
    const f = await myFlag(req.params.id, me.organisationId);
    if (f.status !== 'open') throw new HttpError(409, 'This flag is resolved. Reopen it to add a remark.');
    if (body.outcome && !(await outcomes(ctx.db)).some((o) => o.code === body.outcome)) throw new HttpError(400, `${body.outcome} is not a follow-up outcome`);
    await ctx.db.insert(patientFlagNote).values({ flagId: f.id, outcome: body.outcome ?? null, note: body.note ?? null, byId: me.id, byName: me.displayName });
    if (body.dueDate) await ctx.db.update(patientFlag).set({ dueDate: body.dueDate }).where(eq(patientFlag.id, f.id));
    await logActivity(ctx.db, actorOf(req), { action: 'flag.note', entity: 'patient_flag', entityId: f.id, section: SECTION.queue, after: body });
    return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, f.id)]))[0] };
  });

  app.post<{ Params: { id: string } }>('/api/flags/:id/resolve', { preHandler: requireAny(FLAG_EDITORS, 'edit') }, async (req) => {
    const { resolution } = parse(ResolveFlagRequest, req.body);
    const me = req.user!;
    const f = await myFlag(req.params.id, me.organisationId);
    if (f.status !== 'open') throw new HttpError(409, 'This flag is already resolved');
    await ctx.db.update(patientFlag).set({ status: 'resolved', resolution, resolvedBy: me.id, resolvedByName: me.displayName, resolvedAt: new Date() }).where(eq(patientFlag.id, f.id));
    await logActivity(ctx.db, actorOf(req), { action: 'flag.resolve', entity: 'patient_flag', entityId: f.id, section: SECTION.queue, before: { status: f.status }, after: { status: 'resolved', resolution } });
    return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, f.id)]))[0] };
  });

  app.post<{ Params: { id: string } }>('/api/flags/:id/reopen', { preHandler: requireAny(FLAG_EDITORS, 'edit') }, async (req) => {
    const me = req.user!;
    const f = await myFlag(req.params.id, me.organisationId);
    if (f.status === 'open') return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, f.id)]))[0] };
    const [other] = await ctx.db.select({ id: patientFlag.id }).from(patientFlag).where(and(eq(patientFlag.patientId, f.patientId), eq(patientFlag.flagCode, f.flagCode), eq(patientFlag.status, 'open')));
    if (other) throw new HttpError(409, 'This patient already has an open flag of this kind');
    await ctx.db.update(patientFlag).set({ status: 'open', resolvedBy: null, resolvedByName: null, resolvedAt: null }).where(eq(patientFlag.id, f.id));
    await ctx.db.insert(patientFlagNote).values({ flagId: f.id, note: `Reopened (was resolved: ${f.resolution ?? ''})`, byId: me.id, byName: me.displayName });
    await logActivity(ctx.db, actorOf(req), { action: 'flag.reopen', entity: 'patient_flag', entityId: f.id, section: SECTION.queue, before: { status: f.status } });
    return { flag: (await flagRows(ctx.db, me.organisationId, [eq(patientFlag.id, f.id)]))[0] };
  });

  /**
   * Recall list: flags by kind, status (open, overdue, resolved, all) and raised-date range,
   * with the patient's phone and every follow-up remark. Counts by kind for the chips on top.
   */
  app.get<{ Querystring: { code?: string; status?: string; from?: string; to?: string } }>('/api/reports/flags', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const q = req.query;
    const date = /^\d{4}-\d{2}-\d{2}$/;
    const where = [];
    if (q.code) where.push(eq(patientFlag.flagCode, q.code));
    if (q.status === 'open' || q.status === 'overdue') where.push(eq(patientFlag.status, 'open'));
    if (q.status === 'resolved') where.push(eq(patientFlag.status, 'resolved'));
    if (q.from && date.test(q.from)) where.push(gte(patientFlag.raisedAt, new Date(`${q.from}T00:00:00`)));
    if (q.to && date.test(q.to)) where.push(lte(patientFlag.raisedAt, new Date(`${q.to}T23:59:59.999`)));
    let rows = await flagRows(ctx.db, req.user!.organisationId, where);
    if (q.status === 'overdue') rows = rows.filter((r) => r.overdue);
    // open first, then by recall date
    rows.sort((a, b) => (a.status === b.status ? (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') : a.status === 'open' ? -1 : 1));
    const counts: Record<string, { open: number; overdue: number; resolved: number }> = {};
    for (const r of rows) {
      const c = (counts[r.code] ??= { open: 0, overdue: 0, resolved: 0 });
      if (r.status === 'open') c.open++;
      else c.resolved++;
      if (r.overdue) c.overdue++;
    }
    return { rows, counts, kinds: await flagKinds(ctx.db, true) };
  });
}
