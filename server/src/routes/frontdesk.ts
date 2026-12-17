import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, appointment, bill, masterOption, observation, patient, patientMobileChange, patientNote, problemReport, visit } from '../db/schema.js';
import { HttpError, actorOf, can, parse, requireAccess, requireAny, requireLogin, workstationOf } from '../http.js';
import { logActivity } from '../audit/log.js';
import { ruleValues } from './rules.js';
import { createVisit } from './visits.js';
import { todayLocal } from '../core/numbering.js';

/**
 * Front desk (PR B, Dec 2026). Each part has its own switch in Settings > Rules:
 * staff notes (RUL-036), mobile number history (RUL-037), the red alert banner (RUL-038), one-box search
 * (RUL-039), Report a problem (RUL-069), quick re-visit (RUL-070), the doctor's day planner (RUL-071),
 * favourites (RUL-072). Referral sources report (RPT-37) is under Reports.
 */

const CLINICAL = [SECTION.registration, SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests, SECTION.billing] as const;

async function needRule(db: DbOrTx, code: string) {
  const rules = await ruleValues(db);
  if (!rules.on(code, true)) throw new HttpError(403, `Switched off in Settings > Rules (${code})`);
}

/** Record a change of mobile number (RUL-037). Called by the patient update with the before and after numbers. */
export async function recordMobileChange(
  db: DbOrTx,
  me: { id: string; organisationId: string; displayName: string },
  patientId: string,
  before: { mobile: string | null; altMobile: string | null },
  after: { mobile: string | null; altMobile: string | null },
) {
  const rules = await ruleValues(db);
  if (!rules.on('RUL-037', true)) return;
  for (const field of ['mobile', 'altMobile'] as const) {
    if ((before[field] ?? null) === (after[field] ?? null)) continue;
    await db.insert(patientMobileChange).values({ organisationId: me.organisationId, patientId, field, oldValue: before[field], newValue: after[field], byId: me.id, byName: me.displayName });
  }
}

/** Open staff notes for some patients (for the queue, case paper and bill). */
export async function openNotes(db: DbOrTx, organisationId: string, patientIds: string[]) {
  if (!patientIds.length) return [];
  return db
    .select()
    .from(patientNote)
    .where(and(eq(patientNote.organisationId, organisationId), inArray(patientNote.patientId, patientIds), isNull(patientNote.doneAt)))
    .orderBy(desc(patientNote.at));
}

const NoteRequest = z.object({ note: z.string().trim().min(1, 'Write the note').max(500) });
const ProblemRequest = z.object({
  note: z.string().trim().min(3, 'Say what went wrong').max(2000),
  path: z.string().max(300),
  screen: z.string().max(20).optional().nullable(),
  patientId: z.string().uuid().optional().nullable(),
  visitId: z.string().uuid().optional().nullable(),
  /** PNG or JPEG data URL, at most about 3 MB */
  picture: z
    .string()
    .max(4_000_000)
    .regex(/^data:image\/(png|jpeg);base64,/)
    .optional()
    .nullable(),
});
const CloseProblem = z.object({ reply: z.string().trim().max(1000).optional().nullable() });
const Favourites = z.object({ favourites: z.array(z.string().max(80).regex(/^(\/[\w\-/]*|action:[\w-]+)$/)).max(20) });

export function frontDeskRoutes(app: FastifyInstance, ctx: AppContext) {
  // ------------------------------------------------------------ staff notes (RUL-036)
  app.get<{ Params: { id: string }; Querystring: { all?: string } }>('/api/patients/:id/notes', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    const me = req.user!;
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-036', true)) return { on: false, notes: [] };
    const notes = await ctx.db
      .select()
      .from(patientNote)
      .where(and(eq(patientNote.organisationId, me.organisationId), eq(patientNote.patientId, req.params.id), req.query.all ? undefined : isNull(patientNote.doneAt)))
      .orderBy(desc(patientNote.at))
      .limit(50);
    return { on: true, notes };
  });

  app.post<{ Params: { id: string } }>('/api/patients/:id/notes', { preHandler: requireAny([...CLINICAL], 'edit') }, async (req) => {
    await needRule(ctx.db, 'RUL-036');
    const { note } = parse(NoteRequest, req.body);
    const me = req.user!;
    const [p] = await ctx.db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    const [row] = await ctx.db.insert(patientNote).values({ organisationId: me.organisationId, patientId: p.id, note, byId: me.id, byName: me.displayName }).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'patient.note', entity: 'patient', entityId: p.id, section: SECTION.registration, after: { note } });
    return { note: row };
  });

  app.post<{ Params: { id: string; noteId: string }; Body: { done?: boolean } }>('/api/patients/:id/notes/:noteId/done', { preHandler: requireAny([...CLINICAL], 'edit') }, async (req) => {
    const me = req.user!;
    const done = req.body?.done !== false;
    const [row] = await ctx.db
      .update(patientNote)
      .set(done ? { doneAt: new Date(), doneBy: me.id } : { doneAt: null, doneBy: null })
      .where(and(eq(patientNote.id, req.params.noteId), eq(patientNote.patientId, req.params.id), eq(patientNote.organisationId, me.organisationId)))
      .returning();
    if (!row) throw new HttpError(404, 'Note not found');
    await logActivity(ctx.db, actorOf(req), { action: done ? 'patient.note.done' : 'patient.note.reopen', entity: 'patient', entityId: req.params.id, section: SECTION.registration, after: { noteId: row.id } });
    return { note: row };
  });

  // ------------------------------------------------------------ mobile number history (RUL-037)
  app.get<{ Params: { id: string } }>('/api/patients/:id/mobile-history', { preHandler: requireAccess(SECTION.registration, 'view') }, async (req) => {
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-037', true)) return { on: false, changes: [] };
    const changes = await ctx.db
      .select()
      .from(patientMobileChange)
      .where(and(eq(patientMobileChange.organisationId, req.user!.organisationId), eq(patientMobileChange.patientId, req.params.id)))
      .orderBy(desc(patientMobileChange.at))
      .limit(50);
    return { on: true, changes };
  });

  // ------------------------------------------------------------ quick re-visit (RUL-070)
  /** What a re-visit would use: the last visit's doctor and reasons. */
  app.get<{ Params: { id: string } }>('/api/patients/:id/last-visit', { preHandler: requireAny([SECTION.registration, SECTION.queue], 'view') }, async (req) => {
    const me = req.user!;
    const [v] = await ctx.db
      .select({ id: visit.id, visitDate: visit.visitDate, reasons: visit.reasons, reason: visit.reason, doctorId: visit.doctorId, doctorName: appUser.displayName, status: visit.status })
      .from(visit)
      .leftJoin(appUser, eq(appUser.id, visit.doctorId))
      .where(and(eq(visit.patientId, req.params.id), eq(visit.organisationId, me.organisationId)))
      .orderBy(desc(visit.visitDate), desc(visit.createdAt))
      .limit(1);
    return { last: v ?? null };
  });

  app.post<{ Params: { id: string } }>('/api/patients/:id/revisit', { preHandler: requireAccess(SECTION.queue, 'edit') }, async (req) => {
    await needRule(ctx.db, 'RUL-070');
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      const [last] = await tx
        .select({ reasons: visit.reasons, reason: visit.reason, doctorId: visit.doctorId })
        .from(visit)
        .where(and(eq(visit.patientId, req.params.id), eq(visit.organisationId, me.organisationId)))
        .orderBy(desc(visit.visitDate), desc(visit.createdAt))
        .limit(1);
      const reasons = (last?.reasons ?? last?.reason ?? '').split(',').filter(Boolean);
      const v = await createVisit(tx, req, { patientId: req.params.id, reasons, doctorId: last?.doctorId ?? null });
      return { visit: v };
    });
  });

  // ------------------------------------------------------------ doctor's day planner (RUL-071)
  app.get<{ Querystring: { date?: string; doctorId?: string } }>('/api/planner', { preHandler: requireAny([SECTION.queue, SECTION.diagnosisRx], 'view') }, async (req) => {
    await needRule(ctx.db, 'RUL-071');
    const me = req.user!;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date ?? '') ? req.query.date! : todayLocal();
    const day = new Date(`${date}T00:00:00`);
    const next = new Date(day.getTime() + 24 * 3600_000);
    const doc = req.query.doctorId && /^[0-9a-f-]{36}$/.test(req.query.doctorId) ? req.query.doctorId : null;
    const appts = await ctx.db
      .select({
        id: appointment.id,
        startAt: appointment.startAt,
        minutes: appointment.minutes,
        status: appointment.status,
        reason: appointment.reason,
        note: appointment.note,
        doctorId: appointment.doctorId,
        patientId: appointment.patientId,
        visitId: appointment.visitId,
        name: sql<string>`coalesce(${patient.name}, ${appointment.name})`,
        patientNo: patient.patientNo,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .where(and(eq(appointment.branchId, me.branchId), gte(appointment.startAt, day), lt(appointment.startAt, next), doc ? or(eq(appointment.doctorId, doc), isNull(appointment.doctorId)) : undefined))
      .orderBy(asc(appointment.startAt));
    const visits = await ctx.db
      .select({
        id: visit.id,
        queueNo: visit.queueNo,
        status: visit.status,
        reason: visit.reason,
        doctorId: visit.doctorId,
        patientId: visit.patientId,
        appointmentId: visit.appointmentId,
        createdAt: visit.createdAt,
        calledAt: visit.calledAt,
        completedAt: visit.completedAt,
        name: patient.name,
        patientNo: patient.patientNo,
      })
      .from(visit)
      .innerJoin(patient, eq(patient.id, visit.patientId))
      .where(and(eq(visit.branchId, me.branchId), eq(visit.visitDate, date), doc ? or(eq(visit.doctorId, doc), isNull(visit.doctorId)) : undefined))
      .orderBy(asc(visit.queueNo));
    return { date, doctorId: doc, appointments: appts, visits };
  });

  // ------------------------------------------------------------ one-box search (RUL-039)
  app.get<{ Querystring: { q?: string } }>('/api/search', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-039', true)) return { on: false, patients: [], bills: [], diagnoses: [], oldMobiles: [] };
    const q = (req.query.q ?? '').trim().slice(0, 80);
    const out = { on: true, patients: [] as unknown[], bills: [] as unknown[], diagnoses: [] as unknown[], oldMobiles: [] as unknown[] };
    if (q.length < 2) return out;
    const digits = q.replace(/\D/g, '');
    const like = `%${q}%`;
    const seesPatients = CLINICAL.some((s) => can(me, s, 'view'));
    if (seesPatients) {
      out.patients = await ctx.db
        .select({ id: patient.id, patientNo: patient.patientNo, name: patient.name, nameLocal: patient.nameLocal, mobile: patient.mobile, sex: patient.sex, dob: patient.dob })
        .from(patient)
        .where(
          and(
            eq(patient.organisationId, me.organisationId),
            isNull(patient.cancelledAt),
            or(
              ilike(patient.name, like),
              ilike(patient.nameLocal, like),
              ilike(patient.patientNo, like),
              ilike(patient.oldId, like),
              digits.length >= 4 ? ilike(patient.mobile, `%${digits}%`) : undefined,
              digits.length >= 4 ? ilike(patient.altMobile, `%${digits}%`) : undefined,
            ),
          ),
        )
        .orderBy(desc(patient.createdAt))
        .limit(8);
      // a number the patient used to have (RUL-037)
      if (digits.length >= 6 && rules.on('RUL-037', true)) {
        out.oldMobiles = await ctx.db
          .select({ id: patient.id, patientNo: patient.patientNo, name: patient.name, oldValue: patientMobileChange.oldValue, at: patientMobileChange.at })
          .from(patientMobileChange)
          .innerJoin(patient, eq(patient.id, patientMobileChange.patientId))
          .where(and(eq(patientMobileChange.organisationId, me.organisationId), ilike(patientMobileChange.oldValue, `%${digits}%`)))
          .orderBy(desc(patientMobileChange.at))
          .limit(5);
      }
    }
    if (can(me, SECTION.billing, 'view')) {
      out.bills = await ctx.db
        .select({ id: bill.id, billNo: bill.billNo, billDate: bill.billDate, patientId: bill.patientId, name: patient.name, totalPaise: bill.totalPaise })
        .from(bill)
        .innerJoin(patient, eq(patient.id, bill.patientId))
        .where(and(eq(bill.organisationId, me.organisationId), ilike(bill.billNo, like)))
        .orderBy(desc(bill.createdAt))
        .limit(5);
    }
    if ([SECTION.examination, SECTION.diagnosisRx, SECTION.eyeExam].some((s) => can(me, s, 'view')) && q.length >= 3) {
      // diagnoses: by name (DX-01 options), by ICD-10 code, or written as free text
      const opts = await ctx.db
        .select({ code: masterOption.optionCode })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, 'DX-01'), ilike(masterOption.labelEn, like)))
        .limit(50);
      const codes = opts.map((o) => o.code);
      const rows = await ctx.db
        .select({
          patientId: observation.patientId,
          visitId: observation.visitId,
          valueCode: observation.valueCode,
          valueText: observation.valueText,
          visitDate: visit.visitDate,
          name: patient.name,
          patientNo: patient.patientNo,
          label: masterOption.labelEn,
        })
        .from(observation)
        .innerJoin(visit, eq(visit.id, observation.visitId))
        .innerJoin(patient, eq(patient.id, observation.patientId))
        .leftJoin(masterOption, eq(masterOption.optionCode, observation.valueCode))
        .where(
          and(
            eq(visit.organisationId, me.organisationId),
            isNull(observation.cancelledAt),
            or(
              and(eq(observation.fieldCode, 'DX-01'), codes.length ? or(inArray(observation.valueCode, codes), ilike(observation.valueText, like)) : ilike(observation.valueText, like)),
              and(eq(observation.fieldCode, 'ICD-10'), ilike(observation.valueCode, `${q}%`)),
            ),
          ),
        )
        .orderBy(desc(visit.visitDate))
        .limit(40);
      // one line per patient, newest visit first
      const seen = new Set<string>();
      out.diagnoses = rows.filter((r) => (seen.has(r.patientId) ? false : (seen.add(r.patientId), true))).slice(0, 8);
    }
    return out;
  });

  // ------------------------------------------------------------ favourites (RUL-072)
  app.get('/api/me/favourites', { preHandler: requireLogin }, async (req) => {
    const rules = await ruleValues(ctx.db);
    const [u] = await ctx.db.select({ favourites: appUser.favourites }).from(appUser).where(eq(appUser.id, req.user!.id));
    return { on: rules.on('RUL-072', true), favourites: u?.favourites ?? [] };
  });

  app.put('/api/me/favourites', { preHandler: requireLogin }, async (req) => {
    await needRule(ctx.db, 'RUL-072');
    const { favourites } = parse(Favourites, req.body);
    const list = [...new Set(favourites)];
    await ctx.db.update(appUser).set({ favourites: list, updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    return { favourites: list };
  });

  // ------------------------------------------------------------ Report a problem (RUL-069)
  app.post('/api/problems', { preHandler: requireLogin }, async (req) => {
    await needRule(ctx.db, 'RUL-069');
    const body = parse(ProblemRequest, req.body);
    const me = req.user!;
    const [row] = await ctx.db
      .insert(problemReport)
      .values({
        organisationId: me.organisationId,
        byId: me.id,
        byName: me.displayName,
        pcName: workstationOf(req),
        screen: body.screen ?? null,
        path: body.path,
        patientId: body.patientId ?? null,
        visitId: body.visitId ?? null,
        note: body.note,
        picture: body.picture ?? null,
      })
      .returning({ id: problemReport.id, at: problemReport.at });
    await logActivity(ctx.db, actorOf(req), { action: 'problem.report', entity: 'problem_report', entityId: row!.id, after: { screen: body.screen, path: body.path, note: body.note } });
    return { problem: row };
  });

  /** The admin's list (Activity log screen): newest first, open ones on top; pictures are fetched one by one. */
  app.get<{ Querystring: { closed?: string } }>('/api/problems', { preHandler: requireAccess(SECTION.activityLog, 'view') }, async (req) => {
    const rows = await ctx.db
      .select({
        id: problemReport.id,
        byName: problemReport.byName,
        pcName: problemReport.pcName,
        screen: problemReport.screen,
        path: problemReport.path,
        patientId: problemReport.patientId,
        visitId: problemReport.visitId,
        note: problemReport.note,
        hasPicture: sql<boolean>`${problemReport.picture} is not null`,
        at: problemReport.at,
        closedAt: problemReport.closedAt,
        reply: problemReport.reply,
        patientName: patient.name,
        patientNo: patient.patientNo,
      })
      .from(problemReport)
      .leftJoin(patient, eq(patient.id, problemReport.patientId))
      .where(and(eq(problemReport.organisationId, req.user!.organisationId), req.query.closed ? undefined : isNull(problemReport.closedAt)))
      .orderBy(desc(problemReport.at))
      .limit(200);
    return { problems: rows };
  });

  app.get<{ Params: { id: string } }>('/api/problems/:id/picture', { preHandler: requireAccess(SECTION.activityLog, 'view') }, async (req) => {
    const [row] = await ctx.db
      .select({ picture: problemReport.picture })
      .from(problemReport)
      .where(and(eq(problemReport.id, req.params.id), eq(problemReport.organisationId, req.user!.organisationId)));
    if (!row) throw new HttpError(404, 'Not found');
    return { picture: row.picture };
  });

  app.post<{ Params: { id: string } }>('/api/problems/:id/close', { preHandler: requireAccess(SECTION.activityLog, 'edit') }, async (req) => {
    const { reply } = parse(CloseProblem, req.body ?? {});
    const me = req.user!;
    const [row] = await ctx.db
      .update(problemReport)
      .set({ closedAt: new Date(), closedBy: me.id, reply: reply ?? null })
      .where(and(eq(problemReport.id, req.params.id), eq(problemReport.organisationId, me.organisationId)))
      .returning({ id: problemReport.id });
    if (!row) throw new HttpError(404, 'Not found');
    await logActivity(ctx.db, actorOf(req), { action: 'problem.close', entity: 'problem_report', entityId: row.id, after: { reply } });
    return { ok: true };
  });

  // ------------------------------------------------------------ referral sources report (RPT-37)
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/reports/referrals', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const me = req.user!;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to ?? '') ? req.query.to! : todayLocal();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from ?? '') ? req.query.from! : `${to.slice(0, 8)}01`;
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(new Date(`${to}T00:00:00`).getTime() + 24 * 3600_000);
    const month = sql<string>`to_char(${patient.createdAt}, 'YYYY-MM')`;
    const rows = await ctx.db
      .select({
        month,
        source: patient.referralType,
        sourceName: masterOption.labelEn,
        referredBy: sql<string | null>`nullif(trim(${patient.referredBy}), '')`,
        patients: sql<number>`count(*)::int`,
      })
      .from(patient)
      .leftJoin(masterOption, eq(masterOption.optionCode, patient.referralType))
      .where(and(eq(patient.organisationId, me.organisationId), isNull(patient.cancelledAt), gte(patient.createdAt, start), lt(patient.createdAt, end)))
      .groupBy(month, patient.referralType, masterOption.labelEn, sql`nullif(trim(${patient.referredBy}), '')`)
      .orderBy(month, sql`count(*) desc`);
    return { from, to, rows };
  });
}
