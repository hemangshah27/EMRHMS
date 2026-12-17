import type { FastifyInstance } from 'fastify';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MEDICINE_FORMS, SECTION, guessForm, parseDuration, parseOften, type MedicineContent, type PackInfo, type PackKind } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { masterItem, masterOption, medicineInfo, medicineStandard } from '../db/schema.js';
import { HttpError, actorOf, parse, requireAccess, requireLogin } from '../http.js';
import { logActivity } from '../audit/log.js';
import { enabledModules } from './lists.js';
import { ruleValues } from './rules.js';

/**
 * Medicines (user request 17 Dec 2026): what each medicine is (form, contents) and its standard values,
 * kept per specialty, so a line is one pick; contents (CORE "Medicine contents", MCT) for search by generic
 * name and for the checks. The line itself is read by @avc/shared medicines.ts.
 */

/** Specialty modules in the order a clinic's main specialty is chosen (first one switched on). */
const SPECIALTY_ORDER = ['OPH', 'OPT', 'ENT', 'DER', 'DEN', 'GYN', 'PAE', 'AYU', 'PHY', 'SUR', 'AUD'];

/**
 * The specialty whose standards are used. Planned: the doctor's own specialty (decision 17 Dec 2026); until
 * users carry one, the clinic's main specialty module. RUL-103 Off: one standard for the whole clinic ('').
 */
export async function rxSpecialty(db: DbOrTx): Promise<string> {
  if (!(await ruleValues(db)).on('RUL-103', true)) return '';
  const modules = await enabledModules(db);
  return SPECIALTY_ORDER.find((m) => modules.includes(m)) ?? 'CORE';
}

/** CORE "Medicine contents" (MCT): generic names with group, usual most times a day, steroid, allergy words. */
export async function medicineContents(db: DbOrTx): Promise<MedicineContent[]> {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Medicine contents')))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    const most = d['Most times a day'];
    return {
      code: r.code!,
      name: String(d['Content'] ?? r.code),
      group: String(d['Group'] ?? ''),
      site: String(d['Used in'] ?? ''),
      maxPerDay: most == null || most === '' ? null : Number(most),
      steroid: /^yes$/i.test(String(d['Steroid'] ?? '')),
      allergyWords: String(d['Allergy words'] ?? '')
        .split(/[,;]/)
        .map((x) => x.trim())
        .filter(Boolean),
    };
  });
}

/** Form named in the old medicine master (CORE "Medicine master", MED) -> RX-03 code. */
const MED_FORM: Record<string, string> = { 'Eye Drop': 'RX-03-001', Tablet: 'RX-03-003', Capsule: 'RX-03-006', Injection: 'RX-03-008', Syrup: 'RX-03-004', 'Ear Drop': 'RX-03-014' };

type Standard = { dose: string | null; often: string | null; durNum: string | null; durCode: string | null; eye: string | null; notes: string[]; by: string | null; at: Date; specialty: string };
export type MedicineCard = { code: string; label: string; form: string | null; formGuessed: boolean; contents: string[]; contentsText: string | null; known: boolean; standard: Standard | null; pack: Partial<PackInfo> | null };

/** Everything the line needs about some medicines: form, contents, standard for the specialty (else the clinic's). */
async function cards(db: DbOrTx, opts: { code: string; label: string }[], specialty: string): Promise<MedicineCard[]> {
  if (!opts.length) return [];
  const codes = opts.map((o) => o.code);
  const info = new Map((await db.select().from(medicineInfo).where(inArray(medicineInfo.medCode, codes))).map((r) => [r.medCode, r]));
  const std = await db
    .select()
    .from(medicineStandard)
    .where(and(inArray(medicineStandard.medCode, codes), inArray(medicineStandard.specialty, [...new Set([specialty, ''])])));
  const modules = await enabledModules(db);
  const eyeClinic = modules.includes('OPH') || modules.includes('OPT');
  const needMed = opts.filter((o) => !info.get(o.code)?.form && !guessForm(o.label)).map((o) => o.label);
  const med = needMed.length
    ? new Map(
        (
          await db
            .select({ data: masterItem.data })
            .from(masterItem)
            .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Medicine master'), inArray(sql`${masterItem.data}->>'Name'`, needMed)))
        ).map((r) => {
          const d = r.data as Record<string, unknown>;
          return [String(d['Name']), String(d['Form'] ?? '')] as const;
        }),
      )
    : new Map<string, string>();
  return opts.map((o) => {
    const i = info.get(o.code);
    const fromMed = med.get(o.label);
    const guess = guessForm(o.label) ?? (fromMed === 'Ointment' ? (eyeClinic ? 'RX-03-015' : 'RX-03-002') : fromMed ? (MED_FORM[fromMed] ?? null) : null);
    const s = std.find((x) => x.medCode === o.code && x.specialty === specialty) ?? std.find((x) => x.medCode === o.code && x.specialty === '');
    return {
      code: o.code,
      label: o.label,
      form: i?.form ?? guess,
      formGuessed: !i?.form,
      contents: i?.contents ?? [],
      contentsText: i?.contentsText ?? null,
      known: !!i?.form,
      pack: i && (i.packKind || i.pricePaise != null || i.packSize != null)
        ? { kind: (i.packKind as PackKind | null) ?? undefined, size: i.packSize, pricePaise: i.pricePaise, loose: i.sellLoose ?? undefined, doseAmount: i.doseAmount, packName: i.packName }
        : null,
      standard: s ? { dose: s.dose, often: s.often, durNum: s.durNum, durCode: s.durCode, eye: s.eye, notes: s.notes, by: s.updatedByName, at: s.updatedAt, specialty: s.specialty } : null,
    };
  });
}

const words = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, 6);
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

const Std = z.object({
  dose: z.string().max(8).nullable().optional(),
  often: z.string().max(20).nullable().optional(),
  durNum: z.string().max(4).nullable().optional(),
  durCode: z.string().regex(/^RX-05-\d{3}$/).nullable().optional(),
  eye: z.enum(['RE', 'LE', 'BE']).nullable().optional(),
  notes: z.array(z.string().regex(/^RX-07-[\w]+$/)).max(10).optional(),
});
const SaveMedicine = z.object({
  form: z.string().regex(/^RX-03-\d{3}$/),
  contents: z.array(z.string().regex(/^MCT-\d{3,4}$/)).max(8).default([]),
  contentsText: z.string().trim().max(200).nullable().optional(),
  /** save the standard values too (the first-use box and "Save as standard") */
  standard: Std.nullable().optional(),
});
const SavePack = z.object({
  kind: z.enum(['piece', 'ml', 'gram', 'whole']),
  size: z.number().positive().max(100000).nullable().optional(),
  packName: z.string().trim().max(20).nullable().optional(),
  /** price of one pack, in rupees */
  price: z.number().min(0).max(1000000).nullable().optional(),
  loose: z.boolean().optional(),
  doseAmount: z.number().positive().max(1000).nullable().optional(),
});
const NewMedicine = SaveMedicine.extend({ name: z.string().trim().min(2).max(120) });

function checkStandard(s: z.infer<typeof Std> | null | undefined) {
  if (!s) return;
  const o = parseOften(s.often);
  if (o && 'error' in o) throw new HttpError(400, `How often: ${o.error}`);
  if (s.dose != null && s.dose !== '' && !(Number(s.dose) > 0)) throw new HttpError(400, 'Dose must be a number above 0');
  if (s.durNum != null && s.durNum !== '') {
    const d = parseDuration(s.durNum);
    if (d && 'error' in d) throw new HttpError(400, `For: ${d.error}`);
  }
}

export function medicineRoutes(app: FastifyInstance, ctx: AppContext) {
  const editor = requireAccess(SECTION.diagnosisRx, 'edit');

  /** Contents list and the specialty whose standards apply. */
  app.get('/api/medicines/setup', { preHandler: requireLogin }, async () => ({ specialty: await rxSpecialty(ctx.db), contents: await medicineContents(ctx.db), forms: MEDICINE_FORMS }));

  /** Search by brand name or by content ("moxi" finds every brand with moxifloxacin). */
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/medicines/search', { preHandler: requireLogin }, async (req) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return { medicines: [] };
    const limit = Math.min(Number(req.query.limit) || 15, 40);
    const modules = await enabledModules(ctx.db);
    const byName = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'RX-01'), inArray(masterOption.module, modules), eq(masterOption.status, 'Active'), and(...words(q).map((w) => ilike(masterOption.labelEn, `%${likeEsc(w)}%`)))))
      .orderBy(sql`position(lower(${words(q)[0] ?? q}) in lower(${masterOption.labelEn}))`, asc(masterOption.labelEn))
      .limit(limit);
    const lower = q.toLowerCase();
    const mct = (await medicineContents(ctx.db)).filter((c) => c.name.toLowerCase().includes(lower) && /^MCT-\d+$/.test(c.code)).map((c) => c.code);
    const byContent = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(medicineInfo)
      .innerJoin(masterOption, eq(masterOption.optionCode, medicineInfo.medCode))
      .where(
        and(
          eq(masterOption.status, 'Active'),
          or(mct.length ? sql`${medicineInfo.contents} && ${sql.raw(`ARRAY[${mct.map((c) => `'${c}'`).join(',')}]::text[]`)}` : sql`false`, ilike(medicineInfo.contentsText, `%${likeEsc(q)}%`)),
        ),
      )
      .orderBy(asc(masterOption.labelEn))
      .limit(limit);
    const seen = new Set<string>();
    const all = [...byName, ...byContent].filter((o) => (seen.has(o.code) ? false : (seen.add(o.code), true))).slice(0, limit);
    return { medicines: await cards(ctx.db, all, await rxSpecialty(ctx.db)), byContent: byContent.map((o) => o.code) };
  });

  /** Form, contents and standard of the medicines on screen (lines and the ready bunch). */
  app.get<{ Querystring: { codes?: string } }>('/api/medicines/info', { preHandler: requireLogin }, async (req) => {
    const codes = String(req.query.codes ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter((c) => /^RX-01-[\w]+$/.test(c))
      .slice(0, 100);
    if (!codes.length) return { medicines: [] };
    const opts = await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(inArray(masterOption.optionCode, codes));
    return { medicines: await cards(ctx.db, opts, await rxSpecialty(ctx.db)) };
  });

  /** Save what a medicine is and (optionally) its standard values for the current specialty. */
  app.put<{ Params: { code: string } }>('/api/medicines/:code', { preHandler: editor }, async (req) => {
    const body = parse(SaveMedicine, req.body);
    checkStandard(body.standard);
    const [opt] = await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(and(eq(masterOption.optionCode, req.params.code), eq(masterOption.fieldCode, 'RX-01')));
    if (!opt) throw new HttpError(404, 'Medicine not found');
    await saveMedicine(ctx.db, opt.code, body, req.user!);
    await logActivity(ctx.db, actorOf(req), { action: 'medicine.standard', entity: 'medicine', entityId: opt.code, section: SECTION.diagnosisRx, after: body });
    const specialty = await rxSpecialty(ctx.db);
    return { medicine: (await cards(ctx.db, [opt], specialty))[0] };
  });

  /** What one pack holds and costs (RUL-105): asked once, at the desk or in the first-use box. */
  app.put<{ Params: { code: string } }>('/api/medicines/:code/pack', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    const body = parse(SavePack, req.body);
    const [opt] = await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(and(eq(masterOption.optionCode, req.params.code), eq(masterOption.fieldCode, 'RX-01')));
    if (!opt) throw new HttpError(404, 'Medicine not found');
    const pack = {
      packKind: body.kind,
      packSize: body.size ?? null,
      packName: body.packName || null,
      pricePaise: body.price == null ? null : Math.round(body.price * 100),
      sellLoose: body.loose ?? null,
      doseAmount: body.doseAmount ?? null,
      updatedBy: req.user!.id,
      updatedAt: new Date(),
    };
    const [before] = await ctx.db.select().from(medicineInfo).where(eq(medicineInfo.medCode, opt.code));
    await ctx.db.insert(medicineInfo).values({ medCode: opt.code, ...pack }).onConflictDoUpdate({ target: medicineInfo.medCode, set: pack });
    await logActivity(ctx.db, actorOf(req), { action: 'medicine.pack', entity: 'medicine', entityId: opt.code, section: SECTION.billing, before: before ? { kind: before.packKind, size: before.packSize, pricePaise: before.pricePaise, loose: before.sellLoose } : null, after: body });
    return { medicine: (await cards(ctx.db, [opt], await rxSpecialty(ctx.db)))[0] };
  });

  /** A medicine the clinic uses that is not in the list: its own code RX-01-Lnnnn, with form, contents, standard. */
  app.post('/api/medicines', { preHandler: editor }, async (req) => {
    const body = parse(NewMedicine, req.body);
    checkStandard(body.standard);
    const name = body.name.toUpperCase().replace(/\s+/g, ' ');
    const [same] = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'RX-01'), eq(masterOption.status, 'Active'), sql`lower(${masterOption.labelEn}) = lower(${name})`));
    let opt = same;
    if (!opt) {
      const [{ n } = { n: 0 }] = await ctx.db
        .select({ n: sql<number>`coalesce(max(substring(${masterOption.optionCode} from 'RX-01-L(\\d+)')::int), 0)` })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, 'RX-01'), eq(masterOption.local, true)));
      const code = `RX-01-L${String(Number(n) + 1).padStart(4, '0')}`;
      await ctx.db.insert(masterOption).values({ optionCode: code, fieldCode: 'RX-01', labelEn: name, source: 'Added by the clinic', status: 'Active', module: 'CORE', fieldOwner: 'CORE', local: true, inCurrentPack: false });
      opt = { code, label: name };
    }
    await saveMedicine(ctx.db, opt.code, body, req.user!);
    await logActivity(ctx.db, actorOf(req), { action: 'medicine.add', entity: 'medicine', entityId: opt.code, section: SECTION.diagnosisRx, after: { ...body, name } });
    return { medicine: (await cards(ctx.db, [opt], await rxSpecialty(ctx.db)))[0] };
  });
}

async function saveMedicine(db: DbOrTx, code: string, body: z.infer<typeof SaveMedicine>, me: { id: string; displayName: string }) {
  const info = { form: body.form, contents: body.contents, contentsText: body.contentsText || null, updatedBy: me.id, updatedAt: new Date() };
  await db
    .insert(medicineInfo)
    .values({ medCode: code, ...info })
    .onConflictDoUpdate({ target: medicineInfo.medCode, set: info });
  if (body.standard) {
    const s = body.standard;
    const specialty = await rxSpecialty(db);
    const row = { dose: s.dose || null, often: s.often || null, durNum: s.durNum || null, durCode: s.durCode || null, eye: s.eye ?? null, notes: s.notes ?? [], updatedBy: me.id, updatedByName: me.displayName, updatedAt: new Date() };
    await db
      .insert(medicineStandard)
      .values({ medCode: code, specialty, ...row })
      .onConflictDoUpdate({ target: [medicineStandard.medCode, medicineStandard.specialty], set: row });
  }
}
