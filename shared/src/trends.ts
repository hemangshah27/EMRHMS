/**
 * Trend parameters (TRD-01..20), the patient header strip (HDR-01..11) and visit history
 * (HIS-01..07), M3.
 *
 * Each visit's facts give one point per parameter and eye. A point is flagged (red in the
 * header) by the "Abnormal" rule of its TRD row; a change since the previous point is shown
 * with an arrow. The header is built from the record, never typed (HDR-10).
 */
import { fmtD } from './eyeexam.js';
import { DX_RULE_OUT, SIDES, type EyeSide, type VisitFacts } from './facts.js';

export interface TrendPoint {
  param: string;
  eye: EyeSide | null;
  /** Number for the table and graph; grades use their step on the scale (1, 2, 3 ...). */
  value: number | null;
  /** What the table shows ("6/9", "+1.25", "24 mmHg", "Moderate NPDR"). */
  text: string;
  /** Option code for grade points. */
  code?: string;
}

export interface TrendParam {
  code: string;
  name: string;
  unit: string | null;
  /** Lower values are better (vision in LogMAR). */
  lowerIsBetter?: boolean;
  /** Normal band for the graph. */
  band?: [number | null, number | null];
  /** Grade scales (GR-xx) shown in this row. */
  scales?: string[];
}

export const TREND_PARAMS: TrendParam[] = [
  { code: 'TRD-01', name: 'Best corrected vision (LogMAR)', unit: 'LogMAR', lowerIsBetter: true, band: [null, 0.3] },
  { code: 'TRD-02', name: 'Near vision (LogMAR)', unit: 'LogMAR', lowerIsBetter: true, band: [null, 0.27] },
  { code: 'TRD-03', name: 'Spherical equivalent', unit: 'D', band: [-0.5, 0.5] },
  { code: 'TRD-04', name: 'Axial length', unit: 'mm', band: [22, 26] },
  { code: 'TRD-05', name: 'IOP', unit: 'mmHg', band: [10, 21] },
  { code: 'TRD-06', name: 'CCT', unit: 'µm', band: [500, 600] },
  { code: 'TRD-07', name: 'Vertical CDR', unit: null, band: [null, 0.5] },
  { code: 'TRD-08', name: 'Visual field MD', unit: 'dB', band: [-2, null] },
  { code: 'TRD-09', name: 'OCT RNFL average', unit: 'µm', band: [80, 110] },
  { code: 'TRD-10', name: 'OCT central subfield thickness', unit: 'µm', band: [200, 300] },
  { code: 'TRD-11', name: 'Kmax / steep K', unit: 'D', band: [40, 47.2] },
  { code: 'TRD-12', name: 'DR grade', unit: null, scales: ['GR-01', 'GR-03'] },
  { code: 'TRD-13', name: 'AMD grade', unit: null, scales: ['GR-08'] },
  { code: 'TRD-14', name: 'Cataract grade', unit: null, scales: ['GR-39', 'GR-40'] },
  { code: 'TRD-15', name: 'Uveitis activity', unit: null, scales: ['GR-42', 'GR-43', 'GR-44'] },
  { code: 'TRD-16', name: 'Tear tests (TBUT s)', unit: 's', band: [10, null] },
  { code: 'TRD-17', name: 'HbA1c', unit: '%', band: [null, 7] },
  { code: 'TRD-18', name: 'Squint deviation (PD)', unit: 'PD' },
  { code: 'TRD-19', name: 'Thyroid eye: CAS', unit: null, band: [null, 2] },
];

export const TREND_BY_CODE = new Map(TREND_PARAMS.map((p) => [p.code, p]));

/** Workup result items that feed a trend row, by the words of the item. */
const WORKUP_TREND: [RegExp, string][] = [
  [/^VF MD/i, 'TRD-08'],
  [/^OCT RNFL average/i, 'TRD-09'],
  [/central subfield|^OCT CST/i, 'TRD-10'],
  [/Kmax/i, 'TRD-11'],
  [/^TBUT/i, 'TRD-16'],
  [/^HbA1c/i, 'TRD-17'],
  [/^Deviation (near|distance)/i, 'TRD-18'],
  [/^CAS/i, 'TRD-19'],
  [/^Vertical CDR/i, 'TRD-07'],
  [/^IOP\b/i, 'TRD-05'],
];

const snellen = (lm: number) => `6/${Math.round(6 * 10 ** lm * 2) / 2}`;

/** Points of one visit. `itemName` gives a workup item's words; `gradeLabel` an option's words. */
export function visitPoints(f: VisitFacts, itemName: (code: string) => string, gradeLabel: (code: string) => string): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (const s of SIDES) {
    const e = f.eyes[s];
    const va = e.bcva ?? e.ucva;
    if (va != null) out.push({ param: 'TRD-01', eye: s, value: va, text: `${snellen(va)} (${va.toFixed(2)})` });
    if (e.near != null) out.push({ param: 'TRD-02', eye: s, value: e.near, text: e.nearLabel ?? e.near.toFixed(2) });
    if (e.se != null) out.push({ param: 'TRD-03', eye: s, value: e.se, text: fmtD(e.se) });
    if (e.al != null) out.push({ param: 'TRD-04', eye: s, value: e.al, text: `${e.al.toFixed(2)} mm` });
    if (e.iop != null) out.push({ param: 'TRD-05', eye: s, value: e.iop, text: `${e.iop} mmHg` });
    if (e.cct != null) out.push({ param: 'TRD-06', eye: s, value: e.cct, text: `${e.cct} µm` });
    if (e.cdr != null) out.push({ param: 'TRD-07', eye: s, value: e.cdr, text: String(e.cdr) });
    const k = [e.k1, e.k2].filter((x): x is number => x != null);
    if (k.length) out.push({ param: 'TRD-11', eye: s, value: Math.max(...k), text: `${Math.max(...k).toFixed(2)} D` });
  }
  for (const v of f.workupValues) {
    if (v.num == null) continue;
    const name = itemName(v.item);
    const hit = WORKUP_TREND.find(([re]) => re.test(name));
    if (!hit) continue;
    const eye = v.eye === 'RE' || v.eye === 'LE' ? v.eye : null;
    if (out.some((p) => p.param === hit[1] && p.eye === eye)) continue;
    out.push({ param: hit[1], eye, value: v.num, text: `${v.num}${v.unit ? ` ${v.unit}` : ''}` });
  }
  // grades on diagnosis lines
  for (const d of f.diagnoses) {
    if (d.status === DX_RULE_OUT) continue;
    for (const g of d.grades) {
      const p = TREND_PARAMS.find((x) => x.scales?.includes(g.field));
      const step = Number(/-(\d+)$/.exec(g.code)?.[1] ?? NaN);
      const eyes: (EyeSide | null)[] = d.eye === 'BE' ? ['RE', 'LE'] : [d.eye === 'RE' || d.eye === 'LE' ? d.eye : null];
      for (const eye of eyes) out.push({ param: p?.code ?? g.field, eye, value: Number.isFinite(step) ? step : null, text: gradeLabel(g.code), code: g.code });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ abnormal and change */

export interface Flag {
  param: string;
  eye: EyeSide | null;
  text: string;
  date: string;
  abnormal: boolean;
  /** Change since the previous point of the same parameter and eye ("+6", "-0.75 D"). */
  change: string | null;
  direction: 'up' | 'down' | null;
  /** Worse, better or same, when that can be said. */
  trend: 'worse' | 'better' | 'same' | null;
  why: string | null;
}

/** Is this point abnormal, given the one before it (TRD "Abnormal" column)? */
export function abnormalWhy(p: TrendPoint, prev: { point: TrendPoint; date: string } | null, date: string, ctx: { age: number | null; otherEye: TrendPoint | null; target?: number | null }): string | null {
  const v = p.value;
  if (v == null) return null;
  const years = prev ? Math.max((Date.parse(date) - Date.parse(prev.date)) / (365.25 * 86400000), 1 / 12) : null;
  const d = prev?.point.value != null ? v - prev.point.value : null;
  const child = ctx.age != null && ctx.age < 18;
  switch (p.param) {
    case 'TRD-01':
      if (v > 0.3) return 'worse than 6/12';
      if (d != null && d >= 0.2) return `${Math.round(d * 10)} lines lost`;
      return null;
    case 'TRD-02':
      return v > 0.27 && ctx.age != null && ctx.age >= 18 && ctx.age < 65 ? 'worse than N6' : null;
    case 'TRD-03':
      if (d != null && years && Math.abs(d) / years >= (child ? 0.5 : 0.75)) return `${fmtD(d)} change`;
      return null;
    case 'TRD-04':
      return child && d != null && years && d / years >= 0.3 ? `+${d.toFixed(2)} mm` : null;
    case 'TRD-05':
      if (v > 21) return 'over 21';
      if (ctx.target != null && v > ctx.target) return `above target ${ctx.target}`;
      if (ctx.otherEye?.value != null && Math.abs(v - ctx.otherEye.value) >= 4 && v > ctx.otherEye.value) return 'differs from the other eye by 4 or more';
      return null;
    case 'TRD-06':
      return v < 500 ? 'thin cornea' : v > 600 ? 'thick cornea' : null;
    case 'TRD-07':
      if (v >= 0.6) return '0.6 or more';
      if (ctx.otherEye?.value != null && v - ctx.otherEye.value >= 0.2) return 'larger than the other eye by 0.2';
      if (d != null && d >= 0.1) return 'rise of 0.1';
      return null;
    case 'TRD-08':
      if (v < -6) return 'worse than -6 dB';
      if (d != null && years && d / years <= -1) return 'fall of 1 dB a year';
      return null;
    case 'TRD-09':
      if (v < 80) return 'below the usual band';
      if (d != null && d <= -5) return `fall of ${-d} µm`;
      return null;
    case 'TRD-10':
      if (v > 300) return 'thickened';
      if (d != null && d >= 50) return `rise of ${d} µm`;
      return null;
    case 'TRD-11':
      if (v >= 47.2) return 'steep (47.2 D or more)';
      if (d != null && years && d / years >= 1) return 'rise of 1 D a year';
      return null;
    case 'TRD-12':
      return (p.code?.startsWith('GR-01') && v >= 3) || (p.code?.startsWith('GR-03') && v >= 2) ? 'moderate NPDR or worse / DME' : null;
    case 'TRD-15':
      return p.code?.startsWith('GR-42') && v >= 4 ? 'cells 1+ or more' : null;
    case 'TRD-16':
      return v < 10 ? 'under 10' : null;
    case 'TRD-17':
      return v >= 7 ? '7% or more' : null;
    case 'TRD-19':
      return v >= 3 ? 'CAS 3 or more' : null;
    default:
      return null;
  }
}

/** For a parameter where a higher number is worse (IOP, CDR, grades) or better (MD, RNFL). */
const HIGHER_IS_WORSE = new Set(['TRD-01', 'TRD-02', 'TRD-05', 'TRD-07', 'TRD-10', 'TRD-11', 'TRD-12', 'TRD-13', 'TRD-14', 'TRD-15', 'TRD-17', 'TRD-18', 'TRD-19']);
const HIGHER_IS_BETTER = new Set(['TRD-08', 'TRD-09', 'TRD-16']);

export function trendOf(param: string, d: number): 'worse' | 'better' | 'same' {
  if (Math.abs(d) < 1e-9) return 'same';
  if (HIGHER_IS_WORSE.has(param)) return d > 0 ? 'worse' : 'better';
  if (HIGHER_IS_BETTER.has(param)) return d < 0 ? 'worse' : 'better';
  if (param === 'TRD-03' || param === 'TRD-04') return 'worse';
  return 'same';
}

function changeText(param: string, d: number): string {
  const r = Math.round(d * 100) / 100;
  if (param === 'TRD-03' || param === 'TRD-11') return `${fmtD(r)} D`;
  if (param === 'TRD-01' || param === 'TRD-02') return `${r > 0 ? '-' : '+'}${Math.abs(Math.round(r * 10))} lines`;
  if (param === 'TRD-04') return `${r > 0 ? '+' : ''}${r.toFixed(2)} mm`;
  return `${r > 0 ? '+' : ''}${r}`;
}

export interface VisitPoints {
  visitId: string;
  date: string;
  points: TrendPoint[];
  age: number | null;
}

/**
 * The latest point of every parameter and eye, with its flag and change since the point before
 * (HDR-03..05). Visits must be in date order, oldest first.
 */
export function latestFlags(visits: VisitPoints[], target?: Partial<Record<EyeSide, number>>): Flag[] {
  const last = new Map<string, { point: TrendPoint; date: string; age: number | null; prev: { point: TrendPoint; date: string } | null; other: TrendPoint | null }>();
  for (const v of visits) {
    for (const p of v.points) {
      const k = `${p.param}|${p.eye ?? ''}${p.code && /^GR-/.test(p.code) ? `|${p.code.slice(0, 5)}` : ''}`;
      const before = last.get(k);
      const other = v.points.find((x) => x.param === p.param && x.eye && x.eye !== p.eye) ?? null;
      last.set(k, { point: p, date: v.date, age: v.age, prev: before ? { point: before.point, date: before.date } : null, other });
    }
  }
  const out: Flag[] = [];
  for (const { point, date, age, prev, other } of last.values()) {
    const why = abnormalWhy(point, prev, date, { age, otherEye: other, target: point.eye ? target?.[point.eye] ?? null : null });
    const d = prev?.point.value != null && point.value != null ? point.value - prev.point.value : null;
    out.push({
      param: point.param,
      eye: point.eye,
      text: point.text,
      date,
      abnormal: why != null,
      change: d != null && Math.abs(d) > 1e-9 ? changeText(point.param, d) : null,
      direction: d == null || Math.abs(d) < 1e-9 ? null : d > 0 ? 'up' : 'down',
      trend: d == null ? null : trendOf(point.param, d),
      why,
    });
  }
  return out;
}

/** Grade change over a period (HIS-05): first and latest grade per scale and eye. */
export function gradeChanges(visits: VisitPoints[]): { scale: string; eye: EyeSide | null; first: { text: string; date: string }; latest: { text: string; date: string }; trend: 'worse' | 'better' | 'same' }[] {
  const by = new Map<string, { scale: string; eye: EyeSide | null; first: { text: string; date: string; v: number | null }; latest: { text: string; date: string; v: number | null } }>();
  for (const v of visits) {
    for (const p of v.points) {
      if (!p.code || !/^GR-/.test(p.code)) continue;
      const scale = p.code.slice(0, 5);
      const k = `${scale}|${p.eye ?? ''}`;
      const cur = { text: p.text, date: v.date, v: p.value };
      const had = by.get(k);
      if (!had) by.set(k, { scale, eye: p.eye, first: cur, latest: cur });
      else had.latest = cur;
    }
  }
  return [...by.values()].map((g) => ({
    scale: g.scale,
    eye: g.eye,
    first: { text: g.first.text, date: g.first.date },
    latest: { text: g.latest.text, date: g.latest.date },
    trend: g.first.v != null && g.latest.v != null ? (g.latest.v > g.first.v ? 'worse' : g.latest.v < g.first.v ? 'better' : 'same') : 'same',
  }));
}

/** Myopia progression per year from the first and latest SE in the period (HIS-05). */
export function myopiaPerYear(visits: VisitPoints[], eye: EyeSide): number | null {
  const pts = visits.flatMap((v) => v.points.filter((p) => p.param === 'TRD-03' && p.eye === eye && p.value != null).map((p) => ({ date: v.date, v: p.value! })));
  if (pts.length < 2) return null;
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const years = (Date.parse(b.date) - Date.parse(a.date)) / (365.25 * 86400000);
  if (years < 0.25) return null;
  return Math.round(((b.v - a.v) / years) * 100) / 100;
}
