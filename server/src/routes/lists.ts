import type { FastifyInstance } from 'fastify';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { CASE_PAPER, EYE_SECTIONS, SECTION, eyeFieldCodes, prefetchFields, sectionFields } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, doctorProfile, masterField, masterItem, masterModule, masterOption, observation, userGrant } from '../db/schema.js';
import { HttpError, requireLogin } from '../http.js';
import { countryCodes, payerFields } from '../core/contact.js';

/**
 * The clinic's doctors: everyone in Z1 Doctors (with or without a login), plus active users who may edit diagnosis
 * and prescription. With a branch, a Z1 doctor shows only where they work (no branch ticked = every branch).
 */
export async function doctorList(db: DbOrTx, branchId?: string | null) {
  const byGrant = await db
    .select({ id: appUser.id, name: appUser.displayName })
    .from(appUser)
    .innerJoin(userGrant, and(eq(userGrant.userId, appUser.id), eq(userGrant.section, SECTION.diagnosisRx), eq(userGrant.canEdit, true)))
    .where(and(eq(appUser.active, true), eq(appUser.loginEnabled, true)));
  const profiles = await db
    .select({ id: appUser.id, name: appUser.displayName, kind: doctorProfile.kind, specialty: doctorProfile.specialty, branchIds: doctorProfile.branchIds, departmentId: doctorProfile.departmentId })
    .from(doctorProfile)
    .innerJoin(appUser, eq(appUser.id, doctorProfile.userId))
    .where(eq(appUser.active, true));
  const prof = new Map(profiles.map((p) => [p.id, p]));
  const out: { id: string; name: string; kind: string | null; specialty: string | null; departmentId: string | null }[] = [];
  for (const p of profiles) if (!branchId || p.branchIds.length === 0 || p.branchIds.includes(branchId)) out.push({ id: p.id, name: p.name, kind: p.kind, specialty: p.specialty, departmentId: p.departmentId });
  for (const u of byGrant) if (!prof.has(u.id)) out.push({ id: u.id, name: u.name, kind: null, specialty: null, departmentId: null });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The only doctor of the clinic, when there is exactly one; used as the default doctor. */
export async function soleDoctorId(db: DbOrTx, branchId?: string | null): Promise<string | null> {
  const d = await doctorList(db, branchId);
  return d.length === 1 ? d[0]!.id : null;
}

/**
 * Option groups (CORE "Option groups", OGR codes): a field whose options mix kinds is shown as
 * separate groups (severity, grade, course, location), each pick-one or pick-several.
 */
export async function optionGroups(db: DbOrTx) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Option groups')))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    return {
      code: r.code!,
      field: String(d['Field code'] ?? ''),
      group: String(d['Group'] ?? ''),
      many: /several|many/i.test(String(d['Pick'] ?? '')),
      options: String(d['Option codes'] ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    };
  });
}

export async function enabledModules(db: DbOrTx): Promise<string[]> {
  const rows = await db.select({ c: masterModule.code }).from(masterModule).where(eq(masterModule.enabled, true));
  return rows.length ? rows.map((r) => r.c) : ['CORE'];
}

/** A code list from a CORE "Core lists" style sheet, e.g. RFT referral types. */
async function coreList(db: DbOrTx, listCode: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists'), sql`${masterItem.data}->>'List code' = ${listCode}`))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => ({ code: r.code!, label: String((r.data as Record<string, unknown>)['Item'] ?? r.code) }));
}

/**
 * A CORE "Form lists" list (SEX, BLG, APM, VCX, BCX): small lists that forms used to have written in the
 * code. "Saved as" is what the record stores (M, A+, 10), so records made before the list moved stay valid.
 */
async function formList(db: DbOrTx, listCode: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Form lists'), sql`${masterItem.data}->>'List code' = ${listCode}`))
    .orderBy(asc(masterItem.rowNo));
  return rows
    .filter((r) => !/retired/i.test(String((r.data as Record<string, unknown>)['Status'] ?? '')))
    .map((r) => {
      const d = r.data as Record<string, unknown>;
      const saved = d['Saved as'];
      return { code: r.code!, label: String(d['Item'] ?? r.code), value: saved == null || saved === '' ? r.code! : String(saved) };
    });
}

/**
 * Tick list topics (CORE "Tick list topics", TLT codes, user 17 Dec 2026): headings over a long tick list
 * (advice, plan / referral, diet) when it is sorted by topic (RUL-106).
 */
export async function tickTopics(db: DbOrTx) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Tick list topics')))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    return {
      code: r.code!,
      field: String(d['Field code'] ?? ''),
      topic: String(d['Topic'] ?? ''),
      options: String(d['Option codes'] ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    };
  });
}

/**
 * Lists every signed-in user needs to fill a form. Options are limited to Active options of
 * the modules switched on here; retired options stay readable through /api/lists/labels.
 */
export function listRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/lists/casepaper', { preHandler: requireLogin }, async () => {
    const modules = await enabledModules(ctx.db);
    const fieldCodes = [...new Set(CASE_PAPER.flatMap(sectionFields).map((f) => f.field))];
    const fields = await ctx.db.select().from(masterField).where(inArray(masterField.fieldCode, fieldCodes));
    const options = await ctx.db
      .select({ code: masterOption.optionCode, field: masterOption.fieldCode, label: masterOption.labelEn, module: masterOption.module })
      .from(masterOption)
      .where(and(inArray(masterOption.fieldCode, prefetchFields()), inArray(masterOption.module, modules), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
    // vitals ranges (CORE "Value ranges"): usual range, normal start value and wheel step per option
    const rangeRows = await ctx.db
      .select({ data: masterItem.data })
      .from(masterItem)
      .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Value ranges')))
      .orderBy(asc(masterItem.rowNo));
    const ranges: Record<string, { from: number; to: number; step: number; unit: string | null; usual: string | null; normal: number | null; name: string }[]> = {};
    for (const r of rangeRows) {
      const d = r.data as Record<string, unknown>;
      const code = String(d['Field code'] ?? '');
      const n = (k: string) => (d[k] == null || d[k] === '' ? null : Number(d[k]));
      if (!code || n('From') == null || n('To') == null || n('Step') == null) continue;
      (ranges[code] ??= []).push({ from: n('From')!, to: n('To')!, step: n('Step')!, unit: (d['Unit'] as string) ?? null, usual: (d['Usual range'] as string) ?? null, normal: n('Normal (start value)'), name: String(d['Value'] ?? code) });
    }
    // specialty defaults (CORE "Specialty defaults"): options shown first for the specialties switched on, in row order
    const spRows = await ctx.db
      .select({ data: masterItem.data })
      .from(masterItem)
      .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Specialty defaults')))
      .orderBy(asc(masterItem.rowNo));
    const firsts: Record<string, { codes: string[]; specialty: string[] }> = {};
    for (const r of spRows) {
      const d = r.data as Record<string, unknown>;
      const mod = String(d['Specialty module'] ?? '');
      const field = String(d['Field code'] ?? '');
      if (!field || !modules.includes(mod)) continue;
      const f = (firsts[field] ??= { codes: [], specialty: [] });
      for (const c of String(d['Shown first (option codes, in order)'] ?? '').split(/[,\s]+/)) if (/^[A-Z]+-\d+-\d+$/.test(c) && !f.codes.includes(c)) f.codes.push(c);
      f.specialty.push(String(d['Specialty'] ?? mod));
    }
    return { layout: CASE_PAPER, fields, options, modules, groups: await optionGroups(ctx.db), topics: await tickTopics(ctx.db), ranges, firsts };
  });

  /**
   * Everything the eye exam screens need: field names, the options of every eye field (Active,
   * switched-on modules), and the clinic's IOL list with A-constants per biometry machine.
   */
  app.get('/api/lists/eye', { preHandler: requireLogin }, async () => {
    const modules = await enabledModules(ctx.db);
    const codes = eyeFieldCodes();
    const fields = await ctx.db.select().from(masterField).where(inArray(masterField.fieldCode, codes));
    const options = await ctx.db
      .select({ code: masterOption.optionCode, field: masterOption.fieldCode, label: masterOption.labelEn, module: masterOption.module })
      .from(masterOption)
      .where(and(inArray(masterOption.fieldCode, codes), inArray(masterOption.module, modules), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
    const sheet = (name: string) =>
      ctx.db
        .select({ code: masterItem.code, data: masterItem.data })
        .from(masterItem)
        .where(and(eq(masterItem.module, 'OPH'), eq(masterItem.sheet, name)))
        .orderBy(asc(masterItem.rowNo));
    const iolModels = (await sheet('IOL models')).map((r) => r.data as Record<string, unknown>);
    const aConstants = (await sheet('A-constants')).map((r) => r.data as Record<string, unknown>);
    return { sections: EYE_SECTIONS, fields, options, modules, iolModels, aConstants, groups: await optionGroups(ctx.db) };
  });

  /** Search the IOL library (IOLCon and Aurolab lenses) by maker, lens or trade name. */
  app.get<{ Querystring: { q?: string; code?: string } }>('/api/lists/iol', { preHandler: requireLogin }, async (req) => {
    const q = (req.query.q ?? '').trim();
    const rows = await ctx.db
      .select({ code: masterItem.code, data: masterItem.data })
      .from(masterItem)
      .where(
        and(
          eq(masterItem.module, 'OPH'),
          eq(masterItem.sheet, 'IOL library'),
          req.query.code
            ? eq(masterItem.code, req.query.code)
            : q
              ? or(
                  sql`${masterItem.data}->>'Manufacturer' ilike ${'%' + q + '%'}`,
                  sql`${masterItem.data}->>'Lens' ilike ${'%' + q + '%'}`,
                  sql`${masterItem.data}->>'Trade name / note' ilike ${'%' + q + '%'}`,
                )
              : undefined,
        ),
      )
      .orderBy(asc(masterItem.rowNo))
      .limit(30);
    return { lenses: rows.map((r) => ({ code: r.code, ...(r.data as Record<string, unknown>) })) };
  });

  app.get<{ Querystring: { field?: string; q?: string; limit?: string } }>('/api/lists/options', { preHandler: requireLogin }, async (req) => {
    const { field, q } = req.query;
    if (!field) throw new HttpError(400, 'Give a field code');
    const modules = await enabledModules(ctx.db);
    const options = await ctx.db
      .select({ code: masterOption.optionCode, field: masterOption.fieldCode, label: masterOption.labelEn, module: masterOption.module })
      .from(masterOption)
      .where(
        and(
          eq(masterOption.fieldCode, field),
          inArray(masterOption.module, modules),
          eq(masterOption.status, 'Active'),
          q ? or(and(...words(q).map((w) => ilike(masterOption.labelEn, `%${likeEsc(w)}%`))), ilike(masterOption.optionCode, `${likeEsc(q)}%`)) : undefined,
        ),
      )
      .orderBy(q ? sql`position(lower(${words(q)[0] ?? q}) in lower(${masterOption.labelEn}))` : asc(masterOption.optionCode), asc(masterOption.labelEn))
      .limit(Math.min(Number(req.query.limit ?? 30), 200));
    return { options };
  });

  /** Labels for codes already saved (including retired options), for showing old records. */
  app.post<{ Body: { codes?: string[] } }>('/api/lists/labels', { preHandler: requireLogin }, async (req) => {
    const codes = (req.body?.codes ?? []).slice(0, 2000);
    if (!codes.length) return { labels: {} };
    const rows = await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn, status: masterOption.status }).from(masterOption).where(inArray(masterOption.optionCode, codes));
    const items = await ctx.db
      .select({ code: masterItem.code, data: masterItem.data })
      .from(masterItem)
      .where(and(inArray(masterItem.code, codes), eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists')));
    const labels: Record<string, string> = {};
    for (const r of rows) labels[r.code] = r.label;
    for (const i of items) if (i.code) labels[i.code] ??= String((i.data as Record<string, unknown>)['Item'] ?? i.code);
    return { labels };
  });

  /**
   * The "bunch" above a repeating list (complaints, diagnoses, medicines): the options this clinic
   * picks most often for the field, most used first, filled up with the field's first options
   * (the clinic's own NetraClinix and case-paper lists first, specialty items before general ones) while the clinic is new.
   */
  app.get<{ Querystring: { field?: string; limit?: string } }>('/api/lists/frequent', { preHandler: requireLogin }, async (req) => {
    const field = String(req.query.field ?? '');
    if (!/^[A-Z]+-\d{2}$/.test(field)) throw new HttpError(400, 'Give a field code');
    const limit = Math.min(Math.max(Number(req.query.limit) || 24, 4), 60);
    const modules = await enabledModules(ctx.db);
    const used = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn, count: sql<number>`count(*)::int` })
      .from(observation)
      .innerJoin(masterOption, eq(masterOption.optionCode, observation.valueCode))
      .where(and(eq(observation.fieldCode, field), sql`${observation.cancelledAt} is null`, eq(masterOption.status, 'Active'), inArray(masterOption.module, modules)))
      .groupBy(masterOption.optionCode, masterOption.labelEn)
      .orderBy(sql`count(*) desc`, asc(masterOption.optionCode))
      .limit(limit);
    const have = new Set(used.map((u) => u.code));
    const fill =
      used.length < limit
        ? (
            await ctx.db
              .select({ code: masterOption.optionCode, label: masterOption.labelEn })
              .from(masterOption)
              .where(and(eq(masterOption.fieldCode, field), eq(masterOption.status, 'Active'), inArray(masterOption.module, modules)))
              // the clinic's own lists first (NetraClinix, then gathered from its case papers),
              // specialty items before general ones (eye drops before syringes in an eye clinic)
              .orderBy(
                sql`case ${masterOption.source} when 'NetraClinix' then 0 when 'AVC gathered data' then 1 else 2 end`,
                sql`case when ${masterOption.module} = 'CORE' then 1 else 0 end`,
                asc(masterOption.optionCode),
              )
              .limit(limit * 2)
          )
            .filter((o) => !have.has(o.code))
            .slice(0, limit - used.length)
            .map((o) => ({ ...o, count: 0 }))
        : [];
    return { options: [...used, ...fill] };
  });

  /** Small lists for registration, queue and billing. */
  app.get('/api/lists/core', { preHandler: requireLogin }, async (req) => {
    const modules = await enabledModules(ctx.db);
    const opt = (field: string) =>
      ctx.db
        .select({ code: masterOption.optionCode, label: masterOption.labelEn })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, field), inArray(masterOption.module, modules), eq(masterOption.status, 'Active')))
        .orderBy(asc(masterOption.optionCode));
    // Doctors: active users who may edit diagnosis and prescription.
    const doctors = await doctorList(ctx.db, req.user!.branchId);
    const payers = await payerFields(ctx.db);
    return {
      referralTypes: await coreList(ctx.db, 'RFT'),
      payerTypes: await coreList(ctx.db, 'PAY'),
      appointmentStatuses: await coreList(ctx.db, 'APS'),
      visitReasons: await opt('VIS-01'),
      visitModes: await opt('VIS-10'),
      visitStatuses: await opt('VIS-11'),
      paymentMethods: await opt('BL-02'),
      discountTypes: await opt('BL-03'),
      billStatuses: await opt('BL-04'),
      sexes: await formList(ctx.db, 'SEX'),
      bloodGroups: await formList(ctx.db, 'BLG'),
      appointmentLengths: await formList(ctx.db, 'APM'),
      visitCancelReasons: await formList(ctx.db, 'VCX'),
      billCancelReasons: await formList(ctx.db, 'BCX'),
      familyRelations: await formList(ctx.db, 'FRL'),
      // new patient (R2): country picker (RUL-087) and payer details (RUL-089) with their pick lists
      countryCodes: await countryCodes(ctx.db),
      payerFields: payers,
      payerLists: Object.fromEntries(await Promise.all([...new Set(payers.map((f) => f.list).filter((l): l is string => !!l))].map(async (l) => [l, await formList(ctx.db, l)] as const))),
      doctors,
      // organisation setup (Z1): CORE "Form lists"
      doctorKinds: await formList(ctx.db, 'DRK'),
      designations: await formList(ctx.db, 'STD'),
      titles: await formList(ctx.db, 'DTL'),
      councils: await formList(ctx.db, 'MCL'),
      sessions: await formList(ctx.db, 'SSN'),
      sittingPatterns: await formList(ctx.db, 'SCP'),
      branchModes: await formList(ctx.db, 'BRM'),
      departmentStarters: await formList(ctx.db, 'CDP'),
    };
  });
}

/** Search words: "immature cat" finds "Cataract Immature" as well as "Immature senile cataract". */
function words(q: string): string[] {
  return q.trim().split(/\s+/).filter(Boolean).slice(0, 6);
}
function likeEsc(s: string): string {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}
