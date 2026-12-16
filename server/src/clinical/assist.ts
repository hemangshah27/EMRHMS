/**
 * M3 eye clinical assist on the server: builds a visit's facts from its observations, runs the
 * shared rules, attaches the doctor's answers, and works out which workups are open. The same
 * result decides whether a visit may be closed (forced checks) and whether the glasses Rx may be
 * printed (ADD at 40 or over).
 */
import { and, asc, desc, eq, ilike, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  ageOn,
  buildFacts,
  evaluateAssist,
  workupsForDiagnosis,
  type ObsLike,
  type Suggestion,
  type VisitFacts,
  VISIT_STATUS,
} from '@avc/shared';
import { HttpError } from '../http.js';
import type { DbOrTx } from '../db/index.js';
import { assistDecision, masterOption, observation, patient, visit } from '../db/schema.js';
import { enabledModules } from '../routes/lists.js';
import { openFlagCodes } from '../routes/flags.js';
import { labelsOf, ruleTexts } from './masters.js';

type VisitRow = typeof visit.$inferSelect;
type PatientRow = typeof patient.$inferSelect;

export async function factsOf(db: DbOrTx, v: VisitRow, p: PatientRow, obs: ObsLike[], labels: Map<string, string>): Promise<VisitFacts> {
  return buildFacts({
    obs,
    label: (c) => labels.get(c) ?? c,
    age: ageOn(p.dob, v.visitDate),
    sex: p.sex,
    allergies: p.allergies,
    reason: v.reason ? (labels.get(v.reason) ?? null) : null,
  });
}

async function visitObs(db: DbOrTx, visitIds: string[]) {
  if (!visitIds.length) return [];
  return db
    .select()
    .from(observation)
    .where(and(inArray(observation.visitId, visitIds), isNull(observation.cancelledAt)))
    .orderBy(asc(observation.position), asc(observation.performedAt));
}

export interface DecisionRow {
  key: string;
  decision: 'confirmed' | 'dismissed';
  note: string | null;
  by: string;
  at: string;
}

export interface VisitAssist {
  suggestions: (Suggestion & { decision: DecisionRow | null })[];
  /** Workups open on this visit: from its diagnoses, from saved workup values, or suggested by a rule. */
  workups: { code: string; why: 'diagnosis' | 'saved' | 'suggested'; dx?: string }[];
  blockers: { close: string[]; glasses: string[] };
  facts: VisitFacts;
}

/** Run the assist for one visit. */
export async function assistForVisit(db: DbOrTx, visitId: string, orgId: string): Promise<VisitAssist> {
  const [v] = await db.select().from(visit).where(and(eq(visit.id, visitId), eq(visit.organisationId, orgId)));
  if (!v) throw new HttpError(404, 'Visit not found');
  const [p] = await db.select().from(patient).where(eq(patient.id, v.patientId));
  const modules = await enabledModules(db);

  // this visit and the patient's earlier visits (same day: created earlier)
  const earlier = await db
    .select()
    .from(visit)
    .where(and(eq(visit.patientId, v.patientId), ne(visit.id, v.id), ne(visit.status, VISIT_STATUS.cancelled), or(lt(visit.visitDate, v.visitDate), and(eq(visit.visitDate, v.visitDate), lt(visit.createdAt, v.createdAt)))))
    .orderBy(desc(visit.visitDate), desc(visit.createdAt));
  const obs = await visitObs(db, [v.id, ...earlier.map((e) => e.id)]);
  const labels = await labelsOf(db, [...obs.map((o) => o.valueCode ?? ''), v.reason ?? '']);
  const mine = obs.filter((o) => o.visitId === v.id);
  const facts = await factsOf(db, v, p!, mine, labels);

  // previous visit with an eye examination
  let prev: { facts: VisitFacts; date: string } | null = null;
  for (const e of earlier) {
    const eo = obs.filter((o) => o.visitId === e.id);
    if (eo.some((o) => o.section.startsWith('E-'))) {
      prev = { facts: await factsOf(db, e, p!, eo, labels), date: e.visitDate };
      break;
    }
  }
  const earlierIds = new Set(earlier.map((e) => e.id));
  const earlierRaisedIop = obs.some(
    (o) => earlierIds.has(o.visitId) && ((o.fieldCode === 'IOP-02' && Number(o.valueNum) > 21) || (o.fieldCode === 'DX-01' && /glaucoma/i.test(labels.get(o.valueCode ?? '') ?? o.valueText ?? ''))),
  );

  const { texts, redFlags } = await ruleTexts(db, modules);
  const list = evaluateAssist(facts, { texts, redFlags, prev, date: v.visitDate, firstVisit: earlier.length === 0, earlierRaisedIop, openFlags: await openFlagCodes(db, v.patientId) });

  // diagnosis words -> the DX-01 option to add
  const want = [...new Set(list.flatMap((s) => s.actions.filter((a) => a.kind === 'add-diagnosis').map((a) => (a as { label: string }).label)))];
  const options = new Map<string, string>();
  for (const w of want) {
    const [hit] = await db
      .select({ code: masterOption.optionCode })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'DX-01'), eq(masterOption.status, 'Active'), inArray(masterOption.module, modules), ilike(masterOption.labelEn, `%${w}%`)))
      .orderBy(sql`length(${masterOption.labelEn})`, asc(masterOption.optionCode))
      .limit(1);
    if (hit) options.set(w, hit.code);
  }
  for (const s of list) for (const a of s.actions) if (a.kind === 'add-diagnosis') a.option = options.get(a.label) ?? null;

  // the doctor's answers: newest per key
  const rows = await db.select().from(assistDecision).where(eq(assistDecision.visitId, v.id)).orderBy(desc(assistDecision.decidedAt));
  const decisions = new Map<string, DecisionRow>();
  for (const r of rows) if (!decisions.has(r.ruleKey)) decisions.set(r.ruleKey, { key: r.ruleKey, decision: r.decision as DecisionRow['decision'], note: r.note, by: r.decidedByName, at: r.decidedAt.toISOString() });

  const suggestions = list.map((s) => ({ ...s, decision: decisions.get(s.key) ?? null }));
  const open = (step: 'close' | 'glasses') => suggestions.filter((s) => s.blocks.includes(step) && !s.decision).map((s) => `${s.code}${s.eye ? ` ${s.eye}` : ''}: ${s.clue}`);

  // workups
  const workups: VisitAssist['workups'] = [];
  const addW = (code: string, why: VisitAssist['workups'][number]['why'], dx?: string) => {
    if (!workups.some((w) => w.code === code)) workups.push({ code, why, ...(dx ? { dx } : {}) });
  };
  for (const d of facts.diagnoses) if (d.status !== 'DX-02-003') for (const w of workupsForDiagnosis(d.label, facts.age)) addW(w, 'diagnosis', d.label);
  for (const o of mine) if (o.section === 'E-DW') addW(o.fieldCode, 'saved');
  for (const s of suggestions) for (const a of s.actions) if (a.kind === 'open-workup' && s.decision?.decision === 'confirmed') addW(a.workup, 'suggested');

  return { suggestions, workups, blockers: { close: open('close'), glasses: open('glasses') }, facts };
}
