import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION, followUpWords, phoneRule } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, masterItem, masterOption, observation, organisation, patient, visit } from '../db/schema.js';
import { HttpError, actorOf, parse, requireAny, requireLogin } from '../http.js';
import { logActivity } from '../audit/log.js';
import { getSetting } from './settings.js';
import { ruleValues } from './rules.js';
import { countryCodes } from '../core/contact.js';

export const F_KEYS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'] as const;

/** The actions a function key can run (CORE "Function keys", FNK codes), with the clinic's default key. */
export async function keyActions(db: DbOrTx) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Function keys')))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    return { code: r.code!, action: String(d['Action key'] ?? ''), label: String(d['Action'] ?? ''), defaultKey: String(d['Default key'] ?? '') };
  });
}

/** Alt + letter for each top-bar screen (CORE "Alt keys", ALT codes): screen code -> letter. */
export async function altKeys(db: DbOrTx): Promise<Record<string, string>> {
  const rows = await db
    .select({ data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Alt keys')))
    .orderBy(asc(masterItem.rowNo));
  const out: Record<string, string> = {};
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const letter = String(d['Alt + letter'] ?? '').trim().toUpperCase();
    if (/^[A-Z]$/.test(letter)) out[String(d['Screen code'])] = letter;
  }
  return out;
}

export function defaultKeys(actions: Awaited<ReturnType<typeof keyActions>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of actions) if ((F_KEYS as readonly string[]).includes(a.defaultKey)) out[a.defaultKey] = a.action;
  return out;
}

const SaveKeys = z.object({ keys: z.partialRecord(z.enum(F_KEYS), z.string().max(40)) });

/** Follow-up interval option (ADV-04) to a date: "2 weeks" after the visit date. None / SOS give no date. */
export function followUpDate(visitDate: string, label: string): string | null {
  const m = /^(\d+)\s*(day|week|month|year)s?$/i.exec(label.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const d = new Date(`${visitDate}T00:00:00Z`);
  const unit = m[2]!.toLowerCase();
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + n);
  else if (unit === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (unit === 'month') d.setUTCMonth(d.getUTCMonth() + n);
  else d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.toISOString().slice(0, 10);
}

/** A mobile number as WhatsApp wants it: country code and digits only (India +91 when 10 digits). */
export function waNumber(mobile: string | null | undefined, cc = 91): string | null {
  const digits = (mobile ?? '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `${cc}${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `${cc}${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const SaveLayout = z.object({
  layout: z
    .object({ cols: z.array(z.object({ w: z.number().int().min(1).max(12), boxes: z.array(z.string().max(40)).max(30) })).min(1).max(4) })
    .nullable(),
});

export function keyRoutes(app: FastifyInstance, ctx: AppContext) {
  /** The actions, and this user's keys (their own, or the clinic defaults). */
  app.get('/api/keys', { preHandler: requireLogin }, async (req) => {
    const actions = await keyActions(ctx.db);
    const [u] = await ctx.db.select({ keys: appUser.functionKeys }).from(appUser).where(eq(appUser.id, req.user!.id));
    const defaults = defaultKeys(actions);
    return { actions, defaults, keys: u?.keys ?? defaults, own: Boolean(u?.keys), alt: await altKeys(ctx.db) };
  });

  /** Save this user's own keys. An empty object goes back to the clinic defaults. */
  app.put('/api/keys', { preHandler: requireLogin }, async (req) => {
    const body = parse(SaveKeys, req.body);
    const actions = new Set((await keyActions(ctx.db)).map((a) => a.action));
    const keys: Record<string, string> = {};
    for (const [k, a] of Object.entries(body.keys)) {
      if (!a) continue;
      if (!actions.has(a)) throw new HttpError(400, `Unknown action ${a}`);
      keys[k] = a;
    }
    const value = Object.keys(keys).length ? keys : null;
    await ctx.db.update(appUser).set({ functionKeys: value, updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    await logActivity(ctx.db, actorOf(req), { action: 'user.keys', entity: 'user', entityId: req.user!.id, after: value });
    return { keys: value ?? defaultKeys(await keyActions(ctx.db)), own: Boolean(value) };
  });

  /** Arranged boxes: this user's layouts, by screen code. */
  app.get('/api/me/layouts', { preHandler: requireLogin }, async (req) => {
    const [u] = await ctx.db.select({ layouts: appUser.layouts }).from(appUser).where(eq(appUser.id, req.user!.id));
    const rules = await ruleValues(ctx.db);
    return { layouts: u?.layouts ?? {}, allowed: rules.on('RUL-021', true) };
  });

  /**
   * My display and colours (Z8): theme, ribbons, section colours, bright fonts, day and night. Kept with the
   * user (under "Z8" in their layouts) so the choice follows them to every PC. The desk tint stays per computer.
   */
  app.get('/api/me/display', { preHandler: requireLogin }, async (req) => {
    const [u] = await ctx.db.select({ layouts: appUser.layouts }).from(appUser).where(eq(appUser.id, req.user!.id));
    return { display: ((u?.layouts as Record<string, unknown> | null) ?? {})['Z8'] ?? null };
  });

  app.put('/api/me/display', { preHandler: requireLogin }, async (req) => {
    const body = (req.body ?? {}) as { display?: unknown };
    const value = body.display;
    if (value !== null && (typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 2000)) throw new HttpError(400, 'Display choice not readable');
    const [u] = await ctx.db.select({ layouts: appUser.layouts }).from(appUser).where(eq(appUser.id, req.user!.id));
    const all = { ...((u?.layouts as Record<string, unknown>) ?? {}) };
    if (value) all['Z8'] = value;
    else delete all['Z8'];
    await ctx.db.update(appUser).set({ layouts: all, updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    return { display: value ?? null };
  });

  /** Save (or with layout null, reset to the default) the boxes of one screen for this user. */
  app.put<{ Params: { screen: string } }>('/api/me/layouts/:screen', { preHandler: requireLogin }, async (req) => {
    if (!/^[A-Z]\d{1,2}$/.test(req.params.screen)) throw new HttpError(400, 'Unknown screen');
    if (!(await ruleValues(ctx.db)).on('RUL-021', true)) throw new HttpError(403, 'Arranging boxes is switched off (Settings > Rules RUL-021)');
    const body = parse(SaveLayout, req.body);
    const [u] = await ctx.db.select({ layouts: appUser.layouts }).from(appUser).where(eq(appUser.id, req.user!.id));
    const all = { ...((u?.layouts as Record<string, unknown>) ?? {}) };
    if (body.layout) all[req.params.screen] = body.layout;
    else delete all[req.params.screen];
    await ctx.db.update(appUser).set({ layouts: all, updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    return { layouts: all };
  });

  /**
   * The follow-up message for a patient (CORE "Message templates": MSG-01 with a date, MSG-02 without),
   * filled from the visit's follow-up (ADV-04) and the letterhead. Staff send it from their own WhatsApp:
   * nothing is sent by the server.
   */
  app.get<{ Params: { id: string }; Querystring: { visit?: string; kind?: string; step?: string } }>(
    '/api/patients/:id/message',
    { preHandler: requireAny([SECTION.registration, SECTION.queue, SECTION.billing, SECTION.examination, SECTION.diagnosisRx], 'view') },
    async (req) => {
      const org = req.user!.organisationId;
      const [p] = await ctx.db.select().from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, org)));
      if (!p) throw new HttpError(404, 'Patient not found');
      const [v] = req.query.visit
        ? await ctx.db.select().from(visit).where(and(eq(visit.id, req.query.visit), eq(visit.patientId, p.id)))
        : await ctx.db.select().from(visit).where(eq(visit.patientId, p.id)).orderBy(desc(visit.createdAt)).limit(1);
      let followUp: { code: string; label: string } | null = null;
      if (v) {
        const [o] = await ctx.db
          .select({ code: observation.valueCode })
          .from(observation)
          .where(and(eq(observation.visitId, v.id), eq(observation.fieldCode, 'ADV-04'), isNull(observation.cancelledAt)))
          .orderBy(desc(observation.performedAt))
          .limit(1);
        if (o?.code) {
          const [opt] = await ctx.db.select({ label: masterOption.labelEn }).from(masterOption).where(eq(masterOption.optionCode, o.code));
          followUp = { code: o.code, label: opt?.label ?? o.code };
        }
      }
      // the follow-up box (RUL-107) gives an exact date, time and note; else the case paper's ADV-04 interval
      // ?step=n: a later step of an after-surgery schedule (follow-up calendar reminder)
      const step = Number(req.query.step ?? 0);
      const planStep = v && step > 0 ? (v.followUpPlan ?? [])[step - 1] : undefined;
      const due = planStep ? planStep.date : v?.followUpAt ? v.followUpDate : v && followUp ? followUpDate(v.visitDate, followUp.label) : null;
      const time = !planStep && v?.followUpAt && due ? (v.followUpTime ?? '') : '';
      const fuNote = !planStep && v?.followUpAt ? (v.followUpNote ?? '') : '';
      // a rough follow-up (week / month, RUL-116) says "after 15 days (week of 2 Jan 2027)" with MSG-06
      const pr = planStep ? planStep.precision : v?.followUpAt ? v.followUpPrecision : null;
      const rough = due && pr && pr !== 'day' ? (pr as 'week' | 'month') : null;
      const fuLabel = planStep ? planStep.label : v?.followUpCode ? ((await ctx.db.select({ l: masterOption.labelEn }).from(masterOption).where(eq(masterOption.optionCode, v.followUpCode)))[0]?.l ?? null) : null;
      const when = rough && due ? `${fuLabel ? `after ${fuLabel} ` : ''}(${followUpWords(due, rough).replace(/^in (the )?/, '')})` : '';
      const templates = await ctx.db
        .select({ code: masterItem.code, data: masterItem.data })
        .from(masterItem)
        .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Message templates')));
      const tpl = (code: string) => String((templates.find((t) => t.code === code)?.data as Record<string, unknown> | undefined)?.['English'] ?? '');
      const lh = await getSetting<{ clinicName?: string; phone?: string | null; doctorName?: string | null }>(ctx.db, 'letterhead');
      const [o] = await ctx.db.select({ name: organisation.name }).from(organisation).where(eq(organisation.id, org));
      const fill = (s: string) =>
        s
          .replace(/\{name\}/g, p.name)
          .replace(/\{clinic\}/g, lh?.clinicName || o?.name || '')
          .replace(/\{date\}/g, due ? fmtDay(due) : '')
          .replace(/\{phone\}/g, lh?.phone || 'the clinic')
          .replace(/\{doctor\}/g, lh?.doctorName || '')
          .replace(/\{time\}/g, time)
          .replace(/\{note\}/g, fuNote)
          .replace(/\{visitDate\}/g, v ? fmtDay(v.visitDate) : '')
          .replace(/\{when\}/g, when);
      // registration check (RUL-004) or follow-up (MSG-04 with a time)
      const template = req.query.kind === 'register' ? 'MSG-03' : rough && tpl('MSG-06') ? 'MSG-06' : due && time && tpl('MSG-04') ? 'MSG-04' : due ? 'MSG-01' : 'MSG-02';
      let text = fill(tpl(template)).replace(/\{patientNo\}/g, p.patientNo).replace(/ {2,}/g, ' ').replace(/ +([.,])/g, '$1').trim();
      // a note on a template without {note} still reaches the patient
      if (fuNote && template !== 'MSG-03' && !tpl(template).includes('{note}')) text += `\n${fuNote}`;
      const rules = await ruleValues(ctx.db);
      const cc = rules.num('RUL-003', 91);
      // each number with its own country (RUL-087); a landline (WhatsApp No) is skipped for the other number
      const countries = await countryCodes(ctx.db);
      const wa = [
        [p.mobile, p.mobileCc],
        [p.altMobile, p.altMobileCc],
      ]
        .map(([num, ccode]) => {
          if (!num) return null;
          const r = phoneRule(ccode, countries, cc, rules.num('RUL-002', 10));
          if (!r.whatsapp) return null;
          return r.dial === String(cc) ? waNumber(num, cc) : `${r.dial}${num}`.replace(/\D/g, '');
        })
        .find(Boolean);
      return { patient: { id: p.id, name: p.name, mobile: p.mobile }, waNumber: wa ?? null, visitId: v?.id ?? null, followUp, dueDate: due, time: time || null, template, text };
    },
  );
}
