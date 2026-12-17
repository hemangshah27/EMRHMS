/**
 * IOL power formulas built into the software (OPH "IOL formulas" and "A-scan calculator" sheets).
 * Public formulas only: SRK/T, Holladay 1, Hoffer Q, Haigis (needs a0/a1/a2) and SRK II.
 * Barrett, Kane, EVO, Hill-RBF, Cooke K6, Pearl-DGS and Olsen belong to their authors: the
 * doctor uses their websites and types the result in.
 *
 * Every formula here matches the A-scan calculator sheet cell for cell; the tests check the
 * results against that sheet recalculated in LibreOffice.
 */

export type IolFormula = 'SRKT' | 'HOLLADAY1' | 'HOFFERQ' | 'HAIGIS' | 'SRK2';

/** Formula -> option code in AT-13 (IOL formula). */
export const IOL_FORMULAS: { id: IolFormula; name: string; option: string }[] = [
  { id: 'SRKT', name: 'SRK/T', option: 'AT-13-002' },
  { id: 'HOLLADAY1', name: 'Holladay 1', option: 'AT-13-003' },
  { id: 'HOFFERQ', name: 'Hoffer Q', option: 'AT-13-004' },
  { id: 'HAIGIS', name: 'Haigis', option: 'AT-13-005' },
  { id: 'SRK2', name: 'SRK II', option: 'AT-13-001' },
];

export interface BiometryInput {
  /** Axial length, mm. */
  al: number;
  /** Keratometry, dioptres. */
  k1: number;
  k2: number;
  /** Anterior chamber depth, mm (Haigis only). */
  acd?: number | null;
  /** SRK/T A-constant. Holladay SF and Hoffer pACD are derived from it when not given. */
  aConst: number;
  /** Target refraction, D. */
  target: number;
  haigis?: { a0: number; a1: number; a2: number } | null;
  /** Hoffer Q personalised ACD; blank = from the A-constant. */
  pacd?: number | null;
  /** Holladay surgeon factor; blank = from the A-constant. */
  sf?: number | null;
}

const NA = 1.336;
const V = 12;
const rad = (deg: number) => (deg * Math.PI) / 180;

interface Prepared {
  K: number;
  r: number;
}
const prep = (i: BiometryInput): Prepared => {
  const K = (i.k1 + i.k2) / 2;
  return { K, r: 337.5 / K };
};

/** Thin-lens vergence formula shared by SRK/T and Holladay 1 (corneal index nc). */
function vergencePower(r: number, L: number, elp: number, target: number, nc1: number) {
  const a = NA * r - nc1 * L;
  const b = NA * r - nc1 * elp;
  return (1000 * NA * (a - 0.001 * target * (V * a + L * r))) / ((L - elp) * (b - 0.001 * target * (V * b + elp * r)));
}
function vergenceRefraction(r: number, L: number, elp: number, iol: number, nc1: number) {
  const a = NA * r - nc1 * L;
  const b = NA * r - nc1 * elp;
  return (1000 * (iol * (L - elp) * b - 1000 * NA * a)) / (iol * (L - elp) * (V * b + elp * r) - 1000 * NA * (V * a + L * r));
}

function srkt(i: BiometryInput) {
  const { K, r } = prep(i);
  const L = i.al;
  const lc = L <= 24.2 ? L : -3.446 + 1.716 * L - 0.0237 * L * L;
  const cw = -5.41 + 0.58412 * lc + 0.098 * K;
  const h = r - Math.sqrt(Math.max(r * r - (cw * cw) / 4, 0));
  const elp = h + 0.62467 * i.aConst - 68.747 - 3.336;
  const lopt = L + 0.65696 - 0.02029 * L;
  return {
    power: (t: number) => vergencePower(r, lopt, elp, t, 0.333),
    refraction: (p: number) => vergenceRefraction(r, lopt, elp, p, 0.333),
  };
}

function holladay1(i: BiometryInput) {
  const { r } = prep(i);
  const sf = i.sf ?? 0.5663 * i.aConst - 65.6;
  const rag = Math.max(r, 7);
  const ag = Math.min((12.5 * i.al) / 23.45, 13.5);
  const elp = 0.56 + rag - Math.sqrt(rag * rag - (ag * ag) / 4) + sf;
  const L = i.al + 0.2;
  const nc1 = 4 / 3 - 1;
  return {
    power: (t: number) => vergencePower(r, L, elp, t, nc1),
    refraction: (p: number) => vergenceRefraction(r, L, elp, p, nc1),
  };
}

function hofferQ(i: BiometryInput) {
  const { K } = prep(i);
  const pacd = i.pacd ?? (0.5663 * i.aConst - 65.6 + 3.595) / 0.9704;
  const la = Math.min(Math.max(i.al, 18.5), 31);
  const short = la <= 23;
  const m = short ? 1 : -1;
  const g = short ? 28 : 23.5;
  const elp = pacd + 0.3 * (la - 23.5) + Math.tan(rad(K)) ** 2 + m * 0.1 * (23.5 - la) ** 2 * Math.tan(rad(0.1 * (g - la) ** 2)) - 0.99166;
  const L = i.al;
  return {
    power: (t: number) => 1336 / (L - elp - 0.05) - 1.336 / (1.336 / (K + t / (1 - 0.012 * t)) - (elp + 0.05) / 1000),
    refraction: (p: number) => {
      const kv = 1.336 / (1.336 / (1336 / (L - elp - 0.05) - p) + (elp + 0.05) / 1000) - K;
      return kv / (1 + 0.012 * kv);
    },
  };
}

function haigis(i: BiometryInput) {
  if (!i.haigis || i.acd == null) return null;
  const { r } = prep(i);
  const d = (i.haigis.a0 + i.haigis.a1 * i.acd + i.haigis.a2 * i.al) / 1000;
  const dc = 0.3315 / (r / 1000);
  const L = i.al / 1000;
  return {
    power: (t: number) => 1.336 / (L - d) - 1.336 / (1.336 / (dc + t / (1 - t * 0.012)) - d),
    refraction: (p: number) => {
      const kv = 1.336 / (1.336 / (1.336 / (L - d) - p) + d) - dc;
      return kv / (1 + 0.012 * kv);
    },
  };
}

function srk2(i: BiometryInput) {
  const { K } = prep(i);
  const L = i.al;
  const a1 = i.aConst + (L < 20 ? 3 : L < 21 ? 2 : L < 22 ? 1 : L < 24.5 ? 0 : -0.5);
  const pe = a1 - 2.5 * L - 0.9 * K;
  const cr = pe > 14 ? 1.25 : 1;
  return { power: (t: number) => pe - t * cr, refraction: (p: number) => (pe - p) / cr };
}

const IMPL: Record<IolFormula, (i: BiometryInput) => { power: (t: number) => number; refraction: (p: number) => number } | null> = {
  SRKT: srkt,
  HOLLADAY1: holladay1,
  HOFFERQ: hofferQ,
  HAIGIS: haigis,
  SRK2: srk2,
};

export interface FormulaResult {
  formula: IolFormula;
  name: string;
  /** Exact IOL power for the target refraction, D. */
  exact: number | null;
  /** Nearest 0.5 D lens. */
  nearest: number | null;
  /** Expected refraction for each lens power in the table. */
  table: { power: number; refraction: number }[];
  /** Why there is no result (e.g. Haigis without a0). */
  note?: string;
}

export const round = (v: number, step: number) => Math.round(v / step) * step;

/** Checks that the numbers are inside the ranges in the OPH "Value ranges" sheet. */
export function biometryProblems(i: Partial<BiometryInput>): string[] {
  const out: string[] = [];
  if (i.al == null || !(i.al >= 15 && i.al <= 40)) out.push('Axial length must be 15 to 40 mm');
  for (const [n, k] of [['K1', i.k1], ['K2', i.k2]] as const) if (k == null || !(k >= 30 && k <= 60)) out.push(`${n} must be 30 to 60 D`);
  if (i.aConst == null || !(i.aConst >= 110 && i.aConst <= 125)) out.push('A-constant must be 110 to 125');
  if (i.target == null || !(i.target >= -6 && i.target <= 2)) out.push('Target refraction must be -6 to +2 D');
  if (i.acd != null && !(i.acd >= 1.5 && i.acd <= 5)) out.push('ACD must be 1.5 to 5 mm');
  return out;
}

/**
 * IOL power for every built-in formula, with expected refraction for lens powers around the
 * SRK/T result (centre = nearest 0.5 D, plus and minus 3 D, like the sheet).
 */
export function calculateIol(i: BiometryInput, opts: { steps?: number } = {}): FormulaResult[] {
  if (biometryProblems(i).length) return [];
  const centre = round(srkt(i).power(i.target), 0.5);
  const steps = opts.steps ?? 6;
  const powers = Array.from({ length: steps * 2 + 1 }, (_, n) => centre + (n - steps) * 0.5);
  return IOL_FORMULAS.map(({ id, name }) => {
    const f = IMPL[id](i);
    if (!f) return { formula: id, name, exact: null, nearest: null, table: [], note: 'Needs ACD and the lens a0, a1, a2 (IOLCon)' };
    const exact = f.power(i.target);
    return {
      formula: id,
      name,
      exact,
      nearest: Number.isFinite(exact) ? round(exact, 0.5) : null,
      table: powers.map((p) => ({ power: p, refraction: f.refraction(p) })),
    };
  });
}

/** Formula suggestion by axial length (OPH "Formula by AL" sheet). */
export function formulaAdvice(al: number): string {
  if (al < 22) return 'Short eye (below 22.0 mm): Hoffer Q (plus Haigis if optimised); compare with Barrett or Kane online';
  if (al <= 24.5) return 'Average eye (22.0 to 24.5 mm): SRK/T, Holladay 1 and Hoffer Q are all fine';
  if (al <= 26) return 'Medium long eye (24.5 to 26.0 mm): Holladay 1 or SRK/T';
  return 'Long eye (above 26.0 mm): SRK/T (Haigis if optimised)';
}

/** Checks from the OPH "Biometry alerts" sheet, comparing both eyes when both are given. */
export function biometryAlerts(re: Partial<BiometryInput> | null, le: Partial<BiometryInput> | null): string[] {
  const out: string[] = [];
  const meanK = (x: Partial<BiometryInput>) => (x.k1 != null && x.k2 != null ? (x.k1 + x.k2) / 2 : null);
  for (const [eye, x] of [['RE', re], ['LE', le]] as const) {
    if (!x) continue;
    if (x.al != null && (x.al < 22 || x.al > 25)) out.push(`${eye}: axial length ${x.al} mm is outside 22.0 to 25.0 mm. Confirm by a repeat scan.`);
    const k = meanK(x);
    if (k != null && (k < 40 || k > 47)) out.push(`${eye}: mean K ${k.toFixed(2)} D is outside 40 to 47 D. Confirm keratometry and ask about refractive surgery.`);
  }
  if (re?.al != null && le?.al != null && Math.abs(re.al - le.al) > 0.3) out.push(`Axial lengths differ by ${Math.abs(re.al - le.al).toFixed(2)} mm between the eyes (more than 0.3 mm). Re-measure both eyes.`);
  const kr = re && meanK(re);
  const kl = le && meanK(le);
  if (kr != null && kl != null && Math.abs(kr - kl) > 1) out.push(`Mean K differs by ${Math.abs(kr - kl).toFixed(2)} D between the eyes (more than 1 D). Repeat K.`);
  return out;
}

/** Eye status for biometry (OPH AT-14). The lens states exclude each other; the rest can go together. */
export const EYE_STATUS = {
  phakic: 'AT-14-001',
  aphakic: 'AT-14-002',
  pseudophakic: 'AT-14-003',
  siliconeOil: 'AT-14-004',
  postMyopicLasik: 'AT-14-005',
  postHyperopicLasik: 'AT-14-006',
  postRk: 'AT-14-007',
  keratoconus: 'AT-14-008',
  postKeratoplasty: 'AT-14-009',
} as const;
export const LENS_STATES: readonly string[] = [EYE_STATUS.phakic, EYE_STATUS.aphakic, EYE_STATUS.pseudophakic];

/** Tick one status: a lens state replaces the other lens states; any other status is added or taken off. */
export function toggleEyeStatus(current: string[], code: string): string[] {
  if (current.includes(code)) return current.filter((c) => c !== code);
  const rest = LENS_STATES.includes(code) ? current.filter((c) => !LENS_STATES.includes(c)) : current;
  return [...rest, code];
}

/**
 * What the ticked statuses mean for the IOL power, all together (e.g. aphakic + post-LASIK + silicone oil).
 * Built-in formulas use standard keratometry, so after corneal refractive surgery the powers shown are not to be
 * trusted alone.
 */
export function statusAdvice(statuses: string[], machine: 'Contact A-scan' | 'Immersion A-scan' | 'Optical biometer' | null): string[] {
  const s = new Set(statuses);
  const out: string[] = [];
  if (s.has(EYE_STATUS.postMyopicLasik) || s.has(EYE_STATUS.postHyperopicLasik) || s.has(EYE_STATUS.postRk))
    out.push(
      `${s.has(EYE_STATUS.postRk) ? 'After radial keratotomy' : `After ${s.has(EYE_STATUS.postMyopicLasik) ? 'myopic' : 'hyperopic'} LASIK / PRK`}: standard K gives a wrong IOL power. The powers below are for reference only; use a post-refractive formula (Barrett True-K, Haigis-L, ASCRS calculator) and aim ${s.has(EYE_STATUS.postMyopicLasik) || s.has(EYE_STATUS.postRk) ? 'slightly myopic' : 'for the target with care'}.`,
    );
  if (s.has(EYE_STATUS.siliconeOil))
    out.push(
      machine === 'Optical biometer'
        ? 'Silicone oil: use the biometer\'s silicone-oil mode for axial length. Plan the power for oil removal or not (oil in the eye adds about +3 to +3.5 D to the lens needed if left in, with a convex-posterior IOL).'
        : 'Silicone oil: ultrasound A-scan in oil reads too long; set the oil velocity (about 980 m/s) or correct the axial length (×0.71 for 1000 cSt in a phakic eye), or prefer an optical biometer.',
    );
  if (s.has(EYE_STATUS.keratoconus)) out.push('Keratoconus: K is unreliable and often steep; consider a lower K (e.g. 43 D) for advanced cones, Barrett True-K for keratoconus, and expect a hyperopic surprise.');
  if (s.has(EYE_STATUS.postKeratoplasty)) out.push('After keratoplasty: K is irregular; consider the fellow eye\'s K or a planned secondary piggyback, and warn about a wider spread of results.');
  if (s.has(EYE_STATUS.aphakic)) out.push(`Aphakic: set the ${machine === 'Optical biometer' ? 'biometer' : 'A-scan'} to aphakic mode; plan a sulcus, iris-claw or scleral-fixated lens as the capsule allows (adjust the A-constant for the position).`);
  if (s.has(EYE_STATUS.pseudophakic)) out.push(`Pseudophakic: set the ${machine === 'Optical biometer' ? 'biometer' : 'A-scan'} to pseudophakic mode (lens material). For a lens exchange or piggyback lens use the refraction-based formula.`);
  return out;
}
