/**
 * Diagnosis workups (DW-01..36) and grading scales (GR-01..54), M3.
 *
 * The workups and their items live in the OPH masters ("Diagnosis workups", "Workup items");
 * the scales and their criteria in "Grading help". This file says which workup a diagnosis
 * opens (from its words), which scales go with a diagnosis, and how a result value's unit and
 * usual range are read from the item text ("HbA1c (%; under 5.7 normal ...)").
 */

/** Workup that a diagnosis opens, by the words of the diagnosis. Checked in this order. */
export const WORKUP_MATCH: [string, RegExp][] = [
  ['DW-07', /acute (angle closure|congestive|pacg)|angle closure attack/i],
  ['DW-06', /angle closure|\bpac[gs]?\b|narrow angle|occludable/i],
  ['DW-05', /^(?!.*angle closure).*(glaucoma|ocular hypertension|\bpoag\b|\bntg\b|\bohts?\b)/i],
  ['DW-02', /diabetic retinopath|\bn?pdr\b|\bdr\b/i],
  ['DW-03', /macular (o)?edema|\bdme\b|\bcsme\b/i],
  ['DW-01', /^(?!.*retinopath)(?!.*macul).*(diabet|\bdm\b|\bt[12]dm\b)/i],
  ['DW-04', /hypertensive retinopath/i],
  ['DW-08', /anterior uveitis|iritis|iridocyclitis/i],
  ['DW-09', /intermediate uveitis|posterior uveitis|panuveitis|pars planitis|choroiditis|vitritis|retinal vasculitis/i],
  ['DW-10', /scleritis/i],
  ['DW-12', /herpe|zoster|dendritic/i],
  ['DW-11', /^(?!.*(herpe|zoster|dendritic)).*(corneal ulcer|keratitis|corneal infiltrat|acanthamoeba)/i],
  ['DW-13', /keratoconus|corneal ectasia/i],
  ['DW-14', /dry eye|\bkcs\b|sicca|meibomian|\bmgd\b|tear film/i],
  ['DW-15', /allergic conj|vernal|\bvkc\b|atopic kerato|spring catarrh/i],
  ['DW-17', /(congenital|paediatric|pediatric|developmental|childhood) cataract/i],
  ['DW-16', /^(?!.*(congenital|paediatric|pediatric|developmental|childhood)).*(cataract|nuclear sclerosis)/i],
  ['DW-19', /amblyop|lazy eye/i],
  ['DW-20', /squint|strabism|tropia\b|esotropia|exotropia|hypertropia/i],
  ['DW-21', /macular degeneration|\bar?md\b|choroidal neovasc|\bcnvm?\b/i],
  ['DW-22', /vein occlusion|\b[cbh]rvo\b/i],
  ['DW-23', /artery occlusion|\b[cb]rao\b/i],
  ['DW-24', /retinal detachment|\br?rd\b|retinal (break|tear)/i],
  ['DW-25', /central serous|\bcscr?\b/i],
  ['DW-26', /optic neuritis|retrobulbar neuritis/i],
  ['DW-27', /papill(o)?edema|disc (o)?edema/i],
  ['DW-28', /thyroid eye|dysthyroid|graves|\bted\b/i],
  ['DW-29', /ptosis/i],
  ['DW-30', /dacryocyst|nasolacrimal|\bnldo?\b|lacrimal (block|obstruct)|epiphora/i],
  ['DW-31', /endophthalm/i],
  ['DW-32', /trauma|injur|foreign body|chemical burn|globe (rupture|perforation)/i],
  ['DW-33', /retinopathy of prematurity|\brop\b/i],
  ['DW-34', /^(?!.*(allergic|vernal|atopic)).*conjunctivitis/i],
  ['DW-35', /pterygium/i],
  ['DW-36', /hydroxychloroquine|\bhcqs?\b/i],
];

/** Myopia opens the child myopia workup only under 18 years. */
const CHILD_MYOPIA = /myopi/i;

/** Workups a diagnosis label opens (usually one). */
export function workupsForDiagnosis(label: string, age: number | null): string[] {
  const out: string[] = [];
  for (const [code, re] of WORKUP_MATCH) if (re.test(label) && !out.includes(code)) out.push(code);
  if (CHILD_MYOPIA.test(label) && age != null && age < 18) out.push('DW-18');
  return out;
}

/** Scales for diagnoses that have no workup, or extra scales beside the workup's own links. */
const EXTRA_SCALES: [RegExp, string[]][] = [
  [/myopi/i, ['GR-16', 'GR-17', 'GR-18', 'GR-19']],
  [/staphyloma/i, ['GR-20']],
  [/blephar/i, ['GR-28']],
  [/meibomian|\bmgd\b/i, ['GR-27']],
  [/corneal (opacity|scar)|nebula|macula corneae|leu[ck]oma/i, ['GR-34']],
  [/fuchs/i, ['GR-31']],
  [/chemical/i, ['GR-33']],
  [/macular hole|epiretinal|\berm\b|vitreomacular|\bvmt\b/i, ['GR-11']],
  [/retinitis pigmentosa/i, ['GR-13']],
  [/retinoblastoma/i, ['GR-14']],
  [/cataract/i, ['GR-39', 'GR-40']],
  [/uveitis|iritis|iridocyclitis/i, ['GR-41', 'GR-42', 'GR-43', 'GR-44', 'GR-45']],
];

/** GR scale codes named in a workup's "Links" text ("GR-01, GR-03, SA-32"). */
export function scalesInLinks(links: string | null | undefined): string[] {
  return [...new Set([...(links ?? '').matchAll(/GR-\d{2}/g)].map((m) => m[0]))];
}

/** Scales offered on a diagnosis line: the scales of its workups, then extra ones by its words. */
export function scalesForDiagnosis(label: string, age: number | null, workupLinks: Record<string, string | null>): string[] {
  const out: string[] = [];
  for (const dw of workupsForDiagnosis(label, age)) for (const g of scalesInLinks(workupLinks[dw])) if (!out.includes(g)) out.push(g);
  for (const [re, gs] of EXTRA_SCALES) if (re.test(label)) for (const g of gs) if (!out.includes(g)) out.push(g);
  return out;
}

/* ------------------------------------------------------------------ result values */

export interface ValueSpec {
  /** "HbA1c" */
  name: string;
  /** "%", "mg/dL", "µm" or null */
  unit: string | null;
  /** The usual range as written in the masters, shown beside the box. */
  rangeText: string | null;
  /** Lowest and highest usual value when the text gives numbers. */
  low: number | null;
  high: number | null;
  /** Pick-one answers when the text lists words ("yes / no", "none / intraretinal / subretinal"). */
  choices: string[] | null;
  /** true: one value per eye (RE and LE); false: one value for the patient (blood tests, BP). */
  perEye: boolean;
  /** Typed as text (e.g. "120/80", "organism and sensitivity"), not a single number. */
  textual: boolean;
}

/** Values that belong to the patient rather than to one eye. */
const SYSTEMIC =
  /hba1c|\bfbs\b|\bppbs\b|\brbs\b|blood|urine|serum|creatinine|egfr|cholesterol|\bldl\b|\bbp\b|\besr\b|\bcrp\b|vdrl|tpha|mantoux|igra|quantiferon|chest x-ray|\bace\b|hla|\bana\b|sacroiliac|toxoplasma|\bhiv\b|\brf\b|anti-ccp|anca|\btsh\b|\bft4\b|trab|torch|\bga\b|birth weight|\bpma\b|\bbmi\b|opening pressure|dose per kg|years of use|duration|onset|carotid|mri|aqp4|\bmog\b|gram stain|koh|culture|previous treatment|injections given|myopia control method/i;

/** Read an item such as "IOP (mmHg; 10-21) with time" or "Centre involved (yes / no)". */
export function parseValueSpec(item: string): ValueSpec {
  const m = /^(.*?)\s*\(([^)]*)\)\s*(.*)$/.exec(item);
  const name = (m ? `${m[1]}${m[3] ? ` ${m[3]}` : ''}` : item).trim();
  const inner = m ? m[2]!.trim() : '';
  let unit: string | null = null;
  let rangeText: string | null = null;
  let choices: string[] | null = null;
  if (inner) {
    const [first, ...rest] = inner.split(';').map((s) => s.trim());
    const words = first!.split('/').map((s) => s.trim()).filter(Boolean);
    const looksLikeUnit = /^(%|mmhg|mg\/dl|mg\/l|µm|um|microns|mm|d|db|dB|years?|hours?|seconds?|weeks?|g|iu\/l|miu\/l|u\/l|mm\/hr|pd|cells\/mm2|ml\/min\/1\.73 m2|mg\/g|mg\/kg\/day|cm water|disc areas|clock hours|log units|seconds of arc|mm in 5 min)/i;
    if (words.length >= 2 && !/\d/.test(first!) && !looksLikeUnit.test(first!)) {
      choices = words.map((w) => w.replace(/\s+and\s+.*$/, ''));
    } else if (looksLikeUnit.test(first!) || rest.length) {
      unit = first!;
      rangeText = rest.join('; ') || null;
    } else {
      rangeText = first!;
    }
    if (!choices && rangeText && /^[a-z ]+( \/ [a-z0-9+ ]+)+$/i.test(rangeText) && !/\d-\d/.test(rangeText)) {
      choices = rangeText.split('/').map((s) => s.trim());
    }
  }
  const [low, high] = rangeOf(rangeText ?? (unit && /\d/.test(unit) ? unit : ''));
  const textual = /\bbp\b|organism|result|sensitivity|dates|titre|method|treatment|x-ray|grade\b|stage\b|zone|score\b|size \(mm x mm\)|mm x mm|K1, K2|each eye/i.test(item) && !(low != null || high != null);
  const perEye = !SYSTEMIC.test(name);
  return { name, unit, rangeText, low, high, choices, perEye, textual: textual && !choices };
}

/**
 * Usual range from text such as "10-21", "about 80-110", "under 140", "90+ normal, under 60
 * reduced", "13+ symptomatic", "5 or less". Returns [low, high]; either can be null.
 */
export function rangeOf(text: string): [number | null, number | null] {
  const t = text.toLowerCase();
  const first = t.split(',')[0]!;
  let m = /(-?\d+(?:\.\d+)?)\s*(?:-|to)\s*(-?\d+(?:\.\d+)?)/.exec(first);
  if (m) return [Number(m[1]), Number(m[2])];
  m = /(?:under|below|less than|<)\s*(\d+(?:\.\d+)?)/.exec(first);
  if (m) {
    // "under 10 abnormal" means 10 is the lowest usual value
    if (/abnormal|reduced|severe|low/.test(first)) return [Number(m[1]), null];
    return [null, Number(m[1])];
  }
  m = /(\d+(?:\.\d+)?)\s*(?:or less|or below)/.exec(first);
  if (m) return [null, Number(m[1])];
  m = /(\d+(?:\.\d+)?)\s*(?:\+|or more)\s*(\w+)?/.exec(first);
  if (m) {
    if (/normal|safe/.test(m[2] ?? '')) return [Number(m[1]), null];
    return [null, Number(m[1])];
  }
  return [null, null];
}

/** Is a typed value outside the usual range? null when there is no range to compare with. */
export function outOfRange(spec: Pick<ValueSpec, 'low' | 'high'>, value: number | null): boolean | null {
  if (value == null || (spec.low == null && spec.high == null)) return null;
  if (spec.low != null && value < spec.low) return true;
  if (spec.high != null && value > spec.high) return true;
  return false;
}

/** Item type from its code: DW-05-S01 symptom, -G sign, -I test to order, -V result value. */
export function workupItemType(code: string): 'S' | 'G' | 'I' | 'V' | null {
  const m = /-(S|G|I|V)\d+$/.exec(code);
  return (m?.[1] as 'S' | 'G' | 'I' | 'V') ?? null;
}

/** ADV-04 follow-up option for words such as "3 to 6 months", "1 month", "yearly". */
export function followUpOption(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase();
  if (!t) return null;
  if (/same day|today/.test(t)) return 'ADV-04-002';
  const m = /(\d+)\s*(?:to\s*\d+\s*)?(day|week|month|year)/.exec(t);
  if (m) {
    const n = Number(m[1]);
    const u = m[2];
    if (u === 'day') return n <= 1 ? 'ADV-04-002' : n <= 3 ? 'ADV-04-003' : 'ADV-04-004';
    if (u === 'week') return n <= 1 ? 'ADV-04-004' : n <= 2 ? 'ADV-04-005' : 'ADV-04-006';
    if (u === 'month') return n <= 1 ? 'ADV-04-006' : n <= 3 ? 'ADV-04-007' : n <= 6 ? 'ADV-04-008' : 'ADV-04-009';
    if (u === 'year') return 'ADV-04-009';
  }
  if (/yearly|annual/.test(t)) return 'ADV-04-009';
  return null;
}

/** Days after the visit for a follow-up option (for "follow-up overdue"). */
export const FOLLOW_UP_DAYS: Record<string, number> = {
  'ADV-04-002': 1,
  'ADV-04-003': 3,
  'ADV-04-004': 7,
  'ADV-04-005': 14,
  'ADV-04-006': 30,
  'ADV-04-007': 91,
  'ADV-04-008': 182,
  'ADV-04-009': 365,
  'ADV-04-011': 15,
  'ADV-04-012': 61,
  'ADV-04-013': 730,
};
