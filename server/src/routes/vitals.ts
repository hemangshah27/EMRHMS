import type { FastifyInstance } from 'fastify';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION, type BmiBandRow, type ExtraVital, type GrowthMeasure, type GrowthRow, type VitalNorm } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { masterItem, observation, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { getSetting, putSetting } from './settings.js';

/**
 * Vitals by age and sex (user 17 Dec 2026): growth reference (CORE "Growth reference"), usual ranges by age
 * ("Vital norms by age"), BMI bands and the catalogue of vitals the Vitals section can show ("Extra vitals").
 * The clinic's ticks are kept in the settings table under "vitals".
 */
type VitalsSetting = { shown: string[] };

const CLINICAL = [SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests] as const;

async function sheet(db: DbOrTx, name: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, name)))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => ({ code: r.code ?? '', d: r.data as Record<string, unknown> }));
}
const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v: unknown) => (v == null ? '' : String(v));

export async function vitalsLists(db: DbOrTx) {
  const growth: GrowthRow[] = (await sheet(db, 'Growth reference')).map(({ d }) => ({
    measure: str(d['Measure code']) as GrowthMeasure,
    sex: str(d['Sex']) === 'F' ? 'F' : 'M',
    months: num(d['Age (months)']) ?? 0,
    chart: str(d['Chart']),
    p: Object.fromEntries(([3, 5, 10, 25, 50, 75, 90, 97] as const).map((c) => [c, num(d[`P${c}`])]).filter(([, v]) => v != null)),
    cut23: num(d['Adult-equivalent 23']),
    cut27: num(d['Adult-equivalent 27']),
  }));
  const norms: VitalNorm[] = (await sheet(db, 'Vital norms by age')).map(({ d }) => ({
    code: str(d['Vital code']),
    value: str(d['Value']),
    sex: (['M', 'F'].includes(str(d['Sex'])) ? str(d['Sex']) : 'Any') as VitalNorm['sex'],
    from: num(d['Age from (months)']) ?? 0,
    to: num(d['Age to (months, not included)']) ?? 9999,
    low: num(d['Usual low']) ?? 0,
    high: num(d['Usual high']) ?? 0,
    start: num(d['Start value']) ?? 0,
    source: str(d['Source']),
  }));
  const bands: BmiBandRow[] = (await sheet(db, 'BMI bands')).map(({ code, d }) => ({ code, who: str(d['Who']), band: str(d['Band']), from: num(d['BMI from']), below: num(d['BMI below']), colour: str(d['Colour']) }));
  const extras: ExtraVital[] = (await sheet(db, 'Extra vitals')).map(({ code, d }) => ({
    item: code,
    code: str(d['Vital code']),
    name: str(d['Vital']),
    kind: (['Number', 'One', 'Several', 'Auto', 'Time'].includes(str(d['Kind'])) ? str(d['Kind']) : 'Number') as ExtraVital['kind'],
    ages: str(d['Ages']) || 'All',
    onAtStart: /^yes$/i.test(str(d['On at start'])),
    choices: str(d['Choices'])
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean),
    note: str(d['Note']),
  }));
  const saved = await getSetting<VitalsSetting>(db, 'vitals');
  return { growth, norms, bands, extras, shown: saved?.shown ?? null };
}

const SaveVitals = z.object({ shown: z.array(z.string().regex(/^VIS-09-\d{3}$/)).max(200) });

export function vitalsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/lists/vitals', { preHandler: requireLogin }, async () => vitalsLists(ctx.db));

  /** Settings > Vitals: tick which vitals the Vitals section shows. */
  app.put('/api/settings/vitals', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const body = parse(SaveVitals, req.body);
    const known = new Set((await vitalsLists(ctx.db)).extras.map((e) => e.code));
    for (const c of body.shown) if (!known.has(c)) throw new HttpError(400, `${c} is not in the vitals list`);
    const before = await getSetting(ctx.db, 'vitals');
    await putSetting(ctx.db, 'vitals', { shown: body.shown });
    await logActivity(ctx.db, actorOf(req), { action: 'settings.vitals', entity: 'setting', entityId: 'vitals', section: SECTION.settings, before, after: body });
    return { shown: body.shown };
  });

  /** Growth chart (O8): the patient's age, sex and every saved vital, visit by visit. */
  app.get<{ Params: { id: string } }>('/api/patients/:id/vitals', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    const [p] = await ctx.db
      .select({ id: patient.id, name: patient.name, patientNo: patient.patientNo, sex: patient.sex, dob: patient.dob, dobEstimated: patient.dobEstimated })
      .from(patient)
      .where(and(eq(patient.id, req.params.id), eq(patient.organisationId, req.user!.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    const rows = await ctx.db
      .select({ visitId: observation.visitId, visitDate: visit.visitDate, entryId: observation.entryId, position: observation.position, code: observation.valueCode, num: observation.valueNum, text: observation.valueText, unit: observation.unit, at: observation.performedAt })
      .from(observation)
      .innerJoin(visit, eq(visit.id, observation.visitId))
      .where(and(eq(observation.patientId, p.id), eq(observation.fieldCode, 'VIS-09'), isNull(observation.cancelledAt)))
      .orderBy(asc(visit.visitDate), asc(observation.position));
    return { patient: p, values: rows };
  });
}
