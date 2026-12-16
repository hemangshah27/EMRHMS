/**
 * Prints and procedures of a visit (user requests, 16 Dec 2026).
 *  - every print (a section, the case paper, the prescription, a surgery estimate) is logged, so the
 *    screen can mark what was printed, by whom and when;
 *  - surgery estimate lines are kept with their print, so the estimate can be printed again;
 *  - procedures / services done in the visit are marked by the optometrist or doctor and wait for the
 *    bill at reception (bill_id is set when they are billed, cleared if that bill is cancelled);
 *  - clinic settings: corrected print words (Hindi / Gujarati) and which sections the case print ticks.
 */
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION, PRINT_LANGS, type PrintWordOverrides } from '@avc/shared';
import type { AppContext } from '../app.js';
import { chargeRate, masterItem, masterOption, printLog, visit, visitCharge } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { getSetting, putSetting } from './settings.js';
import { enabledModules } from './lists.js';

const LANG = z.enum(PRINT_LANGS.map((l) => l.code) as ['en', 'hi', 'gu']);
const PrintRequest = z.object({ what: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,30}$/), lang: LANG.default('en') });
const EstimateRequest = z.object({
  lang: LANG.default('en'),
  surgery: z.string().trim().max(300).optional().nullable(),
  eye: z.enum(['RE', 'LE', 'BE']).optional().nullable(),
  validDays: z.number().int().min(1).max(365).default(30),
  note: z.string().trim().max(1000).optional().nullable(),
  lines: z
    .array(z.object({ code: z.string().regex(/^BL-01-\d{3}$/).optional().nullable(), label: z.string().trim().min(1).max(200), qty: z.number().int().min(1).max(100), rate: z.number().min(0).max(10_000_000) }))
    .min(1, 'Add at least one line')
    .max(40),
});
const ChargesRequest = z.object({
  items: z.array(z.object({ code: z.string().regex(/^BL-01-\d{3}$/), qty: z.number().int().min(1).max(100).default(1), note: z.string().trim().max(200).optional().nullable() })).max(40),
});
const WordsRequest = z.object({ words: z.record(z.string().max(120), z.object({ hi: z.string().trim().max(500).optional(), gu: z.string().trim().max(500).optional() })) });
const DefaultsRequest = z.object({ sections: z.record(z.string().regex(/^[A-Z][A-Z0-9-]{0,20}$/), z.boolean()) });

/** Who marks procedures done: optometrist, examination, doctor, eye exam and eye tests. */
const CHARGE_EDITORS = [SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx, SECTION.eyeExam, SECTION.eyeTests];

export function printRoutes(app: FastifyInstance, ctx: AppContext) {
  async function myVisit(id: string, orgId: string) {
    const [v] = await ctx.db.select().from(visit).where(and(eq(visit.id, id), eq(visit.organisationId, orgId)));
    if (!v) throw new HttpError(404, 'Visit not found');
    return v;
  }

  /* -------------------------------------------------------------- print marks */
  app.get<{ Params: { id: string } }>('/api/visits/:id/prints', { preHandler: requireLogin }, async (req) => {
    await myVisit(req.params.id, req.user!.organisationId);
    const rows = await ctx.db
      .select({ what: printLog.what, lang: printLog.lang, by: printLog.byName, at: printLog.at })
      .from(printLog)
      .where(eq(printLog.visitId, req.params.id))
      .orderBy(desc(printLog.at));
    // last print of each kind, and how many times
    const last: Record<string, { lang: string; by: string; at: Date; count: number }> = {};
    for (const r of rows) {
      if (last[r.what]) last[r.what]!.count++;
      else last[r.what] = { lang: r.lang, by: r.by, at: r.at, count: 1 };
    }
    return { prints: last };
  });

  app.post<{ Params: { id: string } }>('/api/visits/:id/prints', { preHandler: requireLogin }, async (req) => {
    const body = parse(PrintRequest, req.body);
    const me = req.user!;
    await myVisit(req.params.id, me.organisationId);
    await ctx.db.insert(printLog).values({ organisationId: me.organisationId, visitId: req.params.id, what: body.what, lang: body.lang, byId: me.id, byName: me.displayName });
    return { ok: true };
  });

  /* -------------------------------------------------------------- surgery estimate */
  app.get<{ Params: { id: string } }>('/api/visits/:id/estimate', { preHandler: requireLogin }, async (req) => {
    await myVisit(req.params.id, req.user!.organisationId);
    const [row] = await ctx.db
      .select()
      .from(printLog)
      .where(and(eq(printLog.visitId, req.params.id), eq(printLog.what, 'estimate-saved')))
      .orderBy(desc(printLog.at))
      .limit(1);
    return { estimate: row ? { ...(row.data as object), by: row.byName, at: row.at } : null };
  });

  app.put<{ Params: { id: string } }>('/api/visits/:id/estimate', { preHandler: requireAny([SECTION.diagnosisRx, SECTION.billing, SECTION.examination], 'edit') }, async (req) => {
    const body = parse(EstimateRequest, req.body);
    const me = req.user!;
    await myVisit(req.params.id, me.organisationId);
    const total = body.lines.reduce((n, l) => n + l.qty * l.rate, 0);
    await ctx.db.insert(printLog).values({ organisationId: me.organisationId, visitId: req.params.id, what: 'estimate-saved', lang: body.lang, data: { ...body, total }, byId: me.id, byName: me.displayName });
    await logActivity(ctx.db, actorOf(req), { action: 'visit.estimate', entity: 'visit', entityId: req.params.id, section: SECTION.diagnosisRx, after: { ...body, total } });
    return { estimate: { ...body, total, by: me.displayName, at: new Date() } };
  });

  /* -------------------------------------------------------------- procedures done, for billing */
  async function chargesOf(visitId: string) {
    const rows = await ctx.db.select().from(visitCharge).where(eq(visitCharge.visitId, visitId)).orderBy(asc(visitCharge.addedAt));
    const codes = [...new Set(rows.map((r) => r.serviceCode))];
    const labels = codes.length ? await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(inArray(masterOption.optionCode, codes)) : [];
    const rates = codes.length ? await ctx.db.select().from(chargeRate).where(inArray(chargeRate.code, codes)) : [];
    return rows.map((r) => ({
      id: r.id,
      code: r.serviceCode,
      label: labels.find((l) => l.code === r.serviceCode)?.label ?? r.serviceCode,
      qty: r.qty,
      note: r.note,
      rate: (() => {
        const p = rates.find((x) => x.code === r.serviceCode)?.ratePaise;
        return p != null ? p / 100 : null;
      })(),
      by: r.addedByName,
      at: r.addedAt,
      billed: !!r.billId,
      billId: r.billId,
    }));
  }

  app.get<{ Params: { id: string } }>('/api/visits/:id/charges', { preHandler: requireLogin }, async (req) => {
    await myVisit(req.params.id, req.user!.organisationId);
    return { charges: await chargesOf(req.params.id) };
  });

  /** Replace the visit's unbilled procedures with this list (billed ones stay as they are). */
  app.put<{ Params: { id: string } }>('/api/visits/:id/charges', { preHandler: requireAny(CHARGE_EDITORS, 'edit') }, async (req) => {
    const { items } = parse(ChargesRequest, req.body);
    const me = req.user!;
    const v = await myVisit(req.params.id, me.organisationId);
    const modules = await enabledModules(ctx.db);
    if (items.length) {
      const known = await ctx.db
        .select({ c: masterOption.optionCode })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, 'BL-01'), inArray(masterOption.module, modules), inArray(masterOption.optionCode, items.map((i) => i.code))));
      const bad = items.find((i) => !known.some((k) => k.c === i.code));
      if (bad) throw new HttpError(400, `${bad.code} is not a billing service`);
    }
    const before = await chargesOf(v.id);
    await ctx.db.transaction(async (tx) => {
      await tx.delete(visitCharge).where(and(eq(visitCharge.visitId, v.id), isNull(visitCharge.billId)));
      if (items.length)
        await tx.insert(visitCharge).values(
          items.map((i) => ({ organisationId: me.organisationId, visitId: v.id, patientId: v.patientId, serviceCode: i.code, qty: i.qty, note: i.note ?? null, addedBy: me.id, addedByName: me.displayName })),
        );
    });
    const after = await chargesOf(v.id);
    await logActivity(ctx.db, actorOf(req), { action: 'visit.charges', entity: 'visit', entityId: v.id, section: SECTION.billing, before: before.filter((c) => !c.billed), after: after.filter((c) => !c.billed) });
    return { charges: after };
  });

  /** Visits of today with procedures waiting for a bill (reception's reminder). */
  app.get('/api/charges/pending', { preHandler: requireAccess(SECTION.billing, 'view') }, async (req) => {
    const rows = await ctx.db
      .select({ visitId: visitCharge.visitId, patientId: visitCharge.patientId, n: sql<number>`count(*)::int` })
      .from(visitCharge)
      .where(and(eq(visitCharge.organisationId, req.user!.organisationId), isNull(visitCharge.billId)))
      .groupBy(visitCharge.visitId, visitCharge.patientId);
    return { pending: rows };
  });

  /* -------------------------------------------------------------- clinic settings for prints */
  /** Print words: the clinic's corrections (words) and the masters drafts (CORE "Print words"; headings keyed "H:<heading>"). */
  app.get('/api/settings/print-words', { preHandler: requireLogin }, async () => {
    const rows = await ctx.db
      .select({ data: masterItem.data })
      .from(masterItem)
      .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Print words')));
    const drafts: PrintWordOverrides = {};
    for (const r of rows) {
      const d = r.data as Record<string, unknown>;
      const ref = String(d['Refers to'] ?? '');
      if (!ref) continue;
      const key = d['Kind'] === 'heading' ? `H:${ref}` : ref;
      const hi = d['Hindi'] ? String(d['Hindi']) : undefined;
      const gu = d['Gujarati'] ? String(d['Gujarati']) : undefined;
      drafts[key] = { ...(hi ? { hi } : {}), ...(gu ? { gu } : {}) };
    }
    return { words: (await getSetting<PrintWordOverrides>(ctx.db, 'print-words')) ?? {}, drafts };
  });

  app.put('/api/settings/print-words', { preHandler: requireAny([SECTION.settings, SECTION.diagnosisRx], 'edit') }, async (req) => {
    const { words } = parse(WordsRequest, req.body);
    const before = (await getSetting<PrintWordOverrides>(ctx.db, 'print-words')) ?? {};
    const after: PrintWordOverrides = { ...before };
    for (const [k, v] of Object.entries(words)) {
      const clean = { ...(v.hi ? { hi: v.hi } : {}), ...(v.gu ? { gu: v.gu } : {}) };
      if (Object.keys(clean).length) after[k] = clean;
      else delete after[k];
    }
    await putSetting(ctx.db, 'print-words', after);
    await logActivity(ctx.db, actorOf(req), { action: 'settings.print_words', entity: 'setting', entityId: 'print-words', section: SECTION.settings, after: words });
    return { words: after };
  });

  /** Starting ticks of the case print: the clinic's own choice, over the masters (CORE "Case print sections"). */
  app.get('/api/settings/case-print', { preHandler: requireLogin }, async () => {
    const rows = await ctx.db
      .select({ data: masterItem.data })
      .from(masterItem)
      .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Case print sections')));
    const defaults = Object.fromEntries(
      rows.map((r) => {
        const d = r.data as Record<string, unknown>;
        return [String(d['Section key']), String(d['Ticked at start'] ?? 'Yes').toLowerCase() !== 'no'];
      }),
    );
    return { sections: (await getSetting<Record<string, boolean>>(ctx.db, 'case-print-sections')) ?? {}, defaults };
  });

  app.put('/api/settings/case-print', { preHandler: requireAny([SECTION.settings, SECTION.diagnosisRx], 'edit') }, async (req) => {
    const { sections } = parse(DefaultsRequest, req.body);
    await putSetting(ctx.db, 'case-print-sections', sections);
    await logActivity(ctx.db, actorOf(req), { action: 'settings.case_print', entity: 'setting', entityId: 'case-print-sections', section: SECTION.settings, after: sections });
    return { sections };
  });
}
