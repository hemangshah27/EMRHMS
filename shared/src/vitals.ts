/**
 * Vitals by age and sex (user 17 Dec 2026). The lists come from the CORE masters:
 *  - "Growth reference" (GRW): WHO Child Growth Standards 2006 to 59 months, IAP 2015 charts 5 to 18 years
 *  - "Vital norms by age" (VNA): usual range and wheel start value by age band (and sex for adult height/weight)
 *  - "BMI bands" (BMB): adult Asian Indian cut-offs
 *  - "Extra vitals" (XVT): every vital the Vitals section can show, with its kind and On at start
 * This file only does the arithmetic, so the case paper, the growth chart and the prints agree.
 */

export const VITAL = {
  temperature: 'VIS-09-001',
  spo2: 'VIS-09-002',
  bp: 'VIS-09-003',
  sugar: 'VIS-09-004',
  pulse: 'VIS-09-005',
  weight: 'VIS-09-006',
  height: 'VIS-09-007',
  head: 'VIS-09-008',
  bmi: 'VIS-09-009',
  resp: 'VIS-09-010',
  /** time of the reading, HH:MM (several readings a visit) */
  time: 'VIS-09-025',
  /** where the reading was taken (reception, OPD, ward, pre-op ...) */
  takenAt: 'VIS-09-026',
} as const;

export type GrowthMeasure = 'WT' | 'HT' | 'BMI' | 'HC';
export type Centile = 3 | 5 | 10 | 25 | 50 | 75 | 90 | 97;
export const CENTILES: Centile[] = [3, 5, 10, 25, 50, 75, 90, 97];

export type GrowthRow = {
  measure: GrowthMeasure;
  sex: 'M' | 'F';
  months: number;
  chart: string;
  p: Partial<Record<Centile, number>>;
  cut23?: number | null;
  cut27?: number | null;
};

export type VitalNorm = { code: string; value: string; sex: 'Any' | 'M' | 'F'; from: number; to: number; low: number; high: number; start: number; source: string };

export type ExtraVital = {
  item: string;
  code: string;
  name: string;
  kind: 'Number' | 'One' | 'Several' | 'Auto' | 'Time';
  ages: string;
  onAtStart: boolean;
  choices: string[];
  note: string;
};

export type BmiBandRow = { code: string; who: string; band: string; from: number | null; below: number | null; colour: string };

/** Which measure of the growth chart a vital is. */
export const GROWTH_OF: Record<string, GrowthMeasure> = { [VITAL.weight]: 'WT', [VITAL.height]: 'HT', [VITAL.bmi]: 'BMI', [VITAL.head]: 'HC' };

/** Children are on growth charts to 18 years (216 months). */
export const ADULT_MONTHS = 216;
/** WHO standards up to 59 months; IAP 2015 from 60 months (IAP advice). */
export const IAP_FROM_MONTHS = 60;

/** Whole months between a birth date and a date (YYYY-MM-DD). */
export function ageMonthsOn(dob: string | null | undefined, date: string): number | null {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = date.split('-').map(Number);
  if (!y || !m || !Y || !M) return null;
  let n = (Y - y) * 12 + (M - m);
  if ((D ?? 1) < (d ?? 1)) n--;
  return n < 0 ? null : n;
}

/** "14 months", "4 years 2 months", "35 years". */
export function ageWords(months: number): string {
  if (months < 24) return `${months} month${months === 1 ? '' : 's'}`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return y < 18 && m ? `${y} years ${m} month${m === 1 ? '' : 's'}` : `${y} years`;
}

export function sexKey(sex: string | null | undefined): 'M' | 'F' | null {
  const s = (sex ?? '').trim().toUpperCase();
  return s === 'M' || s.startsWith('MALE') ? 'M' : s === 'F' || s.startsWith('FEMALE') ? 'F' : null;
}

/** The chart that applies at this age, or null (adults, or head circumference after 5 years). */
export function chartFor(measure: GrowthMeasure, months: number): string | null {
  if (months < 0 || months > ADULT_MONTHS) return null;
  if (measure === 'HC') return months <= IAP_FROM_MONTHS ? 'WHO 2006' : null;
  return months < IAP_FROM_MONTHS ? 'WHO 2006' : 'IAP 2015';
}

/** Reference centiles for a measure, sex and age, straight-line between the table's ages. */
export function growthAt(rows: GrowthRow[], measure: GrowthMeasure, sex: 'M' | 'F', months: number): { chart: string; p: Partial<Record<Centile, number>>; cut23: number | null; cut27: number | null } | null {
  const chart = chartFor(measure, months);
  if (!chart) return null;
  const list = rows.filter((r) => r.measure === measure && r.sex === sex && r.chart === chart).sort((a, b) => a.months - b.months);
  if (!list.length) return null;
  let lo = list[0]!;
  let hi = list[list.length - 1]!;
  if (months <= lo.months) hi = lo;
  else if (months >= hi.months) lo = hi;
  else
    for (let i = 1; i < list.length; i++)
      if (list[i]!.months >= months) {
        hi = list[i]!;
        lo = list[i - 1]!;
        break;
      }
  const t = hi.months === lo.months ? 0 : (months - lo.months) / (hi.months - lo.months);
  const mix = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : Math.round((a + (b - a) * t) * 100) / 100);
  const p: Partial<Record<Centile, number>> = {};
  for (const c of CENTILES) {
    const v = mix(lo.p[c], hi.p[c]);
    if (v != null) p[c] = v;
  }
  return { chart, p, cut23: mix(lo.cut23, hi.cut23), cut27: mix(lo.cut27, hi.cut27) };
}

const Z: Record<Centile, number> = { 3: -1.8808, 5: -1.6449, 10: -1.2816, 25: -0.6745, 50: 0, 75: 0.6745, 90: 1.2816, 97: 1.8808 };

function normCdf(z: number): number {
  // Abramowitz and Stegun 7.1.26
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Centile (0 to 100) of a value against reference centiles, by straight lines between the known centiles on the z scale. */
export function centileOf(value: number, p: Partial<Record<Centile, number>>): number | null {
  const pts = CENTILES.filter((c) => p[c] != null).map((c) => ({ z: Z[c], v: p[c]! }));
  if (pts.length < 2) return null;
  let a = pts[0]!;
  let b = pts[1]!;
  if (value > pts[pts.length - 1]!.v) {
    a = pts[pts.length - 2]!;
    b = pts[pts.length - 1]!;
  } else
    for (let i = 1; i < pts.length; i++) {
      if (value <= pts[i]!.v) {
        a = pts[i - 1]!;
        b = pts[i]!;
        break;
      }
    }
  if (b.v === a.v) return Math.round(normCdf(a.z) * 1000) / 10;
  const z = a.z + ((value - a.v) * (b.z - a.z)) / (b.v - a.v);
  return Math.round(normCdf(z) * 1000) / 10;
}

/** "P42", "below P3", "above P97". */
export function centileWords(c: number | null): string {
  if (c == null) return '';
  if (c < 3) return 'below P3';
  if (c > 97) return 'above P97';
  return `P${Math.round(c)}`;
}

/** BMI from kg and cm, one decimal; null when either is missing or out of reason. */
export function bmiOf(weightKg: number | null | undefined, heightCm: number | null | undefined): number | null {
  if (!weightKg || !heightCm || weightKg <= 0 || heightCm < 30) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

export type Expect = { low: number; high: number; start: number; why: string };

/**
 * The usual range and the wheel start value of a vital for this patient. Children's height, weight, BMI and head
 * circumference follow the growth chart (P3 to P97, start at P50); adult weight follows BMI 18.5 to 22.9 at the
 * height entered (start BMI 21.5); everything else follows "Vital norms by age". Null = keep the plain range.
 */
export function vitalExpect(args: {
  code: string;
  /** "Blood pressure: diastolic" picks that row when a vital has two values */
  part?: number;
  months: number | null;
  sex: 'M' | 'F' | null;
  growth: GrowthRow[];
  norms: VitalNorm[];
  heightCm?: number | null;
  step?: number;
}): Expect | null {
  const { code, months, sex, growth, norms } = args;
  const step = args.step ?? 0.5;
  const measure = GROWTH_OF[code];
  if (measure && months != null && sex && months <= ADULT_MONTHS) {
    const g = growthAt(growth, measure, sex, months);
    if (g && g.p[3] != null && g.p[50] != null) {
      const high = g.p[97] ?? (measure === 'BMI' ? g.cut23 : null) ?? g.p[50] * 1.3;
      return { low: g.p[3], high, start: roundTo(g.p[50], step), why: `${g.chart} chart, ${sex === 'M' ? 'boy' : 'girl'} ${ageWords(months)}: P3 ${g.p[3]} to ${g.p[97] != null ? `P97 ${g.p[97]}` : `${high}`}` };
    }
  }
  if (code === VITAL.weight && (months == null || months > ADULT_MONTHS) && args.heightCm && args.heightCm >= 120) {
    const m2 = (args.heightCm / 100) ** 2;
    return { low: Math.round(18.5 * m2 * 10) / 10, high: Math.round(22.9 * m2 * 10) / 10, start: roundTo(21.5 * m2, step), why: `BMI 18.5 to 22.9 at ${args.heightCm} cm` };
  }
  const age = months ?? ADULT_MONTHS + 1; // age not known: use the adult row
  const rows = norms.filter((n) => n.code === code && age >= n.from && age < n.to && (n.sex === 'Any' || n.sex === sex));
  const row = rows[args.part ?? 0];
  if (!row) return null;
  return { low: row.low, high: row.high, start: row.start, why: `${row.value}: usual ${row.low} to ${row.high}${months == null ? ' (adult; age not known)' : ''}` };
}

/** How a value sits: 'ok', 'amber' (outside the usual range), 'red' (outside the possible range). */
export function valueLevel(value: number, e: Expect | null, possible?: { from: number; to: number }): 'ok' | 'amber' | 'red' {
  if (possible && (value < possible.from || value > possible.to)) return 'red';
  if (e && (value < e.low || value > e.high)) return 'amber';
  return 'ok';
}

/** BMI words for this patient: the centile for a child, the band for an adult. */
export function bmiWords(bmi: number, months: number | null, sex: 'M' | 'F' | null, growth: GrowthRow[], bands: BmiBandRow[]): { text: string; level: 'ok' | 'amber' | 'red' } {
  if (months != null && months <= ADULT_MONTHS && sex) {
    const g = growthAt(growth, 'BMI', sex, months);
    if (g) {
      const c = centileOf(bmi, g.p);
      if (g.cut27 != null && bmi >= g.cut27) return { text: `${centileWords(c)}, at or above the adult-equivalent 27 line (obese)`, level: 'red' };
      if (g.cut23 != null && bmi >= g.cut23) return { text: `${centileWords(c)}, at or above the adult-equivalent 23 line (overweight)`, level: 'amber' };
      if (c != null && c < 3) return { text: `${centileWords(c)} (thin)`, level: 'amber' };
      if (c != null && c > 97) return { text: `${centileWords(c)} (overweight risk)`, level: 'amber' };
      return { text: centileWords(c), level: 'ok' };
    }
  }
  const adult = bands.filter((b) => /adult/i.test(b.who) && (b.from != null || b.below != null));
  const b = adult.find((x) => (x.from == null || bmi >= x.from) && (x.below == null || bmi < x.below));
  if (!b) return { text: '', level: 'ok' };
  return { text: b.band, level: b.colour === 'red' ? 'red' : b.colour === 'amber' ? 'amber' : 'ok' };
}

/** Does a vital apply at this age? Unknown age shows everything. */
export function vitalForAge(ages: string, months: number | null): boolean {
  if (months == null) return true;
  const a = ages.toLowerCase();
  if (a.startsWith('under 5')) return months < 60;
  if (a.startsWith('under 18')) return months < ADULT_MONTHS;
  if (a.startsWith('18')) return months >= ADULT_MONTHS;
  return true;
}

/** The vitals switched on: the clinic's own ticks, or On at start when it has not chosen. */
export function vitalsOn(extras: ExtraVital[], chosen: string[] | null | undefined): Set<string> {
  return new Set(chosen ?? extras.filter((e) => e.onAtStart).map((e) => e.code));
}
