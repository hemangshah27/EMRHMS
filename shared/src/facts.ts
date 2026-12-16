/**
 * Clinical facts of one visit, read from its coded observations (M3). The smart assist rules,
 * the forced checks, the red flags, the header strip and the trend table all read these facts,
 * so the same numbers are used everywhere: LogMAR for vision, the glasses Rx (final, else
 * subjective, else auto-refraction) for spherical equivalent, the highest IOP of the visit.
 */
import { BIO_CODES, FINAL_RX, K_CODES, RF_METHOD, sphericalEquivalent, type RxEye } from './eyeexam.js';

export type EyeSide = 'RE' | 'LE';
export const SIDES: EyeSide[] = ['RE', 'LE'];

/** One saved value, as the server stores it (observation row). */
export interface ObsLike {
  section: string;
  fieldCode: string;
  entryId: string;
  eye: string | null;
  valueCode: string | null;
  valueNum: string | null;
  valueText: string | null;
  unit: string | null;
}

export interface EyeFacts {
  /** LogMAR values (lower is better). */
  ucva: number | null;
  pinhole: number | null;
  bcva: number | null;
  near: number | null;
  /** Near vision as written ("N8"). */
  nearLabel: string | null;
  rx: RxEye | null;
  /** RF-01 method of the Rx used (final glasses Rx, subjective, auto-refraction ...). */
  rxMethod: string | null;
  se: number | null;
  k1: number | null;
  k2: number | null;
  /** Axis of the steeper meridian (K2). */
  k2Axis: number | null;
  iop: number | null;
  cct: number | null;
  /** Vertical cup-disc ratio (PS-05). */
  cdr: number | null;
  al: number | null;
}

/** Something recorded in words: a complaint, history item, finding, diagnosis or medicine. */
export interface BagItem {
  text: string;
  source: 'complaint' | 'history' | 'family' | 'finding' | 'diagnosis' | 'medicine' | 'procedure' | 'sign' | 'other';
  field: string;
  code: string | null;
  eye: string | null;
}

export interface DxFact {
  entryId: string;
  label: string;
  code: string | null;
  eye: string | null;
  /** DX-02 status code. */
  status: string | null;
  icd: string | null;
  /** Grades saved on the diagnosis line: GR-xx field and GR-xx-nnn option. */
  grades: { field: string; code: string }[];
}

export interface VisitFacts {
  age: number | null;
  sex: string | null;
  allergies: string | null;
  reason: string | null;
  eyes: Record<EyeSide, EyeFacts>;
  bag: BagItem[];
  diagnoses: DxFact[];
  /** ADV-04 follow-up option code. */
  followUp: string | null;
  /** HX-08 lifestyle answers by option code. */
  lifestyle: Record<string, string>;
  /** A final glasses Rx row exists. */
  hasGlassesRx: boolean;
  /** Workup values typed on this visit (E-DW). */
  workupValues: { workup: string; item: string; eye: string | null; num: number | null; text: string | null; unit: string | null }[];
  /** Workup items ticked on this visit (symptoms, signs, tests ordered). */
  workupTicks: { workup: string; item: string; eye: string | null }[];
  /** Workup items the doctor added in words. */
  workupAdded: { workup: string; text: string }[];
  /** Family history (HX-03) with the relatives ticked for it (HX-04 short forms: F, M, Bro, Sis, Sib, S, D ...). */
  family: { code: string | null; text: string; relatives: string[] }[];
}

/** Diagnosis status "Rule out" (DX-02-003): not counted as a diagnosis the patient has. */
export const DX_RULE_OUT = 'DX-02-003';
export const DX_FINAL = 'DX-02-002';

const emptyEye = (): EyeFacts => ({
  ucva: null,
  pinhole: null,
  bcva: null,
  near: null,
  nearLabel: null,
  rx: null,
  rxMethod: null,
  se: null,
  k1: null,
  k2: null,
  k2Axis: null,
  iop: null,
  cct: null,
  cdr: null,
  al: null,
});

const num = (v: string | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Labels that say something is absent are not findings ("No H/O fever", "Nil", "Normal"). */
export function isNegative(text: string): boolean {
  if (/^\s*no\s+(view|glow|fundal|fundus|red reflex|pl\b|perception|light)/i.test(text)) return false;
  return /^\s*(no\b|nil\b|none\b|normal\b|not\b|within normal|healthy|clear\b|quiet\b|absent\b(?! red))/i.test(text);
}

const BAG_SOURCE: Record<string, BagItem['source']> = {
  'VIS-02': 'complaint',
  'VIS-07': 'complaint',
  'VIS-08': 'complaint',
  'HX-01': 'history',
  'HX-02': 'history',
  'HX-03': 'family',
  'HX-05': 'history',
  'HX-06': 'history',
  'HX-07': 'history',
  'DX-01': 'diagnosis',
  'RX-01': 'medicine',
  'SX-01': 'procedure',
  'SX-02': 'procedure',
};

/** Fields whose words are findings of the eye examination. */
const FINDING_FIELD = /^(AS|PS|PU|LN|VA-07|IOP-10)/;

const RX_ORDER: string[] = [FINAL_RX, RF_METHOD.subjective, RF_METHOD.cycloplegic, RF_METHOD.dilatedRetinoscopy, RF_METHOD.retinoscopy, RF_METHOD.autoRef, RF_METHOD.objective];

/**
 * Read one visit's observations into facts. `label` turns an option code into its words
 * (retired options included); `age` is in years at the visit.
 */
export function buildFacts(input: {
  obs: ObsLike[];
  label: (code: string) => string;
  age: number | null;
  sex: string | null;
  allergies?: string | null;
  reason?: string | null;
}): VisitFacts {
  const { obs, label } = input;
  const eyes: Record<EyeSide, EyeFacts> = { RE: emptyEye(), LE: emptyEye() };
  const bag: BagItem[] = [];
  const lifestyle: Record<string, string> = {};
  let followUp: string | null = null;
  const workupValues: VisitFacts['workupValues'] = [];
  const workupTicks: VisitFacts['workupTicks'] = [];
  const workupAdded: VisitFacts['workupAdded'] = [];

  const byEntry = new Map<string, ObsLike[]>();
  for (const o of obs) byEntry.set(o.entryId, [...(byEntry.get(o.entryId) ?? []), o]);
  const side = (e: string | null): EyeSide | null => (e === 'RE' || e === 'LE' ? e : null);

  for (const o of obs) {
    const s = side(o.eye);
    const f = o.fieldCode;
    // vision: the number is the LogMAR (M2 stores it with every value)
    if (s && ['VA-01', 'VA-02', 'VA-03', 'VA-04'].includes(f) && (o.section === 'E-VA' || (o.section === 'E-RF' && f === 'VA-02'))) {
      const lm = num(o.valueNum);
      const e = eyes[s];
      if (f === 'VA-01') e.ucva = lm;
      if (f === 'VA-03') e.pinhole = lm;
      if (f === 'VA-02') e.bcva = e.bcva == null || (lm != null && lm < e.bcva) ? lm : e.bcva;
      if (f === 'VA-04') {
        e.near = lm;
        e.nearLabel = o.valueCode ? label(o.valueCode) : o.valueText;
      }
    }
    if (s && f === 'IOP-02') {
      const v = num(o.valueNum);
      if (v != null && (eyes[s].iop == null || v > eyes[s].iop!)) eyes[s].iop = v;
    }
    if (s && f === 'IOP-08') eyes[s].cct = num(o.valueNum);
    if (s && f === 'PS-05' && o.valueCode) eyes[s].cdr = num(label(o.valueCode).replace(/[^\d.]/g, ''));
    if (s && f === 'AT-15') {
      const v = num(o.valueNum);
      if (o.valueCode === K_CODES.k1 && (o.section === 'E-K' || eyes[s].k1 == null)) eyes[s].k1 = v;
      if (o.valueCode === K_CODES.k2 && (o.section === 'E-K' || eyes[s].k2 == null)) {
        eyes[s].k2 = v;
        eyes[s].k2Axis = num(o.valueText);
      }
      if (o.valueCode === BIO_CODES.al) eyes[s].al = v;
    }
    if (f === 'HX-08' && o.valueCode) lifestyle[o.valueCode] = o.valueText ?? '';
    if (f === 'ADV-04' && o.valueCode) followUp = o.valueCode;
    // workups (E-DW): field = workup code, code = item code
    if (o.section === 'E-DW') {
      if (o.valueCode && /-V\d+$/.test(o.valueCode)) workupValues.push({ workup: f, item: o.valueCode, eye: o.eye, num: num(o.valueNum), text: o.valueText, unit: o.unit });
      else if (o.valueCode) workupTicks.push({ workup: f, item: o.valueCode, eye: o.eye });
      else if (o.valueText) workupAdded.push({ workup: f, text: o.valueText });
      continue;
    }
    // words
    const src = BAG_SOURCE[f] ?? (FINDING_FIELD.test(f) && o.section.startsWith('E-') ? 'finding' : null);
    if (src && (o.valueCode || o.valueText) && !(f === 'AS-13' || f === 'PS-07')) {
      const text = o.valueCode ? label(o.valueCode) : (o.valueText ?? '');
      if (text && !isNegative(text)) bag.push({ text, source: src, field: f, code: o.valueCode, eye: o.eye });
    }
  }

  // refraction: pick the best row per eye
  const rxRows = [...byEntry.values()].filter((rows) => rows.some((r) => r.fieldCode === 'RF-01'));
  const rowMethod = (rows: ObsLike[]) => rows.find((r) => r.fieldCode === 'RF-01')?.valueCode ?? null;
  for (const s of SIDES) {
    let best: { rank: number; rx: RxEye; method: string | null } | null = null;
    for (const rows of rxRows) {
      const m = rowMethod(rows);
      const v = (f: string) => num(rows.find((r) => r.fieldCode === f && r.eye === s)?.valueNum);
      const rx: RxEye = { sph: v('RF-02'), cyl: v('RF-03'), axis: v('RF-04'), add: v('RF-05') };
      if (rx.sph == null && rx.cyl == null && rx.add == null) continue;
      const rank = RX_ORDER.indexOf(m ?? '') === -1 ? 99 : RX_ORDER.indexOf(m ?? '');
      if (!best || rank < best.rank) best = { rank, rx, method: m };
    }
    if (best) {
      eyes[s].rx = best.rx;
      eyes[s].rxMethod = best.method;
      eyes[s].se = sphericalEquivalent(best.rx);
    }
  }
  const hasGlassesRx = rxRows.some((rows) => rowMethod(rows) === FINAL_RX && rows.some((r) => r.fieldCode === 'RF-02' || r.fieldCode === 'RF-03'));

  // diagnoses: one per entry of the DX section
  const diagnoses: DxFact[] = [];
  for (const [entryId, rows] of byEntry) {
    const dx = rows.find((r) => r.fieldCode === 'DX-01');
    if (!dx) continue;
    diagnoses.push({
      entryId,
      label: dx.valueCode ? label(dx.valueCode) : (dx.valueText ?? ''),
      code: dx.valueCode,
      eye: dx.eye,
      status: rows.find((r) => r.fieldCode === 'DX-02')?.valueCode ?? null,
      icd: rows.find((r) => r.fieldCode === 'ICD-10')?.valueText ?? null,
      grades: rows.filter((r) => /^GR-\d+$/.test(r.fieldCode) && r.valueCode).map((r) => ({ field: r.fieldCode, code: r.valueCode! })),
    });
  }

  // family history: one entry per condition, with its relatives (M3)
  const family: VisitFacts['family'] = [];
  for (const rows of byEntry.values()) {
    const rel = rows.filter((r) => r.fieldCode === 'HX-04' && r.valueCode).map((r) => relativeShort(label(r.valueCode!)));
    for (const c of rows.filter((r) => r.fieldCode === 'HX-03')) family.push({ code: c.valueCode, text: c.valueCode ? label(c.valueCode) : (c.valueText ?? ''), relatives: rel });
  }

  return {
    family,
    age: input.age,
    sex: input.sex,
    allergies: input.allergies ?? null,
    reason: input.reason ?? null,
    eyes,
    bag,
    diagnoses,
    followUp,
    lifestyle,
    hasGlassesRx,
    workupValues,
    workupTicks,
    workupAdded,
  };
}

/** "Father (F)" gives "F"; a word without a short form stays as it is. */
export function relativeShort(text: string): string {
  return /\(([^)]+)\)\s*$/.exec(text)?.[1] ?? text;
}

/** First-degree relatives by short form. */
export const FIRST_DEGREE = new Set(['F', 'M', 'Bro', 'Sis', 'Sib', 'S', 'D', 'Parent', 'Sibling', 'Child']);

/** Age in whole years on a date, from a birth date (YYYY-MM-DD). */
export function ageOn(dob: string | null | undefined, date: string): number | null {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = date.split('-').map(Number);
  if (!y || !Y) return null;
  let a = Y - y;
  if ((M ?? 0) < (m ?? 0) || ((M ?? 0) === (m ?? 0) && (D ?? 0) < (d ?? 0))) a--;
  return a;
}

/** The better (lower) LogMAR of the two eyes. */
export function betterEye(f: VisitFacts, key: 'bcva' | 'ucva'): number | null {
  const a = f.eyes.RE[key];
  const b = f.eyes.LE[key];
  if (a == null) return b;
  if (b == null) return a;
  return Math.min(a, b);
}
