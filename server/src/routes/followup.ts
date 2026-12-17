import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import nodemailer from 'nodemailer';
import { APPOINTMENT_STATUS, BILL_STATUS, SECTION, VISIT_STATUS } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, appointment, bill, masterItem, masterOption, observation, patient, printLog, visit, visitSend } from '../db/schema.js';
import { HttpError, actorOf, parse, requireAccess, requireAny } from '../http.js';
import { logActivity } from '../audit/log.js';
import { getSetting, putSetting } from './settings.js';
import { ruleValues } from './rules.js';
import { enabledModules } from './lists.js';
import { followUpDate, waNumber } from './keys.js';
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
    const opts = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'ADV-04'), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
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
    return {
      visit: { id: v.id, visitDate: v.visitDate, status: v.status, doctorId: v.doctorId },
      patient: { id: p!.id, name: p!.name, email: p!.email, mobile: p!.mobile },
      followUp: v.followUpAt
        ? { code: v.followUpCode, date: v.followUpDate, time: v.followUpTime, note: v.followUpNote, by: by?.name ?? null, at: v.followUpAt, appointment: appt ? { id: appt.id, startAt: appt.startAt, status: appt.status } : null }
        : null,
      /** Before the box is saved: the case paper's ADV-04 interval as a starting value. */
      suggested: advice ? { code: advice, date: NO_DATE.has(advice) ? null : followUpDate(v.visitDate, opts.find((o) => o.code === advice)?.label ?? '') } : null,
      options: opts.map((o) => ({ code: o.code, label: o.label, date: NO_DATE.has(o.code) ? null : followUpDate(v.visitDate, o.label) })),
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
      },
    };
  });

  /** Save the follow-up (and book or move its appointment). */
  app.put<{ Params: { id: string } }>('/api/visits/:id/follow-up', { preHandler: requireAny(WORK, 'edit') }, async (req) => {
    const body = parse(SaveFollowUp, req.body);
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-107', true)) throw new HttpError(403, 'The follow-up box is switched off (Settings > Rules RUL-107)');
    const v = await loadVisit(ctx.db, req.params.id, req.user!.organisationId);
    const noDate = !!body.code && NO_DATE.has(body.code);
    let date = noDate ? null : (body.date ?? null);
    if (!date && body.code && !noDate) {
      const [o] = await ctx.db.select({ label: masterOption.labelEn }).from(masterOption).where(eq(masterOption.optionCode, body.code));
      date = followUpDate(v.visitDate, o?.label ?? '');
    }
    if (!date && !body.code) throw new HttpError(400, 'Pick a follow-up (a date, or None / SOS)');
    if (date && date < v.visitDate) throw new HttpError(400, 'The follow-up date is before the visit date');
    if (rules.on('RUL-109', false) && body.code === 'ADV-04-001' && !body.note) throw new HttpError(400, 'Write why no follow-up is needed (government rule, RUL-109)');
    const time = date && rules.on('RUL-110', true) ? (body.time ?? null) : null;
    return ctx.db.transaction(async (tx) => {
      let apptId = v.followUpAppointmentId;
      if (body.book && rules.on('RUL-111', true)) {
        if (!date) throw new HttpError(400, 'Give a date to book the follow-up');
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
        .set({ followUpCode: body.code ?? null, followUpDate: date, followUpTime: time, followUpNote: body.note || null, followUpBy: req.user!.id, followUpAt: new Date(), followUpAppointmentId: apptId })
        .where(eq(visit.id, v.id))
        .returning();
      if (body.email !== undefined) await tx.update(patient).set({ email: body.email || null }).where(eq(patient.id, v.patientId));
      await logActivity(tx, actorOf(req), {
        action: 'visit.follow-up',
        entity: 'visit',
        entityId: v.id,
        before: { code: v.followUpCode, date: v.followUpDate, time: v.followUpTime, note: v.followUpNote },
        after: { code: after!.followUpCode, date: after!.followUpDate, time: after!.followUpTime, note: after!.followUpNote, appointmentId: apptId },
      });
      return { followUp: { code: after!.followUpCode, date: after!.followUpDate, time: after!.followUpTime, note: after!.followUpNote, appointmentId: apptId } };
    });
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
   * Follow-up calendar (RUL-115): every follow-up date fixed in the box that falls in a month, years ahead too,
   * with the contact and what happened: came (a visit on or after 7 days before the date), booked, missed, due.
   */
  app.get<{ Querystring: { month?: string } }>('/api/follow-ups', { preHandler: requireAny(WORK, 'view') }, async (req) => {
    if (!(await ruleValues(ctx.db)).on('RUL-115', true)) throw new HttpError(403, 'The follow-up calendar is switched off (Settings > Rules RUL-115)');
    const month = /^\d{4}-\d{2}$/.test(req.query.month ?? '') ? req.query.month! : todayLocal().slice(0, 7);
    const from = `${month}-01`;
    const to = `${month}-31`;
    const rows = await ctx.db
      .select({ v: visit, p: patient })
      .from(visit)
      .innerJoin(patient, eq(patient.id, visit.patientId))
      .where(and(eq(visit.organisationId, req.user!.organisationId), isNotNull(visit.followUpDate), gte(visit.followUpDate, from), lte(visit.followUpDate, to), ne(visit.status, VISIT_STATUS.cancelled)))
      .orderBy(asc(visit.followUpDate), asc(visit.followUpTime));
    const pids = [...new Set(rows.map((r) => r.p.id))];
    const later = pids.length
      ? await ctx.db.select({ patientId: visit.patientId, visitDate: visit.visitDate, createdAt: visit.createdAt }).from(visit).where(and(inArray(visit.patientId, pids), ne(visit.status, VISIT_STATUS.cancelled)))
      : [];
    const apptIds = rows.map((r) => r.v.followUpAppointmentId).filter((x): x is string => !!x);
    const appts = apptIds.length ? await ctx.db.select({ id: appointment.id, status: appointment.status, startAt: appointment.startAt }).from(appointment).where(inArray(appointment.id, apptIds)) : [];
    const today = todayLocal();
    const cc = (await ruleValues(ctx.db)).num('RUL-003', 91);
    const minus7 = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
    return {
      month,
      items: rows.map(({ v, p }) => {
        const came = later.some((x) => x.patientId === p.id && x.visitDate > v.visitDate && x.visitDate >= minus7(v.followUpDate!));
        const a = appts.find((x) => x.id === v.followUpAppointmentId);
        const state = came ? 'came' : a?.status === APPOINTMENT_STATUS.booked ? 'booked' : v.followUpDate! < today ? 'missed' : 'due';
        return {
          visitId: v.id,
          visitDate: v.visitDate,
          date: v.followUpDate,
          time: v.followUpTime,
          note: v.followUpNote,
          state,
          patient: { id: p.id, name: p.name, patientNo: p.patientNo, mobile: p.mobile, email: p.email, wa: p.mobileCc ? null : waNumber(p.mobile, cc) },
        };
      }),
    };
  });
}

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function emailText(db: DbOrTx, v: typeof visit.$inferSelect, p: typeof patient.$inferSelect) {
  const [t] = await db.select({ data: masterItem.data }).from(masterItem).where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Message templates'), eq(masterItem.code, 'MSG-05')));
  const tpl = String((t?.data as Record<string, unknown> | undefined)?.['English'] ?? 'Namaste {name}, your visit papers from {clinic} ({visitDate}) are attached. Next check-up: {date}. {note}');
  const lh = await getSetting<{ clinicName?: string; phone?: string | null; doctorName?: string | null }>(db, 'letterhead');
  const date = v.followUpDate ? `${fmtDay(v.followUpDate)}${v.followUpTime ? ` at ${v.followUpTime}` : ''}` : 'as advised';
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
