/**
 * Eye examination (M2). Every field and option comes from the OPT and OPH masters; this file
 * says which fields each screen section uses, which tick-box section guards it, and holds the
 * small calculations every eye clinic needs (LogMAR, Schiotz, keratometry, glasses Rx).
 *
 * Values are saved like the case paper: coded observations (visit, section, field, entry, eye,
 * value) with "performed by" per section. A section here is one card on the eye exam screen.
 */
import type { AccessSectionCode } from './access.js';

export interface EyeSectionDef {
  /** Stored as visit_section.section and observation.section. Starts with "E-" so it never clashes with the case paper. */
  key: string;
  title: string;
  access: AccessSectionCode;
  /** Master field codes this section may save. */
  fields: string[];
}

export const EYE_SECTIONS: EyeSectionDef[] = [
  { key: 'E-VA', title: 'Vision', access: 'ACS-03', fields: ['VA-01', 'VA-02', 'VA-03', 'VA-04', 'VA-05', 'VA-07'] },
  { key: 'E-RF', title: 'Refraction and glasses', access: 'ACS-03', fields: ['RF-01', 'RF-02', 'RF-03', 'RF-04', 'RF-05', 'RF-06', 'RF-07', 'RF-08', 'RF-09', 'RF-10', 'VA-02'] },
  { key: 'E-K', title: 'Keratometry', access: 'ACS-14', fields: ['AT-09', 'AT-15'] },
  { key: 'E-IOP', title: 'Intraocular pressure and pachymetry', access: 'ACS-14', fields: ['IOP-01', 'IOP-02', 'IOP-03', 'IOP-04', 'IOP-05', 'IOP-06', 'IOP-07', 'IOP-08', 'IOP-09'] },
  {
    key: 'E-AS',
    title: 'Anterior segment',
    access: 'ACS-06',
    fields: ['AS-01', 'AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08', 'AS-09', 'AS-10', 'AS-11', 'AS-12', 'PU-01', 'PU-03', 'LN-01', 'LN-02', 'AS-13'],
  },
  { key: 'E-PS', title: 'Posterior segment (fundus)', access: 'ACS-06', fields: ['PS-01', 'PS-02', 'PS-03', 'PS-04', 'PS-05', 'PS-06', 'PS-07'] },
  { key: 'E-BIO', title: 'A-scan and IOL power', access: 'ACS-14', fields: ['AT-08', 'AT-12', 'AT-13', 'AT-14', 'AT-15', 'SX-04', 'SX-06'] },
];

export function eyeSection(key: string): EyeSectionDef | undefined {
  return EYE_SECTIONS.find((s) => s.key === key);
}

/** Every field the eye screens need options for (sent with the form). */
export function eyeFieldCodes(): string[] {
  return [...new Set(EYE_SECTIONS.flatMap((s) => s.fields))];
}

/* ------------------------------------------------------------------ vision */

/** Rows of the vision card: one entry per row, with the chart used (VA-05) and RE/LE values. */
export const VISION_ROWS = [
  { field: 'VA-01', label: 'Distance, unaided' },
  { field: 'VA-03', label: 'Pinhole' },
  { field: 'VA-02', label: 'Distance, with glasses / best corrected' },
  { field: 'VA-04', label: 'Near' },
] as const;

export const CHART = {
  snellen: 'VA-05-001',
  logmar: 'VA-05-002',
  decimal: 'VA-05-003',
  eChart: 'VA-05-004',
  snellen6m: 'VA-05-006',
  snellen20ft: 'VA-05-007',
  etdrsLetters: 'VA-05-008',
  teller: 'VA-05-013',
  fixation: 'VA-05-014',
  nearN: 'VA-05-015',
} as const;

/** Charts where the value is typed as a number rather than picked from the Snellen list. */
export const TYPED_CHARTS: Record<string, { label: string; unit: string; min: number; max: number }> = {
  [CHART.logmar]: { label: 'LogMAR', unit: 'logMAR', min: -0.3, max: 3 },
  [CHART.decimal]: { label: 'Decimal', unit: 'decimal', min: 0.001, max: 2 },
  [CHART.etdrsLetters]: { label: 'Letters', unit: 'letters', min: 0, max: 100 },
  [CHART.teller]: { label: 'Cycles/degree', unit: 'cpd', min: 0.1, max: 60 },
};

/** N notation at 40 cm -> LogMAR (OPT "Near vision" sheet). */
const NEAR_N: Record<string, number> = { N5: 0.19, N6: 0.27, N8: 0.4, N9: 0.45, N10: 0.49, N12: 0.57, N14: 0.64, N18: 0.75, N24: 0.88, N36: 1.05, N48: 1.18 };

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * LogMAR for a vision value, from the OPT "Vision equivalence" sheet: Snellen fractions by
 * log10(denominator / numerator), CF 1.85 and HM 2.3 (Schulze-Bonsel 2006), PL / NPL none.
 * Returns null when the value has no LogMAR (light perception, not cooperative, fixation).
 */
export function logmarOf(label: string | null | undefined): number | null {
  if (!label) return null;
  const s = label.trim();
  const frac = /^<?\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(s);
  if (frac) return r2(Math.log10(Number(frac[2]) / Number(frac[1])));
  const n = /^N\s*(\d+)/i.exec(s);
  if (n) return NEAR_N[`N${n[1]}`] ?? null;
  if (/^(cf|counting finger)/i.test(s)) return 1.85;
  if (/^(hm|hand movement)/i.test(s)) return 2.3;
  return null;
}

/** LogMAR for a typed value on a number chart. */
export function logmarFromTyped(chart: string, value: number): number | null {
  if (!Number.isFinite(value)) return null;
  switch (chart) {
    case CHART.logmar:
      return r2(value);
    case CHART.decimal:
      return value > 0 ? r2(-Math.log10(value)) : null;
    case CHART.etdrsLetters:
      return r2(1.7 - 0.02 * value);
    case CHART.teller:
      return value > 0 ? r2(Math.log10(30 / value)) : null;
    default:
      return null;
  }
}

/** Snellen 6 m equivalent for a LogMAR value, for prints ("6/9 approx."). */
export function snellenFromLogmar(lm: number): string {
  const d = 6 * 10 ** lm;
  const nice = d < 10 ? Math.round(d * 2) / 2 : Math.round(d);
  return `6/${nice}`;
}

/* ------------------------------------------------------------------ refraction */

export const RF_METHOD = {
  objective: 'RF-01-001',
  subjective: 'RF-01-002',
  cycloplegic: 'RF-01-003',
  final: 'RF-01-004',
  overRefraction: 'RF-01-005',
  autoRef: 'RF-01-006',
  retinoscopy: 'RF-01-007',
  dilatedRetinoscopy: 'RF-01-010',
  pmt: 'RF-01-009',
} as const;

/** Refraction row values per eye (all optional). Powers in dioptres. */
export interface RxEye {
  sph?: number | null;
  cyl?: number | null;
  axis?: number | null;
  add?: number | null;
  prism?: number | null;
  /** RF-07 option code */
  base?: string | null;
}

/** Ranges from the OPT "Value ranges" sheet. */
export const RX_RANGES = {
  sph: { min: -25, max: 25, step: 0.25 },
  cyl: { min: -10, max: 10, step: 0.25 },
  axis: { min: 1, max: 180, step: 1 },
  add: { min: 0.75, max: 4, step: 0.25 },
  prism: { min: 0.25, max: 20, step: 0.25 },
} as const;

/** Reads what the optometrist typed: "-1.25", "+2", "1.5", "pl" or "plano" (= 0). */
export function parseDioptre(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === 'pl' || s === 'plano' || s === '0') return 0;
  if (!/^[+-]?\d{0,2}(\.\d{0,2})?$/.test(s) || s === '+' || s === '-' || s === '.') return null;
  return Number(s);
}

export function rxProblems(e: RxEye): string[] {
  const out: string[] = [];
  const chk = (name: string, v: number | null | undefined, r: { min: number; max: number; step: number }) => {
    if (v == null) return;
    if (v < r.min || v > r.max) out.push(`${name} must be ${fmtD(r.min)} to ${fmtD(r.max)}`);
    else if (Math.abs(v / r.step - Math.round(v / r.step)) > 1e-6) out.push(`${name} must be in steps of ${r.step}`);
  };
  chk('Sphere', e.sph, RX_RANGES.sph);
  chk('Cylinder', e.cyl, RX_RANGES.cyl);
  if (e.axis != null && (e.axis < 1 || e.axis > 180 || !Number.isInteger(e.axis))) out.push('Axis must be a whole number from 1 to 180');
  chk('Add', e.add, RX_RANGES.add);
  chk('Prism', e.prism, RX_RANGES.prism);
  if (e.cyl && e.axis == null) out.push('Give the axis for the cylinder');
  if (e.prism && !e.base) out.push('Give the base direction for the prism');
  return out;
}

/** Dioptres with sign and two decimals: +1.25, -0.50, 0.00 shown as "Plano" when asked. */
export function fmtD(v: number | null | undefined, opts: { plano?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '';
  const r = Math.round(v * 100) / 100;
  if (opts.plano && Math.abs(r) < 1e-9) return 'Plano';
  return `${r > 0 ? '+' : r < 0 ? '-' : ''}${Math.abs(r).toFixed(2)}`;
}

/** Plus-cylinder form of the same lens (sphere + cyl, -cyl, axis +/- 90). */
export function transpose(e: RxEye): RxEye {
  if (!e.cyl) return { ...e };
  const axis = e.axis == null ? null : ((e.axis + 89) % 180) + 1;
  return { ...e, sph: (e.sph ?? 0) + e.cyl, cyl: -e.cyl, axis };
}

export function sphericalEquivalent(e: RxEye): number | null {
  if (e.sph == null && e.cyl == null) return null;
  return (e.sph ?? 0) + (e.cyl ?? 0) / 2;
}

/** One-line Rx for prints and lists: "-1.25 / -0.50 x 180, Add +2.00". */
export function rxLine(e: RxEye, baseLabel?: (code: string) => string): string {
  const parts: string[] = [];
  if (e.sph != null || e.cyl) parts.push(`${fmtD(e.sph ?? 0, { plano: !e.cyl })}${e.cyl ? ` / ${fmtD(e.cyl)} x ${e.axis ?? '?'}` : ' DS'}`);
  if (e.add) parts.push(`Add ${fmtD(e.add)}`);
  if (e.prism) parts.push(`Prism ${e.prism} ${e.base ? (baseLabel ? baseLabel(e.base) : e.base) : ''}`.trim());
  return parts.join(', ');
}

/* ------------------------------------------------------------------ IOP */

export const TONOMETER_SCHIOTZ: Record<string, { weight: string; field: string }> = {
  'IOP-01-001': { weight: '5.5 g', field: 'IOP-03' },
  'IOP-01-002': { weight: '7.5 g', field: 'IOP-04' },
  'IOP-01-003': { weight: '10 g', field: 'IOP-05' },
  'IOP-01-013': { weight: '15 g', field: 'IOP-09' },
};

/** The mmHg in a Schiotz option label such as "4.5 = 18.9 mmHg" (1955 Friedenwald table). */
export function schiotzMmHg(label: string | null | undefined): number | null {
  const m = /=\s*(\d+(?:\.\d+)?)\s*mmHg/i.exec(label ?? '');
  return m ? Number(m[1]) : null;
}

export const IOP_RANGE = { min: 0, max: 80 };
export const CCT_RANGE = { min: 300, max: 800 };
/** IOP-06 options: corrected IOP and time of measurement. */
export const IOP_TIME = 'IOP-06-002';

/* ------------------------------------------------------------------ keratometry */

export const K_CODES = { k1: 'AT-15-002', k2: 'AT-15-003' } as const;
/** AT-15 options used by the biometry card (number per option). */
export const BIO_CODES = {
  al: 'AT-15-001',
  k1: 'AT-15-002',
  k2: 'AT-15-003',
  acd: 'AT-15-004',
  lt: 'AT-15-005',
  wtw: 'AT-15-006',
  cct: 'AT-15-007',
  target: 'AT-15-008',
  power: 'AT-15-009',
  expected: 'AT-15-010',
} as const;

export const kToMm = (d: number) => Math.round((337.5 / d) * 100) / 100;

/** Band from the OPH "K bands" sheet. */
export function kBand(d: number): string {
  if (d < 38) return 'Very flat';
  if (d <= 40.75) return 'Flat';
  if (d <= 46) return 'Normal';
  if (d <= 47.2) return 'Steep (borderline)';
  if (d <= 48) return 'Steep: keratoconus suspect';
  return 'Very steep: keratoconus likely';
}

/* ------------------------------------------------------------------ segments */

/** Rows of the anterior segment card (RE | structure | LE). */
export const AS_ROWS = [
  { field: 'AS-02', label: 'Lids and lashes' },
  { field: 'AS-03', label: 'Orbit' },
  { field: 'AS-04', label: 'Lacrimal apparatus' },
  { field: 'AS-05', label: 'Sac syringing', one: true },
  { field: 'AS-06', label: 'Conjunctiva' },
  { field: 'AS-10', label: 'Sclera' },
  { field: 'AS-07', label: 'Cornea' },
  { field: 'AS-08', label: 'Cornea: ulcer, keratitis' },
  { field: 'AS-09', label: 'Cornea: size, curvature' },
  { field: 'AS-11', label: 'Anterior chamber' },
  { field: 'AS-12', label: 'Iris' },
  { field: 'PU-01', label: 'Pupil' },
  { field: 'LN-01', label: 'Lens' },
  { field: 'LN-02', label: 'LOCS III grade' },
] as const;

export const PS_ROWS = [
  { field: 'PS-03', label: 'Vitreous' },
  { field: 'PS-04', label: 'Fundus: disc, vessels, macula, periphery' },
  { field: 'PS-05', label: 'Cup-disc ratio', one: true },
  { field: 'PS-06', label: 'Artery-vein ratio', one: true },
] as const;

/**
 * The option "All normal" ticks for each structure. Rows not listed here (ulcer, syringing,
 * LOCS) are left alone. Change the codes here if the clinic prefers other wording.
 */
export const NORMAL_OPTION: Record<string, string> = {
  'AS-02': 'AS-02-001',
  'AS-03': 'AS-03-010',
  'AS-04': 'AS-04-011',
  'AS-06': 'AS-06-001',
  'AS-07': 'AS-07-001',
  'AS-09': 'AS-09-001',
  'AS-10': 'AS-10-001',
  'AS-11': 'AS-11-001',
  'AS-12': 'AS-12-015',
  'PU-01': 'PU-01-001',
  'LN-01': 'LN-01-001',
  'PS-03': 'PS-03-015',
  'PS-04': 'PS-04-001',
};

/** Diagram stamp -> the coded finding it also ticks in the form (same eye). */
export const STAMP_FINDING: Record<string, string> = {
  'AS-13-005': 'AS-06-004',
  'AS-13-006': 'AS-12-016',
  'AS-13-007': 'AS-07-021',
  'AS-13-008': 'AS-07-032',
  'AS-13-010': 'AS-07-028',
  'AS-13-011': 'AS-07-029',
  'AS-13-012': 'AS-07-030',
  'AS-13-013': 'AS-07-031',
  'AS-13-014': 'AS-11-016',
  'AS-13-015': 'AS-12-014',
  'AS-13-016': 'AS-11-008',
  'AS-13-017': 'AS-11-011',
  'AS-13-018': 'AS-07-003',
  'PS-07-001': 'PS-04-015',
  'PS-07-002': 'PS-04-016',
  'PS-07-003': 'PS-04-074',
  'PS-07-004': 'PS-04-075',
  'PS-07-005': 'PS-04-106',
  'PS-07-006': 'PS-04-060',
  'PS-07-007': 'PS-04-046',
  'PS-07-010': 'PS-04-070',
  'PS-07-011': 'PS-04-109',
};

/** Drawing tools in the stamp lists that are not findings. */
export const DRAW_TOOLS: Record<string, 'pen' | 'text' | 'arrow' | 'circle'> = {
  'AS-13-001': 'pen',
  'AS-13-002': 'text',
  'AS-13-003': 'arrow',
  'AS-13-004': 'circle',
  'PS-07-012': 'pen',
  'PS-07-013': 'text',
  'PS-07-014': 'arrow',
};

/**
 * One mark on a diagram, saved as the observation's text (JSON) with the stamp's option code.
 * Coordinates are 0-1000 on a square canvas so the drawing prints at any size.
 */
export interface DiagramMark {
  /** Stamp position, or the start of an arrow. */
  x: number;
  y: number;
  /** End of an arrow, or radius of a circle in x2. */
  x2?: number;
  y2?: number;
  /** Pen stroke points "x,y x,y ...". */
  d?: string;
  /** Words for a text mark. */
  t?: string;
}

export function parseMark(text: string | null | undefined): DiagramMark | null {
  if (!text) return null;
  try {
    const m = JSON.parse(text) as DiagramMark;
    return typeof m.x === 'number' && typeof m.y === 'number' ? m : null;
  } catch {
    return null;
  }
}

/** Diagnosis ICD-10 code: saved in the case paper's diagnosis line under this field code. */
export const ICD_FIELD = 'ICD-10';

/** Option code of the final glasses prescription in RF-01. */
export const FINAL_RX = RF_METHOD.final;

/* ------------------------------------------------------------------ checks before saving */

type SavedValue = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };

/** Fields recorded for one eye at a time: the eye (RE or LE) must be given. */
const PER_EYE = new Set([
  'VA-01', 'VA-02', 'VA-03', 'VA-04', 'VA-07',
  'RF-02', 'RF-03', 'RF-04', 'RF-05', 'RF-06', 'RF-07',
  'IOP-02', 'IOP-03', 'IOP-04', 'IOP-05', 'IOP-08', 'IOP-09',
  'AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08', 'AS-09', 'AS-10', 'AS-11', 'AS-12', 'AS-13',
  'PU-01', 'PU-03', 'LN-01', 'LN-02', 'PS-03', 'PS-04', 'PS-05', 'PS-06', 'PS-07', 'AT-14', 'SX-04', 'SX-06',
]);

const AT15_RANGE: Record<string, [number, number, string]> = {
  'AT-15-001': [15, 40, 'Axial length (mm)'],
  'AT-15-002': [30, 60, 'K1 (D)'],
  'AT-15-003': [30, 60, 'K2 (D)'],
  'AT-15-004': [1.5, 5, 'ACD (mm)'],
  'AT-15-005': [2.5, 6.5, 'Lens thickness (mm)'],
  'AT-15-006': [10, 14, 'White-to-white (mm)'],
  'AT-15-007': [300, 800, 'Central corneal thickness (microns)'],
  'AT-15-008': [-6, 2, 'Target refraction (D)'],
  'AT-15-009': [-10, 40, 'IOL power (D)'],
  'AT-15-010': [-10, 10, 'Expected refraction (D)'],
};

/**
 * Checks an eye section before it is saved (server) and while it is typed (screen): eye given,
 * numbers inside the ranges of the masters' "Value ranges" sheets, diagrams readable.
 */
export function eyeSectionProblems(entries: { values: SavedValue[] }[]): string[] {
  const out: string[] = [];
  const num = (v: SavedValue) => (v.num == null ? null : Number(v.num));
  for (const e of entries) {
    for (const v of e.values) {
      if (PER_EYE.has(v.field) && v.eye !== 'RE' && v.eye !== 'LE') out.push(`${v.field}: say which eye (RE or LE)`);
      const n = num(v);
      switch (v.field) {
        case 'RF-02':
        case 'RF-03':
        case 'RF-05':
        case 'RF-06': {
          const name = ({ 'RF-02': 'sph', 'RF-03': 'cyl', 'RF-05': 'add', 'RF-06': 'prism' } as const)[v.field];
          out.push(...rxProblems({ [name]: n }).filter((p) => !p.startsWith('Give the')).map((p) => `${v.eye ?? ''} ${p}`.trim()));
          break;
        }
        case 'RF-04':
          out.push(...rxProblems({ axis: n }).map((p) => `${v.eye ?? ''} ${p}`.trim()));
          break;
        case 'IOP-02':
          if (n != null && (n < IOP_RANGE.min || n > IOP_RANGE.max)) out.push(`${v.eye} IOP must be ${IOP_RANGE.min} to ${IOP_RANGE.max} mmHg`);
          break;
        case 'IOP-08':
          if (n != null && (n < CCT_RANGE.min || n > CCT_RANGE.max)) out.push(`${v.eye} central corneal thickness must be ${CCT_RANGE.min} to ${CCT_RANGE.max} microns`);
          break;
        case 'AT-15': {
          const r = v.code ? AT15_RANGE[v.code] : undefined;
          if (r && n != null && (n < r[0] || n > r[1])) out.push(`${v.eye ?? ''} ${r[2]} must be ${r[0]} to ${r[1]}`.trim());
          break;
        }
        case 'AS-13':
        case 'PS-07':
          if (!parseMark(v.text)) out.push(`${v.field}: drawing mark could not be read`);
          break;
      }
    }
    // in a refraction row, a cylinder needs its axis (same eye)
    for (const eye of ['RE', 'LE']) {
      const cyl = e.values.find((v) => v.field === 'RF-03' && v.eye === eye && Number(v.num));
      const axis = e.values.find((v) => v.field === 'RF-04' && v.eye === eye);
      if (cyl && !axis) out.push(`${eye} give the axis for the cylinder`);
    }
  }
  return [...new Set(out)];
}
