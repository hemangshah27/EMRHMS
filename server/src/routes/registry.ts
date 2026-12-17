/**
 * M3 additions asked by the clinic: history quick picks (with the clinic's own pins), occupation
 * at registration (CORE list OCC plus the clinic's own OCC-Lxx) and the occupation report used to
 * plan campaigns (teachers, industry workers ...).
 */
import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION, ageOn } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, masterItem, masterOption, observation, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { getSetting, putSetting } from './settings.js';
import { enabledModules } from './lists.js';

type Pins = Record<string, string[]>;
type LocalItem = { code: string; label: string };

/**
 * Quick picks (CORE "Quick picks") with the clinic's pinned options as a last group. A group shows only when its
 * Module (column added 17 Dec 2026; blank = CORE) is switched on, so a clinic without the eye module gets no
 * "Eye history" group.
 */
export async function quickPicks(db: DbOrTx) {
  const modules = new Set(await enabledModules(db));
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Quick picks')))
    .orderBy(asc(masterItem.rowNo));
  const shown = rows.filter((r) => modules.has(String((r.data as Record<string, unknown>)['Module'] || 'CORE')));
  const groups = shown.map((r) => {
    const d = r.data as Record<string, unknown>;
    return {
      code: r.code!,
      field: String(d['Field code'] ?? ''),
      group: String(d['Group'] ?? ''),
      pinned: false,
      options: String(d['Option codes'] ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    };
  });
  const pins = (await getSetting<Pins>(db, 'quick-pins')) ?? {};
  for (const [field, codes] of Object.entries(pins)) if (codes.length) groups.push({ code: `pins:${field}`, field, group: 'Added by this clinic', pinned: true, options: codes });
  return groups;
}

async function coreItems(db: DbOrTx, list: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists'), sql`${masterItem.data}->>'List code' = ${list}`))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => ({ code: r.code!, label: String((r.data as Record<string, unknown>)['Item'] ?? r.code), local: false }));
}

/** Occupations (CORE OCC + the clinic's own OCC-Lxx). */
export async function occupations(db: DbOrTx) {
  const local = (await getSetting<LocalItem[]>(db, 'occupations-local')) ?? [];
  return [...(await coreItems(db, 'OCC')), ...local.map((l) => ({ ...l, local: true }))];
}

/** Occupation and vehicle words by code, for reports and screens. */
async function occupationWords(db: DbOrTx) {
  return new Map([...(await occupations(db)), ...(await coreItems(db, 'OCV'))].map((o) => [o.code, o.label]));
}

const OCC_CODE = /^(OCC-(\d{2}|L\d{2})|OCV-\d{2})$/;
const OccupationSet = z.object({ codes: z.array(z.string().regex(OCC_CODE)).max(12) });
/** Who can set the occupation: reception, optometrist, examination (physio, counsellor), doctor. */
const OCC_EDITORS = [SECTION.registration, SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx];

const PinRequest = z.object({ field: z.string().regex(/^[A-Z]+-\d{2}$/), code: z.string().regex(/^[A-Z]+-\d{2}-\d{3}$/), pin: z.boolean() });
/** Order of a field's ready tick list ("bunch"): most used first (auto) or a fixed order set by dragging. */
type BunchOrder = Record<string, { mode: 'used' | 'fixed' | 'az' | 'topic'; codes: string[]; by?: string; at?: string }>;
const BunchOrderRequest = z.object({
  field: z.string().regex(/^[A-Z]+-\d{2}$/),
  /** most used first, fixed (dragged), A-Z, by topic (RUL-106) */
  mode: z.enum(['used', 'fixed', 'az', 'topic']),
  codes: z.array(z.string().regex(/^[A-Z]+-\d{2}-\d{3}$/)).max(120),
});
/** Anyone who writes the case paper can arrange its tick lists, for the whole clinic. */
const ORDER_EDITORS = [SECTION.registration, SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx];

const OccupationRequest = z.object({ label: z.string().trim().min(2).max(80) });

export function registryRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/lists/quick', { preHandler: requireLogin }, async () => ({ groups: await quickPicks(ctx.db) }));

  /** Pin an option to the tick list of its field (or take it off), for the whole clinic. */
  app.post('/api/lists/quick-pin', { preHandler: requireAccess(SECTION.examination, 'edit') }, async (req) => {
    const body = parse(PinRequest, req.body);
    if (!body.code.startsWith(`${body.field}-`)) throw new HttpError(400, 'The option is not of this field');
    const [o] = await ctx.db.select({ code: masterOption.optionCode }).from(masterOption).where(eq(masterOption.optionCode, body.code));
    if (!o) throw new HttpError(400, 'No such option');
    const before = (await getSetting<Pins>(ctx.db, 'quick-pins')) ?? {};
    const list = (before[body.field] ?? []).filter((c) => c !== body.code);
    const after = { ...before, [body.field]: body.pin ? [...list, body.code] : list };
    await putSetting(ctx.db, 'quick-pins', after);
    await logActivity(ctx.db, actorOf(req), { action: body.pin ? 'lists.pin' : 'lists.unpin', entity: 'setting', entityId: 'quick-pins', section: SECTION.examination, before: before[body.field] ?? [], after: after[body.field] });
    return { groups: await quickPicks(ctx.db) };
  });

  app.get('/api/lists/bunch-order', { preHandler: requireLogin }, async () => ({ orders: (await getSetting<BunchOrder>(ctx.db, 'bunch-order')) ?? {} }));

  app.put('/api/lists/bunch-order', { preHandler: requireAny(ORDER_EDITORS, 'edit') }, async (req) => {
    const body = parse(BunchOrderRequest, req.body);
    const codes = [...new Set(body.codes)];
    const bad = codes.find((c) => !c.startsWith(`${body.field}-`));
    if (bad) throw new HttpError(400, `${bad} is not an option of ${body.field}`);
    const before = (await getSetting<BunchOrder>(ctx.db, 'bunch-order')) ?? {};
    const after: BunchOrder = { ...before, [body.field]: { mode: body.mode, codes, by: req.user!.displayName, at: new Date().toISOString() } };
    await putSetting(ctx.db, 'bunch-order', after);
    await logActivity(ctx.db, actorOf(req), { action: 'lists.bunch_order', entity: 'setting', entityId: 'bunch-order', section: SECTION.examination, before: before[body.field] ?? null, after: after[body.field] });
    return { orders: after };
  });

  app.get('/api/lists/occupations', { preHandler: requireLogin }, async () => ({ occupations: await occupations(ctx.db), vehicles: await coreItems(ctx.db, 'OCV') }));

  /** Occupation of a patient: one shared value, set at reception or by whoever sees the patient later. */
  app.get<{ Params: { id: string } }>('/api/patients/:id/occupation', { preHandler: requireLogin }, async (req) => {
    const [p] = await ctx.db
      .select({ occupation: patient.occupation, at: patient.occupationAt, by: appUser.displayName })
      .from(patient)
      .leftJoin(appUser, eq(appUser.id, patient.occupationBy))
      .where(and(eq(patient.id, req.params.id), eq(patient.organisationId, req.user!.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    return { codes: p.occupation ? p.occupation.split(',') : [], by: p.by, at: p.at };
  });

  app.put<{ Params: { id: string } }>('/api/patients/:id/occupation', { preHandler: requireAny(OCC_EDITORS, 'edit') }, async (req) => {
    const { codes } = parse(OccupationSet, req.body);
    const me = req.user!;
    const known = await occupationWords(ctx.db);
    const bad = codes.find((c) => !known.has(c));
    if (bad) throw new HttpError(400, `${bad} is not in the occupation list`);
    const [before] = await ctx.db.select({ occupation: patient.occupation }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
    if (!before) throw new HttpError(404, 'Patient not found');
    const value = codes.length ? [...new Set(codes)].join(',') : null;
    await ctx.db.update(patient).set({ occupation: value, occupationBy: me.id, occupationAt: new Date(), updatedAt: new Date() }).where(eq(patient.id, req.params.id));
    await logActivity(ctx.db, actorOf(req), { action: 'patient.occupation', entity: 'patient', entityId: req.params.id, section: SECTION.registration, before: before.occupation, after: value });
    return { codes: value ? value.split(',') : [], by: me.displayName, at: new Date() };
  });

  /** Add the clinic's own occupation (OCC-L01, OCC-L02 ...). An existing one with the same words is returned instead. */
  app.post('/api/lists/occupations', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const { label } = parse(OccupationRequest, req.body);
    const all = await occupations(ctx.db);
    const same = all.find((o) => o.label.toLowerCase() === label.toLowerCase());
    if (same) return { occupation: same, occupations: all };
    const local = (await getSetting<LocalItem[]>(ctx.db, 'occupations-local')) ?? [];
    const n = local.reduce((m, l) => Math.max(m, Number(/L(\d+)$/.exec(l.code)?.[1] ?? 0)), 0) + 1;
    const item = { code: `OCC-L${String(n).padStart(2, '0')}`, label };
    await putSetting(ctx.db, 'occupations-local', [...local, item]);
    await logActivity(ctx.db, actorOf(req), { action: 'lists.occupation_added', entity: 'setting', entityId: item.code, section: SECTION.registration, after: item });
    return { occupation: { ...item, local: true }, occupations: await occupations(ctx.db) };
  });

  /**
   * Patients by occupation (for campaigns): patients seen in the period (or registered, when no visit
   * filter applies), counted by occupation; optional diagnosis words narrow it to patients with that
   * diagnosis in the period.
   */
  app.get<{ Querystring: { from?: string; to?: string; dx?: string; occupation?: string } }>('/api/reports/occupation', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const orgId = req.user!.organisationId;
    const from = req.query.from || '0000-01-01';
    const to = req.query.to || '9999-12-31';
    const visits = await ctx.db
      .select({ id: visit.id, patientId: visit.patientId, date: visit.visitDate })
      .from(visit)
      .where(and(eq(visit.organisationId, orgId), gte(visit.visitDate, from), lte(visit.visitDate, to)));
    const lastVisit = new Map<string, string>();
    for (const v of visits) if ((lastVisit.get(v.patientId) ?? '') < v.date) lastVisit.set(v.patientId, v.date);
    // diagnoses in the period
    const dxRows = visits.length
      ? await ctx.db
          .select({ patientId: observation.patientId, code: observation.valueCode, text: observation.valueText })
          .from(observation)
          .where(and(inArray(observation.visitId, visits.map((v) => v.id)), eq(observation.fieldCode, 'DX-01'), isNull(observation.cancelledAt)))
      : [];
    const codes = [...new Set(dxRows.map((r) => r.code).filter((c): c is string => !!c))];
    const labels = new Map(
      codes.length ? (await ctx.db.select({ c: masterOption.optionCode, l: masterOption.labelEn }).from(masterOption).where(inArray(masterOption.optionCode, codes))).map((r) => [r.c, r.l]) : [],
    );
    const dxOf = new Map<string, Set<string>>();
    for (const r of dxRows) {
      const words = r.code ? (labels.get(r.code) ?? r.code) : (r.text ?? '');
      if (!words) continue;
      dxOf.set(r.patientId, (dxOf.get(r.patientId) ?? new Set()).add(words));
    }
    const dxWords = (req.query.dx ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const ids = [...lastVisit.keys()].filter((id) => !dxWords.length || [...(dxOf.get(id) ?? [])].some((d) => dxWords.every((w) => d.toLowerCase().includes(w))));
    const people = ids.length
      ? await ctx.db
          .select({ id: patient.id, patientNo: patient.patientNo, name: patient.name, sex: patient.sex, dob: patient.dob, mobile: patient.mobile, city: patient.city, occupation: patient.occupation })
          .from(patient)
          .where(and(inArray(patient.id, ids), isNull(patient.cancelledAt)))
      : [];
    const occ = await occupationWords(ctx.db);
    const today = new Date().toISOString().slice(0, 10);
    const codesOf = (p: { occupation: string | null }) => (p.occupation ? p.occupation.split(',') : []);
    const rows = people
      .filter((p) => !req.query.occupation || (req.query.occupation === 'none' ? !p.occupation : codesOf(p).includes(req.query.occupation)))
      .map((p) => ({
        id: p.id,
        patientNo: p.patientNo,
        name: p.name,
        sex: p.sex,
        age: p.dob ? ageOn(p.dob, today) : null,
        mobile: p.mobile,
        city: p.city,
        occupation: codesOf(p),
        occupationLabel: codesOf(p).length ? codesOf(p).map((c) => occ.get(c) ?? c).join(', ') : 'Not recorded',
        lastVisit: lastVisit.get(p.id)!,
        diagnoses: [...(dxOf.get(p.id) ?? [])],
      }))
      .sort((a, b) => a.occupationLabel.localeCompare(b.occupationLabel) || a.name.localeCompare(b.name));
    // a patient with two occupations (teacher and driver) counts in both rows
    const counts = new Map<string, { code: string | null; label: string; count: number }>();
    for (const r of rows) {
      for (const k of r.occupation.length ? r.occupation : [null]) {
        const c = counts.get(k ?? 'none') ?? { code: k, label: k ? (occ.get(k) ?? k) : 'Not recorded', count: 0 };
        c.count++;
        counts.set(k ?? 'none', c);
      }
    }
    return { from: req.query.from ?? null, to: req.query.to ?? null, counts: [...counts.values()].sort((a, b) => b.count - a.count), patients: rows };
  });
}
