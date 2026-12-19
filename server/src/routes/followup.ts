import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import nodemailer from 'nodemailer';
import { APPOINTMENT_STATUS, BILL_STATUS, SECTION, VISIT_STATUS, addDays, followUpWindow, followUpWords, intervalDate, isClosed, openDay, patternDate, roughPrecision, type ClosedDays, type FollowUpPrecision } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, appointment, bill, masterItem, masterOption, observation, patient, printLog, visit, visitSend } from '../db/schema.js';
import { HttpError, actorOf, parse, requireAccess, requireAny } from '../http.js';
import { logActivity } from '../audit/log.js';
import { getSetting, putSetting } from './settings.js';
import { ruleValues } from './rules.js';
import { enabledModules } from './lists.js';
import { waNumber } from './keys.js';
import { assistForVisit } from '../clinical/assist.js';
import { workupDefs } from '../clinical/masters.js';
import { todayLocal } from '../core/numbering.js';

/**
 * Close the visit with a follow-up (user request, 17 Dec 2026). One key (F9 by default, FNK-13) and the Complete
 * button open the follow-up box: next visit date (quick buttons = the ADV-04 intervals), time, note, book it as an
 * appointment, a WhatsApp message, and the visit papers as one PDF by email with a tick per section
 * (CORE "Send sections", SND codes). The government rule is to always give a follow-up date: RUL-109 stops a
 * visit closing without one. Email goes from the clinic mail account (Settings > Email, RUL-113 on) or, with
 * RUL-113 off, the PDF is saved and the mail app opens (staff attach and send).
 */

const WORK = [SECTION.registration, SECTION.queue, SECTION.billing, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests];
/** ADV-04 options that mean "no date" (None, SOS). */
const NO_DATE = new Set(['ADV-04-001', 'ADV-04-010']);

const SaveFollowUp = z.object({
  /** ADV-04 interval picked (or null when only a date was typed). */
  code: z.string().regex(/^ADV-04-\d{3}$/).nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  /** day = exact; week / month = rough (RUL-116). Left out: worked out from the interval. */
  precision: z.enum(['day', 'week', 'month']).nullable().optional(),
  /** e.g. "2:6" = 2nd Saturday of the month of the interval */
  pattern: z.string().regex(/^(-1|[1-4]):[0-6]$/).nullable().optional(),
  /** After-surgery schedule (FUS code, RUL-120) and the later steps kept (ADV-04 codes, optional ones only if ticked). */
  schedule: z.string().regex(/^FUS-\d{2}$/).nullable().optional(),
  plan: z.array(z.string().regex(/^ADV-04-\d{3}$/)).max(12).optional(),
  /** Book (or move) an appointment on the follow-up date and time (RUL-111). */
  book: z.boolean().default(false),
  /** The patient's email for the visit papers (saved on the patient). */
  email: z.union([z.literal(''), z.string().trim().email().max(200)]).nullable().optional(),
});

const LogSend = z.object({
  channel: z.enum(['whatsapp', 'email']),
  to: z.string().trim().max(200).nullable().optional(),
  sections: z.array(z.string().regex(/^SND-\d{2}$/)).max(20).default([]),
});

const SendEmail = z.object({
  to: z.string().trim().email().max(200),
  sections: z.array(z.string().regex(/^SND-\d{2}$/)).min(1).max(20),
  fileName: z.string().trim().regex(/^[\w .()-]{1,120}\.pdf$/),
  /** The PDF made on the screen, base64. */
  pdf: z.string().min(100).max(20 * 1024 * 1024),
});

const EmailSettings = z.object({
  host: z.string().trim().min(3).max(200),
  port: z.number().int().min(1).max(65535),
  /** true = TLS from the start (port 465); false = STARTTLS (587) */
  secure: z.boolean(),
  user: z.string().trim().max(200),
  /** Left out or empty = keep the saved password. */
  password: z.string().max(200).optional(),
  from: z.string().trim().email().max(200),
  fromName: z.string().trim().max(120).optional(),
});
type EmailSettingsT = z.infer<typeof EmailSettings> & { password?: string };

/** Send sections (CORE "Send sections") whose module is on. */
export async function sendSections(db: DbOrTx) {
  const mods = new Set(await enabledModules(db));
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Send sections')))
    .orderBy(asc(masterItem.rowNo));
  return rows
    .map((r) => {
      const d = r.data as Record<string, unknown>;
      return { code: r.code!, key: String(d['Section key'] ?? ''), title: String(d['Section'] ?? ''), module: String(d['Module'] ?? 'CORE'), ticked: String(d['Ticked at start'] ?? '') === 'Yes' };
    })
    .filter((s) => mods.has(s.module));
}

async function loadVisit(db: DbOrTx, id: string, orgId: string) {
  const [v] = await db.select().from(visit).where(and(eq(visit.id, id), eq(visit.organisationId, orgId)));
  if (!v) throw new HttpError(404, 'Visit not found');
  return v;
}

/** The follow-up interval the doctor picked in the case paper (ADV-04), if any. */
async function adviceInterval(db: DbOrTx, visitId: string) {
  const [o] = await db
    .select({ code: observation.valueCode })
    .from(observation)
    .where(and(eq(observation.visitId, visitId), eq(observation.fieldCode, 'ADV-04'), isNull(observation.cancelledAt)))
    .orderBy(desc(observation.performedAt))
    .limit(1);
  return o?.code ?? null;
}

/** A visit has a follow-up once the box was saved, or the case paper has an ADV-04 interval. */
export async function hasFollowUp(db: DbOrTx, v: typeof visit.$inferSelect) {
  return !!v.followUpAt || !!(await adviceInterval(db, v.id));
}

/** Follow-up schedules (CORE "Follow-up schedules") whose module is on. */
export async function followUpSchedules(db: DbOrTx) {
  const mods = new Set(await enabledModules(db));
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Follow-up schedules')))
    .orderBy(asc(masterItem.rowNo));
  const codes = (v: unknown) => String(v ?? '').split(',').map((x) => x.trim()).filter((x) => /^ADV-04-\d{3}$/.test(x));
  return rows
    .map((r) => {
      const d = r.data as Record<string, unknown>;
      return { code: r.code!, name: String(d['Schedule'] ?? ''), steps: codes(d['Steps (ADV-04 codes, in order)']), optional: codes(d['If required (ADV-04 codes)']), module: String(d['Module'] ?? 'CORE') };
    })
    .filter((x) => mods.has(x.module));
}

export async function closedDays(db: DbOrTx): Promise<ClosedDays> {
  return (await getSetting<ClosedDays>(db, 'closed-days')) ?? { weekly: [], dates: [] };
}

async function adviceLabels(db: DbOrTx) {
  const rows = await db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(eq(masterOption.fieldCode, 'ADV-04'));
  return new Map(rows.map((r) => [r.code, r.label ?? r.code]));
}

async function mailer(db: DbOrTx) {
  const s = await getSetting<EmailSettingsT>(db, 'email');
  if (!s?.host || !s.from) return null;
  return {
    s,
    t: nodemailer.createTransport({ host: s.host, port: s.port, secure: s.secure, auth: s.user ? { user: s.user, pass: s.password ?? '' } : undefined, connectionTimeout: 15000, greetingTimeout: 15000 }),
  };
}

export function followUpRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Everything the follow-up box needs for one visit. */
  app.get<{ Params: { id: string } }>('/api/visits/:id/follow-up', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const [p] = await ctx.db.select().from(patient).where(eq(patient.id, v.patientId));
    const rules = await ruleValues(ctx.db);
    const rough = rules.on('RUL-116', true);
    const opts = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'ADV-04'), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
    const options = opts
      .map((o) => ({ code: o.code, label: o.label ?? o.code, date: NO_DATE.has(o.code) ? null : intervalDate(v.visitDate, o.label ?? ''), precision: (rough ? roughPrecision(o.label ?? '') : 'day') as FollowUpPrecision }))
      // nearest first; None and SOS at the end
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.code.localeCompare(b.code));
    const advice = await adviceInterval(ctx.db, v.id);
    const [by] = v.followUpBy ? await ctx.db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, v.followUpBy)) : [];
    const [appt] = v.followUpAppointmentId ? await ctx.db.select().from(appointment).where(eq(appointment.id, v.followUpAppointmentId)) : [];
    const bills = await ctx.db.select({ id: bill.id, billNo: bill.billNo, status: bill.status }).from(bill).where(and(eq(bill.visitId, v.id), ne(bill.status, BILL_STATUS.cancelled)));
    const [est] = await ctx.db.select({ id: printLog.id }).from(printLog).where(and(eq(printLog.visitId, v.id), eq(printLog.what, 'estimate-saved'))).limit(1);
    const sends = await ctx.db
      .select({ channel: visitSend.channel, to: visitSend.sentTo, sections: visitSend.sections, how: visitSend.how, error: visitSend.error, at: visitSend.sentAt, by: appUser.displayName })
      .from(visitSend)
      .leftJoin(appUser, eq(appUser.id, visitSend.sentBy))
      .where(eq(visitSend.visitId, v.id))
      .orderBy(desc(visitSend.sentAt));
    const mail = await getSetting<EmailSettingsT>(ctx.db, 'email');
    // the diagnosis's usual follow-up (Diagnosis workups), as a hint (RUL-119)
    let hints: { diagnosis: string; followUp: string }[] = [];
    if (rules.on('RUL-119', true)) {
      try {
        const a = await assistForVisit(ctx.db, v.id, req.user!.organisationId);
        const defs = await workupDefs(ctx.db);
        hints = a.workups
          .filter((w) => w.why === 'diagnosis')
          .map((w) => defs.find((d) => d.code === w.code))
          .filter((d): d is NonNullable<typeof d> => !!d?.followUp)
          .map((d) => ({ diagnosis: d.diagnosis, followUp: d.followUp! }));
      } catch {
        hints = [];
      }
    }
    return {
      visit: { id: v.id, visitDate: v.visitDate, status: v.status, doctorId: v.doctorId },
      patient: { id: p!.id, name: p!.name, email: p!.email, mobile: p!.mobile },
      followUp: v.followUpAt
        ? {
            code: v.followUpCode,
            date: v.followUpDate,
            time: v.followUpTime,
            note: v.followUpNote,
            precision: (v.followUpPrecision ?? 'day') as FollowUpPrecision,
            pattern: v.followUpPattern,
            schedule: v.followUpSchedule,
            plan: v.followUpPlan ?? [],
            words: v.followUpDate ? followUpWords(v.followUpDate, (v.followUpPrecision ?? 'day') as FollowUpPrecision) : null,
            by: by?.name ?? null,
            at: v.followUpAt,
            appointment: appt ? { id: appt.id, startAt: appt.startAt, status: appt.status } : null,
          }
        : null,
      /** Before the box is saved: the case paper's ADV-04 interval as a starting value. */
      suggested: advice ? { code: advice } : null,
      hints,
      options,
      schedules: rules.on('RUL-120', true) ? await followUpSchedules(ctx.db) : [],
      closed: await closedDays(ctx.db),
      sections: await sendSections(ctx.db),
      papers: { bills: bills.map((b) => b.id), estimate: !!est },
      sends,
      rules: {
        box: rules.on('RUL-107', true),
        onComplete: rules.on('RUL-108', true),
        must: rules.on('RUL-109', false),
        time: rules.on('RUL-110', true),
        book: rules.on('RUL-111', true),
        email: rules.on('RUL-112', true),
        clinicMail: rules.on('RUL-113', false) && !!mail?.host,
        rough,
        closedNext: rules.on('RUL-117', true),
      },
    };
  });

  /** Save the follow-up (and book or move its appointment). */
  app.put<{ Params: { id: string } }>('/api/visits/:id/follow-up', { preHandler: requireAny(WORK, 'edit') }, async (req) => {
    const body = parse(SaveFollowUp, req.body);
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-107', true)) throw new HttpError(403, 'The follow-up box is switched off (Settings > Rules RUL-107)');
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const labels = await adviceLabels(ctx.db);
    const noDate = !!body.code && NO_DATE.has(body.code);
    if (!body.code && !body.date) throw new HttpError(400, 'Say the follow-up: after how long (15 days, 1 month ...), a date, or None / SOS');
    if (body.code && !labels.has(body.code)) throw new HttpError(400, 'Unknown follow-up interval');
    let date: string | null = null;
    let precision: FollowUpPrecision | null = null;
    let pattern: string | null = null;
    if (!noDate) {
      const fromCode = body.code ? intervalDate(v.visitDate, labels.get(body.code)!) : null;
      if (body.date) {
        // a typed date is exact unless a rough week / month was asked for
        date = body.date;
        precision = rules.on('RUL-116', true) && body.precision && body.precision !== 'day' ? body.precision : 'day';
      } else {
        date = fromCode;
        precision = rules.on('RUL-116', true) ? (body.precision ?? roughPrecision(labels.get(body.code!)!)) : 'day';
      }
      if (body.pattern && date) {
        pattern = body.pattern;
        date = patternDate(body.pattern, date, addDays(v.visitDate, 1));
        precision = 'day';
      }
      if (!date) throw new HttpError(400, 'Give a date, or pick after how long');
      if (date < v.visitDate) throw new HttpError(400, 'The follow-up date is before the visit date');
      // a closed day (Settings > Closed days): the next open day, or the day before (RUL-117)
      if (precision === 'day') date = openDay(date, await closedDays(ctx.db), rules.on('RUL-117', true) ? 1 : -1);
    }
    if (rules.on('RUL-109', false) && body.code === 'ADV-04-001' && !body.note) throw new HttpError(400, 'Write why no follow-up is needed (government rule, RUL-109)');
    const time = date && precision === 'day' && rules.on('RUL-110', true) ? (body.time ?? null) : null;
    // after-surgery schedule (RUL-120): the later steps, each from the visit date
    let schedule: string | null = null;
    let plan: { code: string; label: string; date: string; precision: FollowUpPrecision; optional: boolean }[] | null = null;
    if (body.schedule && rules.on('RUL-120', true)) {
      const sc = (await followUpSchedules(ctx.db)).find((x) => x.code === body.schedule);
      if (!sc) throw new HttpError(400, 'Unknown follow-up schedule');
      schedule = sc.code;
      const keep = new Set(body.plan ?? sc.steps);
      plan = [...sc.steps, ...sc.optional]
        .filter((c) => c !== body.code && keep.has(c))
        .map((c) => {
          const label = labels.get(c) ?? c;
          const pr: FollowUpPrecision = rules.on('RUL-116', true) ? roughPrecision(label) : 'day';
          return { code: c, label, date: intervalDate(v.visitDate, label)!, precision: pr, optional: sc.optional.includes(c) };
        })
        .filter((x) => x.date && (!date || x.date > date))
        .sort((a, b) => a.date.localeCompare(b.date));
    }
    return ctx.db.transaction(async (tx) => {
      let apptId = v.followUpAppointmentId;
      // only an exact day can be booked; a rough week / month is booked later, when the patient fixes a day
      if (body.book && rules.on('RUL-111', true) && date && precision === 'day') {
        const startAt = new Date(`${date}T${time ?? '10:00'}:00`);
        const [old] = apptId ? await tx.select().from(appointment).where(eq(appointment.id, apptId)) : [];
        if (old && old.status === APPOINTMENT_STATUS.booked) {
          await tx.update(appointment).set({ startAt, note: body.note ?? old.note }).where(eq(appointment.id, old.id));
        } else {
          const [p] = await tx.select({ name: patient.name, mobile: patient.mobile }).from(patient).where(eq(patient.id, v.patientId));
          const [a] = await tx
            .insert(appointment)
            .values({ organisationId: v.organisationId, branchId: v.branchId, patientId: v.patientId, name: p?.name ?? null, mobile: p?.mobile ?? null, doctorId: v.doctorId, startAt, minutes: 10, reason: 'VIS-01-002', note: body.note ? `Follow-up: ${body.note}` : 'Follow-up', createdBy: req.user!.id })
            .returning();
          apptId = a!.id;
        }
      } else if (apptId) {
        // unticked: a booked follow-up appointment is cancelled
        const [old] = await tx.select().from(appointment).where(eq(appointment.id, apptId));
        if (old?.status === APPOINTMENT_STATUS.booked) await tx.update(appointment).set({ status: APPOINTMENT_STATUS.cancelled }).where(eq(appointment.id, old.id));
        apptId = null;
      }
      const [after] = await tx
        .update(visit)
        .set({
          followUpCode: body.code ?? null,
          followUpDate: date,
          followUpTime: time,
          followUpNote: body.note || null,
          followUpPrecision: precision,
          followUpPattern: pattern,
          followUpSchedule: schedule,
          followUpPlan: plan,
          followUpBy: req.user!.id,
          followUpAt: new Date(),
          followUpAppointmentId: apptId,
        })
        .where(eq(visit.id, v.id))
        .returning();
      if (body.email !== undefined) await tx.update(patient).set({ email: body.email || null }).where(eq(patient.id, v.patientId));
      await logActivity(tx, actorOf(req), {
        action: 'visit.follow-up',
        entity: 'visit',
        entityId: v.id,
        before: { code: v.followUpCode, date: v.followUpDate, time: v.followUpTime, precision: v.followUpPrecision, note: v.followUpNote },
        after: { code: after!.followUpCode, date, time, precision, pattern, schedule, plan, note: after!.followUpNote, appointmentId: apptId },
      });
      return { followUp: { code: after!.followUpCode, date, time, precision, pattern, schedule, plan: plan ?? [], note: after!.followUpNote, words: date && precision ? followUpWords(date, precision) : null, appointmentId: apptId } };
    });
  });

  /** How busy a day is, for the follow-up box: appointments, follow-ups due, closed. */
  app.get<{ Querystring: { date?: string } }>('/api/follow-ups/day', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date ?? '') ? req.query.date! : null;
    if (!date) throw new HttpError(400, 'Give a date');
    const day = new Date(`${date}T00:00:00`);
    const next = new Date(day.getTime() + 24 * 3600_000);
    const org = req.user!.organisationId;
    const [a] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(and(eq(appointment.organisationId, org), gte(appointment.startAt, day), lte(appointment.startAt, next), eq(appointment.status, APPOINTMENT_STATUS.booked)));
    const [f] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(visit)
      .where(and(eq(visit.organisationId, org), eq(visit.followUpDate, date), eq(visit.followUpPrecision, 'day')));
    const closed = await closedDays(ctx.db);
    return { date, appointments: a?.n ?? 0, followUps: f?.n ?? 0, closed: isClosed(date, closed), closedNote: closed.dates.find((x) => x.date === date)?.note ?? null };
  });

  /** Settings > Closed days: weekly off days and dates the clinic is closed (follow-ups move off them, RUL-117). */
  app.get('/api/settings/closed-days', { preHandler: requireAny(WORK, 'view') }, async () => ({ closed: await closedDays(ctx.db) }));
  app.put('/api/settings/closed-days', { preHandler: requireAny([SECTION.settings, SECTION.queue], 'edit') }, async (req) => {
    const body = parse(
      z.object({
        weekly: z.array(z.number().int().min(0).max(6)).max(6),
        dates: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(120).nullable().optional() })).max(400),
      }),
      req.body,
    );
    const value: ClosedDays = { weekly: [...new Set(body.weekly)].sort(), dates: [...new Map(body.dates.map((d) => [d.date, { date: d.date, note: d.note ?? null }])).values()].sort((a, b) => a.date.localeCompare(b.date)) };
    await putSetting(ctx.db, 'closed-days', value);
    await logActivity(ctx.db, actorOf(req), { action: 'settings.closed-days', entity: 'setting', entityId: 'closed-days', after: value });
    return { closed: value };
  });

  /** Record a message staff sent themselves (WhatsApp, or the PDF from their mail app). */
  app.post<{ Params: { id: string } }>('/api/visits/:id/sends', { preHandler: requireAny(WORK, 'edit') }, async (req) => {
    const body = parse(LogSend, req.body);
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    await ctx.db.insert(visitSend).values({ organisationId: v.organisationId, visitId: v.id, channel: body.channel, sentTo: body.to ?? null, sections: body.sections.join(',') || null, how: 'manual', sentBy: req.user!.id });
    return { ok: true };
  });

  /** Email the visit papers (PDF made on the screen) from the clinic mail account (RUL-113). */
  app.post<{ Params: { id: string } }>('/api/visits/:id/email', { preHandler: requireAny(WORK, 'edit'), bodyLimit: 30 * 1024 * 1024 }, async (req) => {
    const body = parse(SendEmail, req.body);
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-112', true)) throw new HttpError(403, 'Email of visit papers is switched off (Settings > Rules RUL-112)');
    if (!rules.on('RUL-113', false)) throw new HttpError(409, 'Sending from the clinic mail account is off (RUL-113): save the PDF and send it from your mail app');
    const m = await mailer(ctx.db);
    if (!m) throw new HttpError(409, 'Fill in the clinic mail account first (Settings > Email)');
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const [p] = await ctx.db.select().from(patient).where(eq(patient.id, v.patientId));
    const text = await emailText(ctx.db, v, p!);
    const lh = await getSetting<{ clinicName?: string }>(ctx.db, 'letterhead');
    try {
      await m.t.sendMail({
        from: m.s.fromName ? { name: m.s.fromName, address: m.s.from } : m.s.from,
        to: body.to,
        subject: `${lh?.clinicName ?? 'Clinic'}: visit papers ${v.visitDate}`,
        text,
        attachments: [{ filename: body.fileName, content: Buffer.from(body.pdf, 'base64'), contentType: 'application/pdf' }],
      });
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : 'Not sent';
      await ctx.db.insert(visitSend).values({ organisationId: v.organisationId, visitId: v.id, channel: 'email', sentTo: body.to, sections: body.sections.join(','), how: 'failed', error, sentBy: req.user!.id });
      throw new HttpError(502, `The email was not sent: ${error}`);
    }
    await ctx.db.insert(visitSend).values({ organisationId: v.organisationId, visitId: v.id, channel: 'email', sentTo: body.to, sections: body.sections.join(','), how: 'server', sentBy: req.user!.id });
    if (!p!.email) await ctx.db.update(patient).set({ email: body.to }).where(eq(patient.id, p!.id));
    await logActivity(ctx.db, actorOf(req), { action: 'visit.email', entity: 'visit', entityId: v.id, after: { to: body.to, sections: body.sections } });
    return { ok: true };
  });

  /** The email text (CORE "Message templates" MSG-05), for the server mail or the mail app. */
  app.get<{ Params: { id: string } }>('/api/visits/:id/email-text', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const [p] = await ctx.db.select().from(patient).where(eq(patient.id, v.patientId));
    const lh = await getSetting<{ clinicName?: string }>(ctx.db, 'letterhead');
    return { subject: `${lh?.clinicName ?? 'Clinic'}: visit papers ${v.visitDate}`, text: await emailText(ctx.db, v, p!) };
  });

  /* ---------------------------------------------------------------- Settings > Email */
  app.get('/api/settings/email', { preHandler: requireAccess(SECTION.settings, 'view') }, async () => {
    const s = await getSetting<EmailSettingsT>(ctx.db, 'email');
    if (!s) return { email: null };
    const { password, ...rest } = s;
    return { email: { ...rest, hasPassword: !!password } };
  });

  app.put('/api/settings/email', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const body = parse(EmailSettings, req.body);
    const before = await getSetting<EmailSettingsT>(ctx.db, 'email');
    const value: EmailSettingsT = { ...body, password: body.password ? body.password : (before?.password ?? '') };
    await putSetting(ctx.db, 'email', value);
    const { password: _p, ...shown } = value;
    await logActivity(ctx.db, actorOf(req), { action: 'settings.email', entity: 'setting', entityId: 'email', after: shown });
    return { email: { ...shown, hasPassword: !!value.password } };
  });

  /** Send a test email to check the account. */
  app.post('/api/settings/email/test', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const { to } = parse(z.object({ to: z.string().trim().email() }), req.body);
    const m = await mailer(ctx.db);
    if (!m) throw new HttpError(409, 'Save the mail account first');
    try {
      await m.t.sendMail({ from: m.s.fromName ? { name: m.s.fromName, address: m.s.from } : m.s.from, to, subject: 'Test email from the clinic software', text: 'The clinic mail account works.' });
    } catch (e) {
      throw new HttpError(502, `Not sent: ${e instanceof Error ? e.message.slice(0, 300) : 'error'}`);
    }
    return { ok: true };
  });

  /**
   * Can this bill print? (RUL-114) A bill of a visit prints only once the visit's follow-up is fixed: the box was
   * saved (a date, or None / SOS) or the case paper has an ADV-04 interval. Bills without a visit always print.
   */
  app.get<{ Params: { id: string } }>('/api/bills/:id/follow-up-check', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    const [b] = await ctx.db.select({ visitId: bill.visitId }).from(bill).where(and(eq(bill.id, req.params.id), eq(bill.organisationId, req.user!.organisationId)));
    if (!b) throw new HttpError(404, 'Bill not found');
    if (!b.visitId || !(await ruleValues(ctx.db)).on('RUL-114', true)) return { ok: true, visitId: b.visitId };
    const v = await loadVisit(ctx.db, b.visitId, req.user!.organisationId);
    const ok = await hasFollowUp(ctx.db, v);
    return { ok, visitId: v.id, reason: ok ? null : 'Fix the follow-up of this visit first (a date, or None / SOS). Then the bill prints.' };
  });

  /**
   * Follow-up calendar (RUL-115): every follow-up from the box, its after-surgery steps too, by month (years ahead),
   * or the Remind list (the next RUL-118 days) or the Missed list (the last 60 days). A rough follow-up covers its
   * week or month. Came = a later visit on or after 3 days before its window.
   */
  app.get<{ Querystring: { month?: string; list?: string } }>('/api/follow-ups', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-115', true)) throw new HttpError(403, 'The follow-up calendar is switched off (Settings > Rules RUL-115)');
    const today = todayLocal();
    const list = req.query.list === 'remind' || req.query.list === 'missed' ? req.query.list : 'month';
    const month = /^\d{4}-\d{2}$/.test(req.query.month ?? '') ? req.query.month! : today.slice(0, 7);
    const remindDays = rules.num('RUL-118', 2);
    const [from, to] =
      list === 'remind' ? [today, addDays(today, remindDays)] : list === 'missed' ? [addDays(today, -60), addDays(today, -1)] : followUpWindow(`${month}-01`, 'month');
    // rough follow-ups reach a little outside their anchor date: look a month either side, then filter by window
    const lo = addDays(from, -31);
    const hi = addDays(to, 31);
    const inPlan = sql`exists (select 1 from jsonb_array_elements(${visit.followUpPlan}) e where e->>'date' between ${lo} and ${hi})`;
    const rows = await ctx.db
      .select({ v: visit, p: patient })
      .from(visit)
      .innerJoin(patient, eq(patient.id, visit.patientId))
      .where(and(eq(visit.organisationId, req.user!.organisationId), ne(visit.status, VISIT_STATUS.cancelled), or(and(isNotNull(visit.followUpDate), gte(visit.followUpDate, lo), lte(visit.followUpDate, hi)), inPlan)));
    const pids = [...new Set(rows.map((r) => r.p.id))];
    const later = pids.length ? await ctx.db.select({ patientId: visit.patientId, visitDate: visit.visitDate }).from(visit).where(and(inArray(visit.patientId, pids), ne(visit.status, VISIT_STATUS.cancelled))) : [];
    const apptIds = rows.map((r) => r.v.followUpAppointmentId).filter((x): x is string => !!x);
    const appts = apptIds.length ? await ctx.db.select({ id: appointment.id, status: appointment.status }).from(appointment).where(inArray(appointment.id, apptIds)) : [];
    const sentRows = rows.length
      ? await ctx.db.select({ visitId: visitSend.visitId, at: visitSend.sentAt }).from(visitSend).where(and(inArray(visitSend.visitId, rows.map((r) => r.v.id)), eq(visitSend.channel, 'whatsapp')))
      : [];
    const cc = rules.num('RUL-003', 91);
    const items = rows.flatMap(({ v, p }) => {
      const steps = [
        ...(v.followUpDate ? [{ step: 0, code: v.followUpCode, label: null as string | null, date: v.followUpDate, precision: (v.followUpPrecision ?? 'day') as FollowUpPrecision, optional: false, time: v.followUpTime }] : []),
        ...(v.followUpPlan ?? []).map((x, i) => ({ step: i + 1, code: x.code, label: x.label, date: x.date, precision: x.precision, optional: x.optional, time: null as string | null })),
      ];
      return steps.flatMap((st) => {
        const [ws, we] = followUpWindow(st.date, st.precision);
        // on the list when its window touches the range (month view: the month of its anchor date for rough ones)
        const show = list === 'month' ? st.date >= from && st.date <= to : ws <= to && we >= from;
        if (!show) return [];
        const came = later.some((x) => x.patientId === p.id && x.visitDate > v.visitDate && x.visitDate >= addDays(ws, -3));
        const a = st.step === 0 ? appts.find((x) => x.id === v.followUpAppointmentId) : undefined;
        const state = came ? 'came' : a?.status === APPOINTMENT_STATUS.booked ? 'booked' : we < today ? 'missed' : 'due';
        if (list === 'missed' && state !== 'missed') return [];
        if (list === 'remind' && state === 'came') return [];
        const reminded = sentRows.some((x) => x.visitId === v.id && x.at.getTime() > Date.parse(`${addDays(ws, -remindDays - 1)}T00:00:00`));
        return [
          {
            key: `${v.id}:${st.step}`,
            visitId: v.id,
            visitDate: v.visitDate,
            step: st.step,
            stepLabel: st.label,
            optional: st.optional,
            date: st.date,
            precision: st.precision,
            words: followUpWords(st.date, st.precision),
            time: st.time,
            note: st.step === 0 ? v.followUpNote : null,
            state,
            reminded,
            patient: { id: p.id, name: p.name, patientNo: p.patientNo, mobile: p.mobile, email: p.email, wa: p.mobileCc ? null : waNumber(p.mobile, cc) },
          },
        ];
      });
    });
    items.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
    return { list, month, from, to, remindDays, items };
  });
}

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function emailText(db: DbOrTx, v: typeof visit.$inferSelect, p: typeof patient.$inferSelect) {
  const [t] = await db.select({ data: masterItem.data }).from(masterItem).where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Message templates'), eq(masterItem.code, 'MSG-05')));
  const tpl = String((t?.data as Record<string, unknown> | undefined)?.['English'] ?? 'Namaste {name}, your visit papers from {clinic} ({visitDate}) are attached. Next check-up: {date}. {note}');
  const lh = await getSetting<{ clinicName?: string; phone?: string | null; doctorName?: string | null }>(db, 'letterhead');
  const pr = (v.followUpPrecision ?? 'day') as FollowUpPrecision;
  const date = v.followUpDate ? (pr === 'day' ? `${fmtDay(v.followUpDate)}${v.followUpTime ? ` at ${v.followUpTime}` : ''}` : followUpWords(v.followUpDate, pr)) : 'as advised';
  return fillTemplate(tpl, { name: p.name, clinic: lh?.clinicName ?? '', visitDate: fmtDay(v.visitDate), date, time: v.followUpTime ?? '', note: v.followUpNote ?? '', phone: lh?.phone || 'the clinic', doctor: lh?.doctorName ?? '', patientNo: p.patientNo });
}

/** Fill {name} etc.; an empty {note} leaves no double spaces. */
export function fillTemplate(tpl: string, vals: Record<string, string>) {
  return tpl
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? vals[k]! : m))
    .replace(/ {2,}/g, ' ')
    .replace(/ +([.,])/g, '$1')
    .trim();
}
