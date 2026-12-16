/**
 * Eye clinical assist (M3): smart assist rules SA-01..66, forced checks FC-01..36 and the
 * red-flag rules of the OPH / OPT / CORE masters.
 *
 * The words a doctor sees (clue, suggested diagnosis, advice, next step, basis) come from the
 * masters' "Smart assist" and "Rules and alerts" sheets, so they can be changed there. This
 * file holds only WHEN each rule fires, read from the visit's coded values, plus the numbers a
 * rule works out (the ADD for the patient's age, the base curve from K, the follow-up for a DR
 * grade). Nothing is ever added to the record by itself: every suggestion waits for the doctor
 * to confirm or dismiss it (FC-36: a suspected diagnosis is never coded as confirmed).
 */
import { fmtD } from './eyeexam.js';
import { DX_FINAL, FIRST_DEGREE, DX_RULE_OUT, SIDES, betterEye, type BagItem, type EyeSide, type VisitFacts } from './facts.js';

/** Words of a rule from the masters. */
export interface RuleText {
  code: string;
  /** Smart assist area, or the eye module section (LID, COR ...) of a rule. */
  area: string | null;
  type: string | null;
  when: string;
  clue: string;
  diagnosis: string | null;
  advice: string | null;
  next: string | null;
  strength: string | null;
  basis: string | null;
}

export type AssistLevel = 'info' | 'suggest' | 'require' | 'urgent';

export type AssistAction =
  /** Add a diagnosis line; the server finds the DX-01 option for the words. */
  | { kind: 'add-diagnosis'; label: string; eye: string | null; option?: string | null }
  /** Put the near addition into the final glasses Rx row. */
  | { kind: 'set-add'; values: Partial<Record<EyeSide, number>> }
  | { kind: 'open-workup'; workup: string }
  | { kind: 'set-follow-up'; option: string }
  /** Add a line to the advice note (ADV-07). */
  | { kind: 'add-advice'; text: string }
  /** Raise an attention flag (ATN-xx) on the patient, for the recall list. */
  | { kind: 'add-flag'; code: string; note?: string | null };

export interface Suggestion {
  /** code, or code:eye, or code:extra; decisions are kept per key. */
  key: string;
  code: string;
  kind: 'assist' | 'check' | 'flag';
  eye: EyeSide | null;
  level: AssistLevel;
  clue: string;
  /** What the software worked out for this patient ("Age 47: usual ADD +1.25 to +1.75"). */
  detail: string | null;
  diagnosis: string | null;
  advice: string | null;
  next: string | null;
  basis: string | null;
  /** Steps that wait until the doctor confirms or dismisses: the glasses Rx print, closing the visit. */
  blocks: ('glasses' | 'close')[];
  actions: AssistAction[];
}

export interface AssistContext {
  /** Rule words by code (SA-xx, FC-xx). */
  texts: Map<string, RuleText>;
  /** Red-flag rows ("Red-flag rule", "Red-flag finding", "Clinical rule") of the switched-on modules. */
  redFlags: RuleText[];
  /** The patient's previous visit with an eye examination, if any. */
  prev: { facts: VisitFacts; date: string } | null;
  date: string;
  /** No earlier visit for this patient. */
  firstVisit: boolean;
  /** An earlier visit recorded IOP over 21 or a glaucoma diagnosis. */
  earlierRaisedIop: boolean;
  /** Attention flags (ATN codes) open on the patient: their rules are not suggested again. */
  openFlags?: string[];
}

/* ------------------------------------------------------------------ helpers */

const lmToSnellen = (lm: number) => `6/${Math.round(6 * 10 ** lm * 2) / 2}`;

/** Expected near addition for the age (OPT SA-02 table): [low, high]. */
export function expectedAdd(age: number): [number, number] | null {
  if (age < 40) return null;
  if (age < 45) return [0.75, 1.25];
  if (age < 50) return [1.25, 1.75];
  if (age < 55) return [1.75, 2.25];
  return [2.25, 2.75];
}

/** Usual best vision for a child's age (LogMAR); below this, amblyopia is suspected. */
export function childVisionNorm(age: number): number | null {
  if (age < 3) return null;
  if (age < 5) return 0.3;
  if (age < 6) return 0.2;
  return 0.1;
}

/** Myopia grade from SE (IMI): low to -6.00 D, high at -6.00 D or less. */
export function myopiaGrade(se: number): string {
  if (se <= -6) return 'high myopia';
  if (se <= -3) return 'moderate myopia';
  return 'low myopia';
}

/** Astigmatism type from the minus-cylinder axis. */
export function astigmatismType(axis: number | null | undefined): string {
  if (axis == null) return 'astigmatism';
  if (axis <= 30 || axis >= 150) return 'with-the-rule astigmatism';
  if (axis >= 60 && axis <= 120) return 'against-the-rule astigmatism';
  return 'oblique astigmatism';
}

/** Soft contact lens base curve from mean K (OPT SA-18). */
export function softLensBaseCurve(meanK: number): string {
  if (meanK > 45.5) return '8.3 to 8.4 mm';
  if (meanK >= 43) return '8.6 mm';
  return '8.8 to 9.0 mm';
}

/** WHO visual impairment category from the better eye's vision (LogMAR). */
export function impairmentCategory(lm: number): string | null {
  if (lm > 1.3) return 'blindness (worse than 3/60)';
  if (lm > 1.0) return 'severe visual impairment (worse than 6/60)';
  if (lm > 0.48) return 'moderate visual impairment (worse than 6/18)';
  return null;
}

/** DR grade (GR-01) and DME (GR-03) -> follow-up (AAO PPP, SA-32). */
const DR_FOLLOW_UP: Record<string, [string, string]> = {
  'GR-01-001': ['ADV-04-009', '12 months'],
  'GR-01-002': ['ADV-04-009', '12 months'],
  'GR-01-003': ['ADV-04-008', '6 months'],
  'GR-01-004': ['ADV-04-007', '3 months'],
  'GR-01-005': ['ADV-04-006', '1 month (treat or refer)'],
  'GR-03-004': ['ADV-04-006', '1 month (centre-involving DME: treat or refer)'],
  'GR-03-005': ['ADV-04-006', '1 month (CSME: treat)'],
  'GR-03-007': ['ADV-04-006', '1 month (centre-involving DME: treat or refer)'],
};

const STEROID = /pred|dexa|betameth|fluorometh|\bfml\b|loteprednol|difluprednate|hydrocortison|triamcinolon|rimexolone|steroid/i;
const BETA_BLOCKER = /timolol|betaxolol|levobunolol|carteolol|metipranolol|beta.?blocker/i;
const CYCLOPLEGIC = /atropin|cyclopent|homatropin/i;
const NEAR_COMPLAINT = /near|reading|read small|close work/i;
const RED_EYE = /red(ness)?\b|congest|injection/i;

/** Words a red-flag rule needs, without the small words. */
const STOP = new Set(
  'with and the of in on or at for to a an any new sign signs suspected suspect possible possibly significant marked markedly ocular eye eyes consider should be is are if then also both one two only very especially particularly associated history h/o which that this from into by'.split(' '),
);
export function stemsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .split(/[\s]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => w.slice(0, 5));
}

function itemHasAll(item: string[], need: string[]): boolean {
  return need.every((n) => item.some((w) => w.startsWith(n) || (w.length >= 4 && n.startsWith(w))));
}

/**
 * The alternatives of one condition part. " / " and " or " separate whole phrases. A slash inside
 * words depends on what follows: "retinal/choroidal necrotizing lesions" shares its tail, so it
 * means "retinal necrotizing lesions" or "choroidal necrotizing lesions"; "reduced eye
 * movements/proptosis" ends at the slash words, so it means "reduced eye movements" or "proptosis".
 */
export function choicesOf(part: string): string[] {
  const out: string[] = [];
  for (const phrase of part.split(/\s\/\s|\sor\s/i)) {
    const words = phrase.trim().split(/\s+/);
    const i = words.findIndex((w) => w.includes('/'));
    if (i < 0) {
      out.push(phrase);
      continue;
    }
    const alts = words[i]!.split('/').filter(Boolean);
    const head = words.slice(0, i);
    const tail = words.slice(i + 1);
    if (tail.length) for (const a of alts) out.push(...choicesOf([...head, a, ...tail].join(' ')));
    else out.push([...head, alts[0]].join(' '), ...alts.slice(1));
  }
  return out.filter((c) => c.trim());
}

/**
 * A red-flag condition such as "Painful swollen lid + fever + reduced eye movements/proptosis":
 * every "+" part must be found in one recorded item (complaint, finding, history, diagnosis);
 * a part with "/" needs only one of its choices. Returns the eye of the matching items.
 */
export function matchCondition(condition: string, bag: BagItem[]): { matched: boolean; eye: EyeSide | null } {
  const parts = condition
    .replace(/\(.*?\)/g, ' ')
    .split(/\s\+\s|\s&\s|\splus\s/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 5) return { matched: false, eye: null };
  const items = bag.map((b) => ({ b, s: stemsOf(b.text) }));
  let eye: EyeSide | null = null;
  for (const part of parts) {
    const choices = choicesOf(part)
      .map((c) => stemsOf(c))
      .filter((c) => c.length > 0);
    if (!choices.length) return { matched: false, eye: null };
    const hit = items.find((it) => choices.some((c) => itemHasAll(it.s, c)));
    if (!hit) return { matched: false, eye: null };
    if (!eye && (hit.b.eye === 'RE' || hit.b.eye === 'LE')) eye = hit.b.eye;
  }
  return { matched: true, eye };
}

/* ------------------------------------------------------------------ engine */

export function evaluateAssist(f: VisitFacts, ctx: AssistContext): Suggestion[] {
  const out: Suggestion[] = [];
  const age = f.age;
  const child = age != null && age < 18;
  const words = (src: BagItem['source'][] | null, re: RegExp) => f.bag.filter((b) => (!src || src.includes(b.source)) && re.test(b.text));
  const any = (src: BagItem['source'][] | null, re: RegExp) => words(src, re).length > 0;
  const eyeOf = (items: BagItem[]): EyeSide | null => (items.find((b) => b.eye === 'RE' || b.eye === 'LE')?.eye as EyeSide | undefined) ?? null;
  const dx = (re: RegExp) => f.diagnoses.filter((d) => d.status !== DX_RULE_OUT && re.test(d.label));
  const hasDx = (re: RegExp) => dx(re).length > 0;
  const prevEyes = ctx.prev?.facts.eyes ?? null;
  const years = ctx.prev ? Math.max((Date.parse(ctx.date) - Date.parse(ctx.prev.date)) / (365.25 * 86400000), 1 / 12) : null;

  const add = (code: string, o: Partial<Suggestion> & { eye?: EyeSide | null; extra?: string }) => {
    const t = ctx.texts.get(code);
    const kind: Suggestion['kind'] = code.startsWith('FC') ? 'check' : code.startsWith('SA') ? 'assist' : 'flag';
    const key = [code, o.eye ?? '', o.extra ?? ''].filter(Boolean).join(':');
    if (out.some((s) => s.key === key)) return;
    out.push({
      key,
      code,
      kind,
      eye: o.eye ?? null,
      level: o.level ?? levelOf(t?.strength, kind),
      clue: o.clue ?? t?.clue ?? code,
      detail: o.detail ?? null,
      diagnosis: o.diagnosis !== undefined ? o.diagnosis : clean(t?.diagnosis),
      advice: o.advice !== undefined ? o.advice : clean(t?.advice),
      next: o.next !== undefined ? o.next : clean(t?.next),
      basis: t?.basis ?? null,
      blocks: o.blocks ?? (t?.strength === 'Block close' ? ['close'] : []),
      actions: o.actions ?? [],
    });
  };

  /* ---------------- spectacles (OPT) */
  const anyRx = SIDES.some((s) => f.eyes[s].rx && (f.eyes[s].rx!.sph != null || f.eyes[s].rx!.cyl != null));
  const addOf = (s: EyeSide) => f.eyes[s].rx?.add ?? null;
  const nearComplaint = any(['complaint'], NEAR_COMPLAINT);
  if (age != null && age >= 38 && age <= 44) {
    const poorNear = SIDES.some((s) => f.eyes[s].near != null && f.eyes[s].near! > 0.27);
    if (poorNear || nearComplaint) add('SA-01', { detail: `Age ${age}${poorNear ? ', near vision worse than N6' : ''}${nearComplaint ? ', near complaint' : ''}` });
  }
  const exp = age != null ? expectedAdd(age) : null;
  if (exp && f.hasGlassesRx && SIDES.every((s) => !addOf(s))) {
    const value = Math.round(((exp[0] + exp[1]) / 2) * 4) / 4;
    add('SA-02', {
      level: 'require',
      clue: `Add for near? Age ${age}: usual ADD ${fmtD(exp[0])} to ${fmtD(exp[1])}`,
      detail: `Suggested ADD ${fmtD(value)} both eyes (adjust to working distance). The glasses Rx print waits until this is confirmed or marked not needed.`,
      blocks: ['glasses'],
      actions: [{ kind: 'set-add', values: { RE: value, LE: value } }],
    });
  }
  if (age != null && age < 35 && SIDES.some((s) => addOf(s))) add('SA-03', { detail: `Age ${age} with ADD ${fmtD(Math.max(addOf('RE') ?? 0, addOf('LE') ?? 0))}` });
  if (exp) {
    for (const s of SIDES) {
      const a = addOf(s);
      if (a != null && a >= exp[1] + 0.75) add('SA-04', { eye: s, detail: `ADD ${fmtD(a)} at age ${age}; usual up to ${fmtD(exp[1])}` });
    }
  }

  /* ---------------- refraction */
  for (const s of SIDES) {
    const e = f.eyes[s];
    if (e.se == null) continue;
    const hasMyopiaDx = hasDx(/myopi/i);
    if (e.se <= -0.5) {
      const g = myopiaGrade(e.se);
      add('SA-05', {
        eye: s,
        detail: `SE ${fmtD(e.se)}: ${g}`,
        diagnosis: g.charAt(0).toUpperCase() + g.slice(1),
        actions: hasMyopiaDx ? [] : [{ kind: 'add-diagnosis', label: 'Myopia', eye: s }],
      });
      if (child) add('SA-06', { eye: s, detail: `Age ${age}, SE ${fmtD(e.se)}`, actions: [{ kind: 'open-workup', workup: 'DW-18' }] });
    }
    const p = prevEyes?.[s];
    const shift = p?.se != null && years ? (e.se - p.se) / years : null;
    const alRise = p?.al != null && e.al != null && years ? (e.al - p.al) / years : null;
    if ((e.se <= -6 && ctx.firstVisit) || (shift != null && shift <= -0.5) || (child && alRise != null && alRise >= 0.3)) {
      const why = [e.se <= -6 ? `SE ${fmtD(e.se)}` : '', shift != null && shift <= -0.5 ? `myopia up ${fmtD(-shift)} a year` : '', alRise != null && alRise >= 0.3 ? `axial length up ${alRise.toFixed(2)} mm a year` : '']
        .filter(Boolean)
        .join(', ');
      add('SA-07', { eye: s, detail: why });
    }
    if (e.se <= -6 || (e.al != null && e.al >= 26)) add('SA-08', { eye: s, detail: [e.se <= -6 ? `SE ${fmtD(e.se)}` : '', e.al != null && e.al >= 26 ? `AL ${e.al} mm` : ''].filter(Boolean).join(', ') });
    if (e.se >= 0.5 && (!child || e.se >= 2)) {
      add('SA-09', { eye: s, detail: `SE ${fmtD(e.se)}${child ? ` at age ${age}: cycloplegic refraction before glasses` : ''}`, actions: hasDx(/hypermetrop|hyperop/i) ? [] : [{ kind: 'add-diagnosis', label: 'Hypermetropia', eye: s }] });
    }
    const cyl = e.rx?.cyl;
    if (cyl != null && Math.abs(cyl) >= 0.75) {
      const type = astigmatismType(cyl < 0 ? e.rx?.axis : e.rx?.axis != null ? ((e.rx.axis + 89) % 180) + 1 : null);
      add('SA-10', {
        eye: s,
        detail: `Cylinder ${fmtD(cyl)} x ${e.rx?.axis ?? '?'}: ${type}${Math.abs(cyl) >= 3 ? '; 3 D or more: keratometry and topography' : ''}`,
        diagnosis: type.charAt(0).toUpperCase() + type.slice(1),
        actions: hasDx(/astigmat/i) ? [] : [{ kind: 'add-diagnosis', label: 'Astigmatism', eye: s }],
      });
    }
    if (p?.se != null && Math.abs(e.se - p.se) >= 0.75 && any(['history', 'diagnosis'], /diabet/i)) add('SA-13', { eye: s, detail: `SE ${fmtD(p.se)} on ${ctx.prev!.date} to ${fmtD(e.se)} now` });
    if (p?.se != null && age != null && age > 50 && e.se - p.se <= -1) add('SA-14', { eye: s, detail: `Myopic shift ${fmtD(e.se - p.se)} since ${ctx.prev!.date}` });
  }
  const seR = f.eyes.RE.se;
  const seL = f.eyes.LE.se;
  if (seR != null && seL != null) {
    const diff = Math.abs(seR - seL);
    if (diff >= (child ? 1 : 2)) add('SA-11', { detail: `SE RE ${fmtD(seR)}, LE ${fmtD(seL)}: difference ${diff.toFixed(2)} D` });
  }

  /* ---------------- vision */
  for (const s of SIDES) {
    const e = f.eyes[s];
    if (e.pinhole != null && e.bcva != null && e.pinhole <= e.bcva - 0.1) add('SA-15', { eye: s, detail: `Pinhole ${lmToSnellen(e.pinhole)} better than best corrected ${lmToSnellen(e.bcva)}` });
    const ph = e.pinhole ?? null;
    const va = e.bcva ?? e.ucva;
    if (va != null && va > 0.3 && (ph == null ? e.bcva != null : ph >= va - 0.05)) add('SA-16', { eye: s, detail: `Best vision ${lmToSnellen(va)}${ph != null ? `, no gain with pinhole` : ''}` });
  }
  if (child && age != null) {
    const norm = childVisionNorm(age);
    const r = f.eyes.RE.bcva ?? f.eyes.RE.ucva;
    const l = f.eyes.LE.bcva ?? f.eyes.LE.ucva;
    const below = norm != null && SIDES.filter((s) => {
      const v = f.eyes[s].bcva ?? f.eyes[s].ucva;
      return v != null && v > norm + 0.001;
    });
    const gap = r != null && l != null ? Math.abs(r - l) : 0;
    if ((below && below.length) || gap >= 0.2) {
      const detail = `${below && below.length ? `Vision below the usual ${lmToSnellen(norm!)} for age ${age} (${below.join(', ')})` : ''}${gap >= 0.2 ? `${below && below.length ? '; ' : ''}${Math.round(gap * 10)} lines between the eyes` : ''}`;
      add('SA-12', { eye: below && below.length === 1 ? below[0] : null, detail, actions: [{ kind: 'open-workup', workup: 'DW-19' }] });
      add('FC-28', { detail, actions: [{ kind: 'open-workup', workup: 'DW-19' }] });
    }
    const risky = SIDES.filter((s) => {
      const e = f.eyes[s];
      return e.se != null && (e.se >= 3.5 || e.se <= -3 || Math.abs(e.rx?.cyl ?? 0) >= 1.5);
    });
    if (risky.length || (seR != null && seL != null && Math.abs(seR - seL) >= 1) || (seR != null && seL != null && seR * seL < 0 && Math.abs(seR - seL) >= 1)) {
      add('FC-29', { detail: `Refractive risk in a child: ${SIDES.map((s) => `${s} ${f.eyes[s].se != null ? fmtD(f.eyes[s].se) : '-'}`).join(', ')}` });
    }
  }
  const better = betterEye(f, 'bcva') ?? betterEye(f, 'ucva');
  if (better != null) {
    const cat = impairmentCategory(better);
    if (cat) add('SA-60', { detail: `Better eye ${lmToSnellen(better)}: ${cat}` });
    const driver = Object.entries(f.lifestyle).some(([c, v]) => (c === 'HX-08-006' && /^(y|yes|true|1|driver)/i.test(v)) || (c === 'HX-08-001' && /driv/i.test(v)));
    if (driver && better > 0.3) add('SA-59', { detail: `Driver; better eye ${lmToSnellen(better)}` });
  }

  /* ---------------- contact lens */
  const clRequest = /contact lens/i.test(f.reason ?? '') || any(['complaint', 'history'], /contact lens|\bcl\b/i);
  if (clRequest) {
    for (const s of SIDES) {
      const e = f.eyes[s];
      if (e.rx && Math.max(Math.abs(e.rx.sph ?? 0), Math.abs((e.rx.sph ?? 0) + (e.rx.cyl ?? 0))) >= 4) {
        const sph = e.rx.sph ?? 0;
        const cl = sph / (1 - 0.012 * sph);
        add('SA-17', { eye: s, detail: `Spectacle sphere ${fmtD(sph)} is about ${fmtD(Math.round(cl * 4) / 4)} at the cornea (12 mm vertex)` });
      }
      if (e.k1 != null && e.k2 != null) {
        const mean = (e.k1 + e.k2) / 2;
        add('SA-18', { eye: s, detail: `Mean K ${mean.toFixed(2)} D: soft lens base curve usually ${softLensBaseCurve(mean)}; RGP start on flat K ${e.k1.toFixed(2)} D (${(337.5 / e.k1).toFixed(2)} mm)` });
        if (e.k2 - e.k1 >= 1) add('SA-19', { eye: s, detail: `Corneal cylinder ${(e.k2 - e.k1).toFixed(2)} D` });
        if (Math.max(e.k1, e.k2) >= 47.2) add('SA-21', { eye: s, detail: `K ${Math.max(e.k1, e.k2).toFixed(2)} D` });
      }
    }
    if ((age != null && age >= 40) || SIDES.some((s) => addOf(s))) add('SA-20', { detail: age != null ? `Age ${age}` : 'ADD in the Rx' });
    const tbut = f.workupValues.find((v) => /DW-14-V02/.test(v.item));
    const schirmer = f.workupValues.find((v) => /DW-14-V03/.test(v.item));
    if ((tbut?.num != null && tbut.num < 10) || (schirmer?.num != null && schirmer.num < 10)) add('SA-22', { detail: [tbut?.num != null ? `TBUT ${tbut.num} s` : '', schirmer?.num != null ? `Schirmer ${schirmer.num} mm` : ''].filter(Boolean).join(', ') });
    const redPain = words(['complaint'], /red|pain|blur|diminution|reduced vision|photophob/i);
    if (redPain.length) add('SA-23', { eye: eyeOf(redPain), detail: redPain.map((b) => b.text).join(', ') });
  }

  /* ---------------- glaucoma */
  for (const s of SIDES) {
    const e = f.eyes[s];
    if (e.iop != null && e.iop > 21) {
      add('SA-24', { eye: s, detail: `IOP ${s} ${e.iop} mmHg`, actions: [{ kind: 'open-workup', workup: 'DW-05' }] });
      if (!ctx.earlierRaisedIop && !hasDx(/glaucoma/i)) {
        add('SA-64', {
          eye: s,
          level: 'require',
          detail: `First raised reading for this patient: IOP ${s} ${e.iop} mmHg. Recheck in 1 to 2 weeks with applanation and note the time of day.`,
          actions: [{ kind: 'open-workup', workup: 'DW-05' }, { kind: 'set-follow-up', option: 'ADV-04-005' }],
        });
      }
    }
    if (e.cct != null && (e.cct < 500 || e.cct > 600)) add('SA-25', { eye: s, detail: `CCT ${e.cct} µm: ${e.cct < 500 ? 'thin, IOP reads low and risk is higher' : 'thick, IOP reads high'}` });
  }
  const cdrR = f.eyes.RE.cdr;
  const cdrL = f.eyes.LE.cdr;
  const cdrDiff = cdrR != null && cdrL != null ? Math.abs(cdrR - cdrL) : 0;
  for (const s of SIDES) {
    const c = f.eyes[s].cdr;
    if ((c != null && c >= 0.6) || (cdrDiff >= 0.2 && c != null && c === Math.max(cdrR ?? 0, cdrL ?? 0))) {
      add('SA-26', { eye: s, detail: `Cup-disc ratio ${s} ${c}${cdrDiff >= 0.2 ? `; RE ${cdrR}, LE ${cdrL}` : ''}`, actions: hasDx(/glaucoma/i) ? [] : [{ kind: 'add-diagnosis', label: 'Glaucoma suspect', eye: s }] });
      add('FC-04', { eye: s, detail: `Cup-disc ratio ${c}`, actions: [{ kind: 'open-workup', workup: 'DW-05' }] });
    }
  }
  if (age != null && age >= 40 && any(['family'], /glaucoma/i)) add('SA-27', { detail: `Family history of glaucoma, age ${age}` });
  const steroids = words(['medicine'], STEROID);
  if (steroids.length) add('SA-28', { detail: steroids.map((b) => b.text).join(', '), actions: [{ kind: 'set-follow-up', option: 'ADV-04-005' }] });
  const narrow = words(['finding'], /van herick grade [12]\b|shallow/i);
  if (narrow.length) {
    add('SA-29', { eye: eyeOf(narrow), detail: narrow.map((b) => `${b.eye ?? ''} ${b.text}`.trim()).join(', ') });
    if (any(['finding'], /van herick grade [12]\b/i)) add('FC-08', { eye: eyeOf(narrow) });
    const high = narrow.find((b) => (b.eye === 'RE' || b.eye === 'LE') && (f.eyes[b.eye].iop ?? 0) > 21);
    if (high) add('FC-07', { eye: high.eye as EyeSide, level: 'urgent', detail: `${high.text} with IOP ${f.eyes[high.eye as EyeSide].iop} mmHg`, actions: [{ kind: 'open-workup', workup: 'DW-06' }] });
  }
  const glaucomaFinal = f.diagnoses.filter((d) => /glaucoma/i.test(d.label) && d.status === DX_FINAL && !/suspect/i.test(d.label));
  if (glaucomaFinal.length) add('SA-30', { detail: glaucomaFinal.map((d) => d.label).join(', '), actions: [{ kind: 'set-follow-up', option: 'ADV-04-007' }] });

  /* ---------------- diabetes, hypertension */
  const diabetic = words(['history', 'diagnosis'], /diabet|\bdm\b/i);
  const drGrade = f.diagnoses.flatMap((d) => d.grades).find((g) => g.field === 'GR-01');
  if (diabetic.length) {
    add('SA-31', {
      level: drGrade ? 'info' : 'require',
      detail: `${diabetic[0]!.text}. ${drGrade ? 'DR grade recorded.' : 'Record a dilated fundus exam and the DR grade (GR-01) before the visit is closed.'}`,
      blocks: drGrade ? [] : ['close'],
      actions: [{ kind: 'open-workup', workup: 'DW-01' }],
    });
  }
  for (const g of f.diagnoses.flatMap((d) => d.grades.map((x) => ({ ...x, eye: d.eye })))) {
    const fu = DR_FOLLOW_UP[g.code];
    if (fu) add('SA-32', { extra: g.code, eye: g.eye === 'RE' || g.eye === 'LE' ? g.eye : null, detail: `Grade picked: follow-up in ${fu[1]}`, actions: [{ kind: 'set-follow-up', option: fu[0] }] });
  }
  const cataractSurgery = words(['procedure'], /cataract|phaco|sics|ecce|\biol\b/i);
  if (diabetic.length && cataractSurgery.length) add('SA-33', { detail: `${diabetic[0]!.text}; ${cataractSurgery[0]!.text}` });
  const htn = words(['history', 'diagnosis'], /hypertens|blood pressure|\bhtn\b/i);
  const htnSigns = words(['finding'], /a.?v (nick|nipp|crossing)|arteriolar narrow|flame|cotton.?wool|\bcws\b|silver wir|copper wir/i);
  if (htn.length || htnSigns.length) add('SA-34', { eye: eyeOf(htnSigns), detail: [...htn, ...htnSigns].map((b) => b.text).join(', '), actions: [{ kind: 'open-workup', workup: 'DW-04' }] });

  /* ---------------- cataract and biometry */
  const opacity = words(['finding'], /cataract|opacit|nuclear|cortical|subcapsular|\bpsc\b|\bns\d|immature|mature|\bno\d|\bnc\d|\bc\d\b|\bp\d\b/i).filter((b) => b.field.startsWith('LN'));
  for (const s of SIDES) {
    const inEye = opacity.filter((b) => b.eye === s);
    const va = f.eyes[s].bcva ?? f.eyes[s].ucva;
    if (inEye.length && ((va != null && va >= 0.3) || any(['complaint'], /glare/i))) {
      add('SA-35', { eye: s, detail: `${inEye.map((b) => b.text).join(', ')}; vision ${va != null ? lmToSnellen(va) : '-'}`, actions: hasDx(/cataract/i) ? [] : [{ kind: 'add-diagnosis', label: 'Cataract', eye: s }] });
    }
  }
  if (cataractSurgery.length) add('SA-36', { detail: cataractSurgery.map((b) => b.text).join(', ') });
  for (const s of SIDES) {
    const al = f.eyes[s].al;
    if (al != null && (al < 22 || al > 26)) add('SA-37', { eye: s, detail: `AL ${al} mm: ${al < 22 ? 'short eye (Hoffer Q / Haigis)' : 'long eye (SRK/T / Haigis)'}` });
  }
  {
    const why: string[] = [];
    const [aR, aL] = [f.eyes.RE.al, f.eyes.LE.al];
    if (aR != null && aL != null && Math.abs(aR - aL) > 0.3) why.push(`AL differs by ${Math.abs(aR - aL).toFixed(2)} mm`);
    const mk = (s: EyeSide) => (f.eyes[s].k1 != null && f.eyes[s].k2 != null ? (f.eyes[s].k1! + f.eyes[s].k2!) / 2 : null);
    const [kR, kL] = [mk('RE'), mk('LE')];
    if (kR != null && kL != null && Math.abs(kR - kL) > 1) why.push(`mean K differs by ${Math.abs(kR - kL).toFixed(2)} D`);
    for (const s of SIDES) {
      const k = [f.eyes[s].k1, f.eyes[s].k2].filter((x): x is number => x != null);
      if (k.some((x) => x > 47 || x < 40)) why.push(`${s} K ${k.map((x) => x.toFixed(2)).join(' / ')} D`);
    }
    if (why.length && (aR != null || aL != null)) add('SA-38', { detail: why.join('; ') });
  }
  const pxf = words(['finding', 'diagnosis'], /pseudo.?exfol|\bpxf\b|\bpex\b/i);
  if (pxf.length) add('SA-39', { eye: eyeOf(pxf), detail: pxf.map((b) => b.text).join(', ') });

  /* ---------------- surface, lids, red eye */
  const screen = Number(/(\d+(?:\.\d+)?)/.exec(f.lifestyle['HX-08-003'] ?? '')?.[1] ?? NaN);
  const dryness = words(['complaint'], /dry|burn|strain|tired|grit|sandy|foreign body sensation/i);
  if (dryness.length && screen > 4) add('SA-40', { detail: `${dryness.map((b) => b.text).join(', ')}; screen ${screen} h a day`, actions: [{ kind: 'open-workup', workup: 'DW-14' }] });
  const itch = words(['complaint'], /itch/i);
  const papillae = words(['finding'], /papill|cobblestone|tranta|limbal (nodule|gelat)/i);
  if (itch.length && papillae.length) add('SA-41', { eye: eyeOf(papillae), detail: [...itch, ...papillae].map((b) => b.text).join(', '), actions: [{ kind: 'open-workup', workup: 'DW-15' }] });
  const bleph = words(['finding', 'diagnosis'], /blephar|\bmgd\b|meibomian|collarette|scurf/i);
  if (bleph.length) add('SA-42', { eye: eyeOf(bleph), detail: bleph.map((b) => b.text).join(', '), actions: [{ kind: 'set-follow-up', option: 'ADV-04-006' }] });
  const chalazion = words(['finding', 'diagnosis', 'complaint'], /chalaz/i);
  if (chalazion.length && ((age != null && age > 50) || any(['history', 'complaint', 'finding'], /recurr/i))) add('SA-43', { eye: eyeOf(chalazion), detail: `${chalazion[0]!.text}${age != null && age > 50 ? `, age ${age}` : ', recurrent'}` });
  const red = words(['complaint', 'finding'], RED_EYE);
  const pain = words(['complaint'], /pain|ache/i);
  const photo = words(['complaint'], /photophob|light sensitiv|glare/i);
  const lowVa = SIDES.some((s) => (f.eyes[s].bcva ?? f.eyes[s].ucva ?? 0) > 0.3) || any(['complaint'], /diminution|blur|reduced vision|decreased vision|dimness/i);
  if (red.length && pain.length && photo.length && lowVa) add('SA-44', { eye: eyeOf([...red, ...pain]), detail: [...red, ...pain, ...photo].map((b) => b.text).join(', ') });
  const watery = words(['complaint'], /water|discharge/i);
  const follicles = words(['finding'], /follic/i);
  const node = words(['finding', 'complaint'], /preauricular|lymph node/i);
  if (watery.length && follicles.length && node.length) add('SA-45', { eye: eyeOf(follicles), detail: [...watery, ...follicles, ...node].map((b) => b.text).join(', '), actions: hasDx(/conjunctivitis/i) ? [] : [{ kind: 'add-diagnosis', label: 'Viral conjunctivitis', eye: eyeOf(follicles) }] });
  const drusen = words(['finding'], /drusen|pigment.*macula|macula.*pigment|\brpe (change|mottl)/i);
  if (age != null && age >= 50 && drusen.length) add('SA-46', { eye: eyeOf(drusen), detail: drusen.map((b) => b.text).join(', '), actions: [{ kind: 'open-workup', workup: 'DW-21' }] });
  const flashes = words(['complaint'], /flash|floater|photops|cobweb/i);
  if (flashes.length) add('SA-47', { eye: eyeOf(flashes), detail: flashes.map((b) => b.text).join(', ') });

  /* ---------------- drugs and safety */
  const hcq = words(['history', 'medicine', 'diagnosis'], /hydroxychloroquine|\bhcqs?\b|plaquenil/i);
  if (hcq.length) add('SA-48', { detail: hcq[0]!.text, actions: [{ kind: 'open-workup', workup: 'DW-36' }] });
  const akt = words(['history', 'medicine'], /ethambutol|\bakt\b|anti.?tubercul/i);
  if (akt.length) add('SA-49', { detail: akt[0]!.text });
  if (any(['history', 'complaint'], /preterm|premature|prematurity|birth weight|\bnicu\b/i) && age != null && age < 1) add('SA-50', { actions: [{ kind: 'open-workup', workup: 'DW-33' }] });
  if (age != null && age < 5 && ctx.firstVisit) add('SA-51', { detail: `Age ${age}, first visit` });
  const squint = words(['complaint', 'finding', 'diagnosis'], /squint|strabism|tropia|deviation/i);
  if (child && squint.length) add('SA-52', { detail: squint.map((b) => b.text).join(', '), actions: [{ kind: 'open-workup', workup: 'DW-20' }] });
  const headache = words(['complaint'], /headache|head ache|heaviness/i);
  const normalRx = SIDES.every((s) => f.eyes[s].se == null || Math.abs(f.eyes[s].se!) < 0.5) && SIDES.some((s) => f.eyes[s].se != null);
  if (headache.length && normalRx) add('SA-53', { detail: `${headache[0]!.text}; refraction within 0.50 D` });
  const suddenLoss = words(['complaint'], /sudden.*(loss|diminution|blur|vision)|vision.*sudden/i);
  if (suddenLoss.length && !pain.length) add('SA-54', { eye: eyeOf(suddenLoss), level: 'urgent', detail: suddenLoss[0]!.text });
  const bb = words(['medicine'], BETA_BLOCKER);
  const lungs = words(['history'], /asthma|asthama|copd|bronch|bradycard|heart block|slow pulse/i);
  if (bb.length && lungs.length) add('SA-55', { level: 'urgent', detail: `${bb[0]!.text} with ${lungs[0]!.text}` });
  const cyclo = words(['medicine'], CYCLOPLEGIC);
  if (cyclo.length && age != null && age < 6) add('SA-56', { detail: `${cyclo[0]!.text}, age ${age}` });
  if (f.allergies) {
    const allergyWords = f.allergies
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 4 && !['allergy', 'allergic', 'none', 'drug', 'drugs', 'known'].includes(w));
    const clash = f.bag.filter((b) => b.source === 'medicine' && allergyWords.some((w) => b.text.toLowerCase().includes(w.slice(0, 6))));
    if (clash.length) add('SA-57', { level: 'urgent', detail: `${clash.map((b) => b.text).join(', ')}; allergy recorded: ${f.allergies}`, blocks: ['close'] });
  }
  if (f.sex === 'F' && age != null && age >= 15 && age <= 45 && any(['history', 'complaint'], /pregnan|breast.?feed|lactat/i)) add('SA-58', {});

  /* ---------------- visit-level */
  if (f.diagnoses.length && !f.followUp) {
    const main = f.diagnoses.find((d) => d.status !== DX_RULE_OUT);
    add('SA-62', { level: 'suggest', detail: main ? `Main diagnosis: ${main.label}` : null });
  }
  for (const [re, label] of FINDING_DX) {
    const hit = words(['finding'], re);
    if (hit.length && !hasDx(new RegExp(label.split(' ')[0]!, 'i'))) {
      add('SA-63', { extra: label, eye: eyeOf(hit), detail: `${hit[0]!.text} recorded`, diagnosis: label, actions: [{ kind: 'add-diagnosis', label, eye: eyeOf(hit) }] });
    }
  }

  /* ---------------- forced checks (FC) */
  const fc = (code: string, src: BagItem['source'][] | null, re: RegExp, o: Partial<Suggestion> = {}) => {
    const hit = words(src, re);
    if (hit.length) add(code, { eye: eyeOf(hit), detail: o.detail ?? hit.map((b) => `${b.eye ? `${b.eye} ` : ''}${b.text}`).join(', '), ...o });
    return hit.length > 0;
  };
  if (flashes.length || any(['finding'], /vitreous h(a)?emorrh|shafer|tobacco dust/i)) {
    add('FC-01', { eye: eyeOf(flashes), level: 'require', detail: [...flashes, ...words(['finding'], /vitreous h(a)?emorrh|shafer|tobacco dust/i)].map((b) => b.text).join(', '), blocks: ['close'] });
  }
  fc('FC-02', ['complaint', 'finding'], /metamorph|distort|central scotoma|wavy/i, { actions: [{ kind: 'open-workup', workup: 'DW-21' }] });
  fc('FC-03', ['finding'], /\brapd\b|marcus gunn|afferent pupil/i);
  fc('FC-05', ['finding', 'diagnosis'], /disc (o)?edema|papill(o)?edema|swollen disc|blurred disc margin|disc swelling/i, { level: 'urgent', actions: [{ kind: 'open-workup', workup: 'DW-27' }] });
  fc('FC-06', ['finding', 'diagnosis'], /\bcells\b|cells:|flare|keratic precip|\bkps?\b|inflammatory cells|uveitis|iritis|iridocyclitis/i, { actions: [{ kind: 'open-workup', workup: 'DW-08' }] });
  fc('FC-09', ['finding', 'diagnosis'], /hyph(a)?em/i, { actions: [{ kind: 'open-workup', workup: 'DW-32' }] });
  fc('FC-10', ['finding'], /hypopyon/i, { level: 'urgent' });
  fc('FC-11', ['finding'], /no (fundus |fundal )?(view|glow)|fundus not (seen|visible)|not visuali[sz]|media (opacity|haze)|no red reflex/i);
  fc('FC-12', ['finding', 'diagnosis'], /ulcer|infiltrat|keratitis/i, { actions: [{ kind: 'open-workup', workup: 'DW-11' }] });
  fc('FC-14', ['complaint', 'diagnosis', 'history'], /trauma|injur|hit by|blunt|penetrat|foreign body/i, { actions: [{ kind: 'open-workup', workup: 'DW-32' }] });
  fc('FC-15', ['complaint', 'diagnosis', 'history', 'finding'], /chemical|alkali|acid (injur|burn|fall)|lime|cement/i, { level: 'urgent' });
  fc('FC-16', ['finding', 'diagnosis'], /perforat|iris prolapse|seidel (positive|\+)/i, { level: 'urgent' });
  fc('FC-17', ['finding', 'diagnosis'], /endophthalm/i, { level: 'urgent', actions: [{ kind: 'open-workup', workup: 'DW-31' }] });
  const aac = words(['diagnosis', 'finding'], /acute (angle closure|congestive)|angle closure attack/i);
  const iopVeryHigh = SIDES.find((s) => (f.eyes[s].iop ?? 0) >= 40);
  if (aac.length || (iopVeryHigh && (narrow.length || pain.length || any(['complaint'], /halo|vomit|nausea/i)))) {
    add('FC-18', { eye: eyeOf(aac) ?? iopVeryHigh ?? null, level: 'urgent', detail: aac.length ? aac[0]!.text : `IOP ${iopVeryHigh} ${f.eyes[iopVeryHigh!].iop} mmHg with ${[...narrow, ...pain].map((b) => b.text).join(', ') || 'halos or vomiting'}`, actions: [{ kind: 'open-workup', workup: 'DW-07' }] });
  }
  fc('FC-19', ['finding', 'diagnosis'], /artery occlusion|\b[cb]rao\b|cherry.?red/i, { level: 'urgent', actions: [{ kind: 'open-workup', workup: 'DW-23' }] });
  fc('FC-20', ['complaint'], /water|epiphora|lacrimation|tearing/i, { actions: [{ kind: 'open-workup', workup: 'DW-30' }] });
  fc('FC-21', ['finding', 'diagnosis'], /acute dacryocyst/i, { level: 'urgent' });
  fc('FC-22', ['finding', 'diagnosis'], /third nerve|3rd nerve|\bcn ?iii\b|oculomotor (nerve )?palsy/i, { level: 'urgent' });
  if (!fc('FC-24', ['finding', 'diagnosis'], /necroti[sz]ing scleritis/i, { level: 'urgent' })) {
    const scl = words(['finding', 'diagnosis'], /scleritis|violaceous/i);
    if (scl.length && any(['finding'], /peripheral (ulcer|melt|thinning)|\bpuk\b/i)) add('FC-23', { eye: eyeOf(scl), level: 'urgent', detail: scl[0]!.text });
    else if (scl.length) add('FC-25', { eye: eyeOf(scl), detail: scl[0]!.text, actions: [{ kind: 'open-workup', workup: 'DW-10' }] });
  }
  fc('FC-27', ['finding', 'complaint'], /leu[ck]ocoria|white (pupil|reflex)|absent red reflex|abnormal red reflex|asymmetric red reflex|cat.?s eye/i, { level: 'urgent' });
  if (hasDx(/uveitis|iritis|iridocyclitis/i)) {
    for (const s of SIDES) {
      const now = f.eyes[s].bcva;
      const before = prevEyes?.[s].bcva;
      if (now != null && before != null && now - before >= 0.2) add('FC-32', { eye: s, detail: `Vision ${lmToSnellen(before)} to ${lmToSnellen(now)}` });
    }
  }
  if (age != null && age > 50) {
    const gca = words(['complaint'], /scalp|jaw claudication|jaw pain on chewing|temporal (tender|artery)/i);
    const newHeadache = words(['complaint'], /headache/i);
    const visual = words(['complaint'], /vision|blur|diplop|amaurosis|transient/i);
    if (gca.length || (newHeadache.length && visual.length)) add('FC-33', { level: 'urgent', detail: [...gca, ...newHeadache, ...visual].map((b) => b.text).join(', ') });
  }
  fc('FC-34', ['finding', 'diagnosis'], /(dislocat|sublux).*(anterior chamber|\bac\b)|anterior (lens )?dislocation/i, { level: 'urgent' });

  /* ---------------- red flags from the masters (all parts must be recorded) */
  for (const rf of ctx.redFlags) {
    if (out.some((s) => s.code === rf.code)) continue;
    const m = matchCondition(rf.when, f.bag);
    if (m.matched) {
      add(rf.code, { eye: m.eye, level: rf.type === 'Clinical rule' ? 'suggest' : 'urgent', clue: `${rf.when}: ${rf.clue}`, detail: null, diagnosis: null, advice: null, next: null });
    }
  }

  /* ---------------- family (M3, user 16 Dec 2026) */
  const REL_ORDER = ['F', 'M', 'Bro', 'Sis', 'Sib', 'S', 'D'];
  const ordered = (list: string[]) => [...new Set(list)].sort((a, b) => (REL_ORDER.indexOf(a) + 99) % 99 - (REL_ORDER.indexOf(b) + 99) % 99);
  const recorded = ordered(f.family.flatMap((x) => x.relatives));
  const named = (want: string[], skip: string[] = []) => {
    const have = recorded.filter((r) => want.includes(r) && !skip.includes(r));
    return have.length ? ` Relatives named in family history: ${have.join(', ')}.` : '';
  };
  for (const h of HEREDITARY) {
    const hit = dx(h.re);
    if (!hit.length || (h.childOnly && !child)) continue;
    const who = h.who;
    const sameIn = ordered(f.family.filter((x) => h.re.test(x.text) || (h.name === 'Myopia' && /refract/i.test(x.text))).flatMap((x) => x.relatives));
    add('SA-67', {
      extra: h.name,
      detail: `${hit[0]!.label}: ${h.why}.${sameIn.length ? ` Family history of the same: ${sameIn.join(', ')}.` : ''}${named(h.short, sameIn).replace('Relatives named', 'Other relatives named')}`,
      actions: [{ kind: 'add-advice', text: `Family eye check advised for ${who} (${h.name.toLowerCase()} can run in families).` }],
    });
  }
  const sugarBp = words(['history', 'diagnosis'], /diabet|\bdm\b|hypertens|blood pressure|\bhtn\b/i);
  if (sugarBp.length && (age == null || age >= 18)) {
    const what = sugarBp.some((b) => /diabet|\bdm\b/i.test(b.text)) && sugarBp.some((b) => /hypertens|blood pressure|\bhtn\b/i.test(b.text)) ? 'blood sugar and BP' : sugarBp.some((b) => /diabet|\bdm\b/i.test(b.text)) ? 'blood sugar' : 'BP';
    add('SA-68', {
      level: 'info',
      detail: `${sugarBp[0]!.text}.${named(['F', 'M', 'Bro', 'Sis', 'Sib', 'S', 'D'])}`,
      actions: [{ kind: 'add-advice', text: `Yearly ${what} check advised for parents, brothers, sisters and grown-up children.` }],
    });
  }
  for (const fam of f.family) {
    const close = fam.relatives.filter((r) => FIRST_DEGREE.has(r));
    if (!close.length) continue;
    const h = FAMILY_SCREEN.find((x) => x.re.test(fam.text));
    if (!h) continue;
    if (h.name === 'Glaucoma' && age != null && age >= 40) continue; // SA-27 covers it
    add('SA-69', { extra: h.name, detail: `${fam.text} in ${ordered(close).join(', ')}. Look for: ${h.check}.`, next: null });
  }

  /* ---------------- attention flags (user 16 Dec 2026): the doctor confirms, staff follow up */
  const flagOpen = (c: string) => (ctx.openFlags ?? []).includes(c);
  if (!flagOpen('ATN-01') && f.hasGlassesRx && !ctx.prev?.facts.hasGlassesRx && !any(['history'], /spectacle|glasses|\bspecs\b|\bpgp\b|contact lens/i)) {
    const high = SIDES.filter((s) => {
      const rx = f.eyes[s].rx;
      return rx && (Math.abs(rx.sph ?? 0) >= 6 || Math.abs(rx.cyl ?? 0) >= 3);
    });
    if (high.length) {
      const fmt = (s: EyeSide) => {
        const rx = f.eyes[s].rx!;
        return `${s} ${rx.sph != null ? fmtD(rx.sph) : 'plano'}${rx.cyl ? ` / ${fmtD(rx.cyl)}` : ''}`;
      };
      const note = `First glasses: ${high.map(fmt).join(', ')}`;
      add('SA-70', { detail: `${note}; no earlier glasses on record.`, actions: [{ kind: 'add-flag', code: 'ATN-01', note }] });
    }
  }
  if (!flagOpen('ATN-03') && hasDx(/cataract/i) && cataractSurgery.length) {
    const note = `${dx(/cataract/i)[0]!.label}; ${cataractSurgery[0]!.text}`;
    add('SA-71', { detail: note, actions: [{ kind: 'add-flag', code: 'ATN-03', note }] });
  }
  const fever = words(['complaint', 'history', 'diagnosis'], /fever|pyrexia|febrile/i);
  if (!flagOpen('ATN-08') && fever.length) {
    add('SA-72', { level: 'info', detail: fever[0]!.text, actions: [{ kind: 'add-flag', code: 'ATN-08', note: fever[0]!.text }] });
  }

  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

const LEVEL_ORDER: Record<AssistLevel, number> = { urgent: 0, require: 1, suggest: 2, info: 3 };

/** Diagnoses that run in families (SA-67): who to check, short forms of those relatives. */
const HEREDITARY: { name: string; re: RegExp; why: string; who: string; short: string[]; childOnly?: boolean }[] = [
  { name: 'Retinoblastoma', re: /retinoblastoma/i, why: 'can be inherited; siblings and children need early, repeated fundus checks', who: 'brothers, sisters and children (urgent), with genetic counselling', short: ['Bro', 'Sis', 'Sib', 'S', 'D'] },
  { name: 'Glaucoma', re: /glaucoma(?!.*(secondary|traumatic|steroid|lens|neovascular|uveitic))|ocular hypertension|\bpoag\b|\bpacg?\b|angle closure/i, why: 'brothers, sisters and children have several times the risk', who: 'brothers, sisters and children over 35, and parents', short: ['Bro', 'Sis', 'Sib', 'S', 'D', 'F', 'M'] },
  { name: 'Keratoconus', re: /keratoconus|ectasia/i, why: 'close relatives have a higher chance', who: 'brothers, sisters and children (topography)', short: ['Bro', 'Sis', 'Sib', 'S', 'D'] },
  { name: 'Retinal dystrophy', re: /retinitis pigmentosa|\brp\b|retinal dystroph|macular dystroph|stargardt|cone.?rod|best disease|choroideremia/i, why: 'inherited retinal disease', who: 'brothers, sisters, children and parents, with genetic counselling', short: ['Bro', 'Sis', 'Sib', 'S', 'D', 'F', 'M'] },
  { name: 'Congenital cataract or glaucoma', re: /congenital (cataract|glaucoma)|developmental cataract|buphthalmos|infantile glaucoma/i, why: 'can be inherited', who: 'brothers, sisters and future children (early red reflex check), with genetic counselling', short: ['Bro', 'Sis', 'Sib', 'S', 'D'] },
  { name: 'Myopia', re: /myopi/i, why: 'children of myopic parents and their siblings become myopic more often', who: 'brothers, sisters and children (yearly vision check)', short: ['Bro', 'Sis', 'Sib', 'S', 'D'], childOnly: true },
  { name: 'High myopia', re: /high myopi|pathological myopi|degenerative myopi/i, why: 'runs in families', who: 'children and brothers, sisters (yearly vision check)', short: ['Bro', 'Sis', 'Sib', 'S', 'D'] },
  { name: 'Squint or amblyopia', re: /squint|strabism|esotrop|exotrop|amblyopi|lazy eye/i, why: 'younger brothers and sisters are at higher risk', who: 'younger brothers and sisters (eye check before age 5)', short: ['Bro', 'Sis', 'Sib'] },
  { name: 'Colour vision defect', re: /colou?r (vision|blind)|daltonism|protan|deutan/i, why: 'passed through the mother to sons', who: 'brothers and sons (colour vision test)', short: ['Bro', 'S'] },
];

/** Family history of an eye disease in a close relative (SA-69): what to look for in this patient. */
const FAMILY_SCREEN: { name: string; re: RegExp; check: string }[] = [
  { name: 'Glaucoma', re: /glaucoma/i, check: 'IOP, disc and RNFL, gonioscopy; field if suspicious' },
  { name: 'Keratoconus', re: /keratoconus/i, check: 'K readings, topography, irregular astigmatism' },
  { name: 'Retinal detachment', re: /retinal detachment/i, check: 'dilated peripheral retina for lattice, holes' },
  { name: 'High refractive error', re: /refr?a?ct|myopi/i, check: 'cycloplegic refraction; axial length in children' },
  { name: 'Night blindness', re: /night blind/i, check: 'fundus for pigment, fields; ERG if suspicious' },
  { name: 'Colour blindness', re: /colou?r blind/i, check: 'colour vision test (Ishihara)' },
  { name: 'Squint', re: /squint/i, check: 'cover test, cycloplegic refraction, vision each eye' },
  { name: 'Early cataract', re: /cataract/i, check: 'lens exam with dilated pupil' },
];

/** Finding words that usually go with a diagnosis (SA-63). */
const FINDING_DX: [RegExp, string][] = [
  [/pterygium/i, 'Pterygium'],
  [/chalaz/i, 'Chalazion'],
  [/pseudo.?exfol/i, 'Pseudoexfoliation'],
  [/drusen/i, 'Age related macular degeneration'],
  [/microaneurysm|dot.?blot|neovasc.*(disc|elsewhere)|\bnv[de]\b/i, 'Diabetic retinopathy'],
  [/keratoconus|munson|vogt.?s? striae|fleischer/i, 'Keratoconus'],
];

function clean(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.trim();
  return t === '—' || t === '-' ? null : t;
}

/** Strength in the masters -> how loud the item is on screen. */
function levelOf(strength: string | null | undefined, kind: Suggestion['kind']): AssistLevel {
  const s = (strength ?? '').toLowerCase();
  if (/emergency/.test(s)) return 'urgent';
  if (/block|require/.test(s)) return 'require';
  if (/alert/.test(s)) return kind === 'flag' ? 'urgent' : 'require';
  if (/display|auto-calc|design/.test(s)) return 'info';
  return 'suggest';
}

/** Items still waiting for the doctor that hold a step (closing the visit, printing glasses). */
export function openBlockers(list: Suggestion[], decided: Set<string>, step: 'glasses' | 'close'): Suggestion[] {
  return list.filter((s) => s.blocks.includes(step) && !decided.has(s.key));
}
