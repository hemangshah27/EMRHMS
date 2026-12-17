/**
 * Medicines (prescription) line, rebuilt on the user's request of 17 Dec 2026: "selected eye drops are not
 * for oral use; 111 means one drop 3 times, similarly 010, 1111, 1hr, 2hr ... short forms in entry should be
 * understood by that box", "preselected medicine standard dose", "company names may differ but based on
 * contents it will become clear", "find ways to minimise error, applying proper logics, quick and wholesome".
 *
 * The concept (how each box reads, records and checks) is fixed here in CORE; only the values change by
 * specialty (the clinic's saved standards). Everything here is pure, so the screen, the prints and the
 * server read a line the same way.
 *
 * A line is stored as observations of the RX section:
 *   RX-01 medicine (option code, or typed text) with the eye (RE / LE / BE) on it
 *   RX-03 form (option code, e.g. RX-03-001 Eye drop)
 *   RX-02 dose: num = how many, unit = the form's unit word (drop, tablet, ml ...); old visits: an option code
 *   RX-09 how often: text = the short form as cleaned up (1-1-1, 2hr, 6x, bd, 6>1/7d); old visits: an option code
 *   RX-05 for how long: num + unit option (Day, Week, Month) or Continue / Till next visit
 *   RX-07 instructions: option codes (food timing for medicines taken by mouth, any other note)
 */

/* ------------------------------------------------------------------ forms */

export type MedicineSite = 'eye' | 'ear' | 'nose' | 'mouth' | 'skin' | 'inhaled' | 'injection';

export interface MedicineForm {
  /** RX-03 option code */
  code: string;
  name: string;
  site: MedicineSite;
  /** Unit word for one dose (singular, plural). null: "apply", no number. */
  unit: [string, string] | null;
  /** Wheel step for the dose (½ tablet, 2.5 ml). */
  step: number;
  /** Usual single dose when nothing else is known. */
  dose: number;
  /** RE / LE / BE box. */
  eye: boolean;
  /** Before / after food box. */
  food: boolean;
  /** Ready How often values for this form, in order (wheel and pick list; user's NetraClinix dosage list, 17 Dec 2026). */
  ready: string[];
}

/**
 * Forms and how each one behaves (CORE "Medicine forms", MFM). Kept equal to the masters by
 * masters/test/in-step.test.ts. RX-03-001 "Drop" is the eye drop (nasal and ear drops have their own codes).
 */
export const MEDICINE_FORMS: MedicineForm[] = [
  { code: 'RX-03-001', name: 'Eye drop', site: 'eye', unit: ['drop', 'drops'], step: 1, dose: 1, eye: true, food: false, ready: ['1-1-1', '1-1-1-1', 'bd', 'od', 'hs', '6x', '2hr', '1hr', '6>1/7d', '4>1/7d', '4>1/3d', 'sos'] },
  { code: 'RX-03-015', name: 'Eye ointment', site: 'eye', unit: null, step: 1, dose: 1, eye: true, food: false, ready: ['hs', 'bd', '1-1-1', 'od', 'sos'] },
  { code: 'RX-03-016', name: 'Eye gel', site: 'eye', unit: ['drop', 'drops'], step: 1, dose: 1, eye: true, food: false, ready: ['1-1-1', '1-1-1-1', 'bd', 'hs'] },
  { code: 'RX-03-003', name: 'Tablet', site: 'mouth', unit: ['tablet', 'tablets'], step: 0.5, dose: 1, eye: false, food: true, ready: ['1-0-1', '1-1-1', '0-0-1', '1-0-0', '½-0-½', '½-½-½', '2-0-0', 'sos', 'alt'] },
  { code: 'RX-03-006', name: 'Capsule', site: 'mouth', unit: ['capsule', 'capsules'], step: 1, dose: 1, eye: false, food: true, ready: ['1-0-1', '1-1-1', '0-0-1', '1-0-0', '½-0-½', '½-½-½', '2-0-0', 'sos', 'alt'] },
  { code: 'RX-03-004', name: 'Syrup', site: 'mouth', unit: ['teaspoon', 'teaspoons'], step: 0.5, dose: 1, eye: false, food: true, ready: ['1-0-1', '1-1-1', '½-0-½', '½-½-½', '2-0-2', '2-2-2', 'sos'] },
  { code: 'RX-03-011', name: 'Liquid (oral)', site: 'mouth', unit: ['teaspoon', 'teaspoons'], step: 0.5, dose: 1, eye: false, food: true, ready: ['1-0-1', '1-1-1', '½-0-½', '½-½-½', '2-0-2', '2-2-2', 'sos'] },
  { code: 'RX-03-022', name: 'Oral drops', site: 'mouth', unit: ['drop', 'drops'], step: 1, dose: 2, eye: false, food: true, ready: ['2-0-0', '1-1-1', 'od', 'bd'] },
  { code: 'RX-03-009', name: 'Granules', site: 'mouth', unit: ['sachet', 'sachets'], step: 1, dose: 1, eye: false, food: true, ready: ['od', 'bd', 'hs'] },
  { code: 'RX-03-021', name: 'Powder / sachet', site: 'mouth', unit: ['sachet', 'sachets'], step: 1, dose: 1, eye: false, food: true, ready: ['od', 'bd', 'hs'] },
  { code: 'RX-03-002', name: 'Ointment', site: 'skin', unit: null, step: 1, dose: 1, eye: false, food: false, ready: ['bd', '1-1-1', 'hs', 'od', 'sos'] },
  { code: 'RX-03-007', name: 'Gel', site: 'skin', unit: null, step: 1, dose: 1, eye: false, food: false, ready: ['bd', '1-1-1', 'hs', 'od', 'sos'] },
  { code: 'RX-03-017', name: 'Cream', site: 'skin', unit: null, step: 1, dose: 1, eye: false, food: false, ready: ['bd', '1-1-1', 'hs', 'od', 'sos'] },
  { code: 'RX-03-018', name: 'Lotion', site: 'skin', unit: null, step: 1, dose: 1, eye: false, food: false, ready: ['bd', '1-1-1', 'hs', 'od', 'sos'] },
  { code: 'RX-03-010', name: 'Oil', site: 'skin', unit: null, step: 1, dose: 1, eye: false, food: false, ready: ['bd', '1-1-1', 'hs', 'od', 'sos'] },
  { code: 'RX-03-012', name: 'Nasal drop', site: 'nose', unit: ['drop', 'drops'], step: 1, dose: 2, eye: false, food: false, ready: ['1-1-1', 'bd', 'od', 'sos'] },
  { code: 'RX-03-020', name: 'Nasal spray', site: 'nose', unit: ['spray', 'sprays'], step: 1, dose: 1, eye: false, food: false, ready: ['1-1-1', 'bd', 'od', 'sos'] },
  { code: 'RX-03-014', name: 'Ear drop', site: 'ear', unit: ['drop', 'drops'], step: 1, dose: 2, eye: false, food: false, ready: ['1-1-1', '1-1-1-1', 'bd', '4-4-0'] },
  { code: 'RX-03-019', name: 'Inhaler', site: 'inhaled', unit: ['puff', 'puffs'], step: 1, dose: 2, eye: false, food: false, ready: ['bd', 'sos', '2-0-2'] },
  { code: 'RX-03-008', name: 'Injection', site: 'injection', unit: ['injection', 'injections'], step: 1, dose: 1, eye: false, food: false, ready: ['stat', 'od', 'bd', 'wk'] },
];

export const formOf = (code: string | null | undefined): MedicineForm | null => MEDICINE_FORMS.find((f) => f.code === code) ?? null;

/** Guess the form from a medicine's name (EYE DROP, TAB, SYP ...) for a medicine that has none saved yet. */
export function guessForm(name: string): string | null {
  const s = ` ${name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ')} `;
  const rules: [RegExp, string][] = [
    [/ EYE OINT| E OINT| OPHTHALMIC OINT/, 'RX-03-015'],
    [/ EYE GEL/, 'RX-03-016'],
    [/ EYE DROPS?| E D | EYE SOL| OPHTHALMIC/, 'RX-03-001'],
    [/ EAR DROPS?/, 'RX-03-014'],
    [/ NASAL SPRAY/, 'RX-03-020'],
    [/ NASAL DROPS?| NOSE DROPS?/, 'RX-03-012'],
    [/ TAB | TABS | TABLETS? /, 'RX-03-003'],
    [/ CAP | CAPS | CAPSULES? /, 'RX-03-006'],
    [/ SYP | SYRUP | SUSP /, 'RX-03-004'],
    [/ INJ | INJECTION | VIAL | AMP /, 'RX-03-008'],
    [/ SACHET | GRANULES /, 'RX-03-009'],
    [/ INHALER | ROTACAP/, 'RX-03-019'],
    [/ CREAM /, 'RX-03-017'],
    [/ LOTION /, 'RX-03-018'],
    [/ OINT /, 'RX-03-002'],
    [/ GEL /, 'RX-03-007'],
    [/ DROPS? /, 'RX-03-001'],
  ];
  for (const [re, code] of rules) if (re.test(s)) return code;
  return null;
}

/* ------------------------------------------------------------------ how often */

/**
 * Word short forms for the How often box (CORE "Dose short forms", SHF). Kept equal to the masters by
 * masters/test/in-step.test.ts. Number patterns (111, 1-0-1, 2hr, 6x, 6>1/7d) are read by parseOften.
 */
export const SHORT_FORMS: { code: string; typed: string[]; meaning: string; perDay: number | null; every?: 'alternate' | 'week' | 'twice-week' | 'once' | 'sos' | 'night' | 'morning' }[] = [
  { code: 'SHF-01', typed: ['od', 'qd', '1x'], meaning: 'once a day', perDay: 1 },
  { code: 'SHF-02', typed: ['bd', 'bid'], meaning: '2 times a day', perDay: 2 },
  { code: 'SHF-03', typed: ['tds', 'tid'], meaning: '3 times a day', perDay: 3 },
  { code: 'SHF-04', typed: ['qid', 'qds'], meaning: '4 times a day', perDay: 4 },
  { code: 'SHF-05', typed: ['hs', 'nocte', 'night'], meaning: 'at night', perDay: 1, every: 'night' },
  { code: 'SHF-06', typed: ['mane', 'morning'], meaning: 'in the morning', perDay: 1, every: 'morning' },
  { code: 'SHF-07', typed: ['sos', 'prn'], meaning: 'when needed', perDay: null, every: 'sos' },
  { code: 'SHF-08', typed: ['stat', 'once'], meaning: 'once only', perDay: null, every: 'once' },
  { code: 'SHF-09', typed: ['alt', 'ad', 'eod'], meaning: 'on alternate days', perDay: 1, every: 'alternate' },
  { code: 'SHF-10', typed: ['wk', 'weekly'], meaning: 'once a week', perDay: null, every: 'week' },
  { code: 'SHF-11', typed: ['2wk', 'biw'], meaning: 'twice a week', perDay: null, every: 'twice-week' },
];

/** Times of the day for slot patterns (1-0-1 = morning and night). */
const SLOT_NAMES: Record<number, string[]> = {
  2: ['in the morning', 'at night'],
  3: ['in the morning', 'in the afternoon', 'at night'],
  4: ['in the morning', 'in the afternoon', 'in the evening', 'at night'],
};

/** Hours a patient is awake, for "every 2 hours" (about 8 a day). */
export const WAKING_HOURS = 16;

export interface Often {
  /** cleaned-up short form to store (RX-09 text) */
  short: string;
  kind: 'slots' | 'hours' | 'times' | 'word' | 'taper';
  /** doses a day (null: when needed, once only, weekly) */
  perDay: number | null;
  /** slots: dose at each time of day, e.g. [1, 0, 1] */
  slots?: number[];
  /** hours between doses */
  hours?: number;
  /** taper: times a day at each step, and the days of each step */
  taper?: { steps: number[]; days: number };
  /** the dose number the short form itself gives (111 = 1 each time), when it is the same at every time */
  dose?: number | null;
  /** word short form */
  word?: (typeof SHORT_FORMS)[number];
}

const num = (s: string) => (s === '½' || s === 'h' ? 0.5 : Number(s));

/**
 * Read what was typed in the How often box. Returns null for empty, or { error } when it cannot be read.
 *   111, 1-1-1, 1.1.1, 1 1 1  slots in the day (2 to 4 slots; 5 or more = that many times a day)
 *   2-0-1, ½-0-½              a different dose at each time
 *   1hr, 2h, q2h, 30min       every so many hours (minutes) while awake
 *   6x, x6, 6 times           times a day
 *   od bd tds qid hs sos stat alt wk 2wk   word short forms (SHORT_FORMS)
 *   6>1/7d, 4>1/1w            taper: 6 times a day, one less every 7 days, down to 1
 *   6,4,2/7d                  taper with the steps written out
 */
export function parseOften(raw: string | null | undefined): Often | { error: string } | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  // taper
  let m = /^(\d{1,2})\s*>\s*(\d{1,2})\s*\/\s*(\d{1,3})\s*(d|w)$/.exec(s);
  if (m) {
    const from = Number(m[1]);
    const to = Number(m[2]);
    const days = Number(m[3]) * (m[4] === 'w' ? 7 : 1);
    if (from <= to || to < 1 || from > 12 || !days) return { error: 'Taper: from more to fewer times a day, e.g. 6>1/7d' };
    const steps = Array.from({ length: from - to + 1 }, (_, i) => from - i);
    return { short: `${from}>${to}/${m[3]}${m[4]}`, kind: 'taper', perDay: from, taper: { steps, days } };
  }
  m = /^(\d{1,2}(?:\s*,\s*\d{1,2})+)\s*\/\s*(\d{1,3})\s*(d|w)$/.exec(s);
  if (m) {
    const steps = m[1]!.split(',').map((x) => Number(x.trim()));
    const days = Number(m[2]) * (m[3] === 'w' ? 7 : 1);
    if (steps.some((x) => x < 1 || x > 12) || !days) return { error: 'Taper steps: times a day from 1 to 12, e.g. 6,4,2/7d' };
    return { short: `${steps.join(',')}/${m[2]}${m[3]}`, kind: 'taper', perDay: steps[0]!, taper: { steps, days } };
  }
  // every so many hours / minutes
  m = /^(?:q\s*)?(\d{1,2}(?:\.\d)?|½)\s*(h|hr|hrs|hour|hours|hrly|hourly)$/.exec(s) ?? /^q\s*(\d{1,2})\s*h?$/.exec(s);
  if (m) {
    const h = num(m[1]!);
    if (!(h > 0) || h > 24) return { error: 'Every 1 to 24 hours, e.g. 2hr' };
    return { short: `${h}hr`, kind: 'hours', perDay: Math.max(1, Math.round(WAKING_HOURS / h)), hours: h };
  }
  m = /^(\d{1,3})\s*(m|min|mins|minutes?)$/.exec(s);
  if (m) {
    const min = Number(m[1]);
    if (min < 5 || min > 240) return { error: 'Every 5 to 240 minutes, e.g. 30min' };
    return { short: `${min}min`, kind: 'hours', perDay: Math.round((WAKING_HOURS * 60) / min), hours: min / 60 };
  }
  // times a day
  m = /^(\d{1,2})\s*(?:x|times?|t)$/.exec(s) ?? /^x\s*(\d{1,2})$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    if (n < 1 || n > 24) return { error: '1 to 24 times a day' };
    if (n === 1) return { short: 'od', kind: 'word', perDay: 1, word: SHORT_FORMS[0] };
    return { short: `${n}x`, kind: 'times', perDay: n };
  }
  // words
  const w = SHORT_FORMS.find((f) => f.typed.includes(s));
  if (w) return { short: w.typed[0]!, kind: 'word', perDay: w.perDay, word: w };
  // slots: 111, 1-0-1, 1.0.1, 1 0 1, ½-0-½
  const parts = /^[\d½h](?:[-.\s/]?[\d½h]){1,7}$/.test(s) ? s.replace(/[-.\s/]/g, '').split('') : null;
  if (parts && parts.length >= 2) {
    const slots = parts.map(num);
    if (slots.some((x) => !Number.isFinite(x))) return { error: 'Use digits for each time of day, e.g. 1-0-1' };
    const used = slots.filter((x) => x > 0);
    if (!used.length) return { error: 'At least one time of day needs a dose' };
    const same = used.every((x) => x === used[0]);
    const short = slots.map((x) => (x === 0.5 ? '½' : String(x))).join('-');
    // 5 or more slots (111111): that many times a day, only the count matters (see rxSentence)
    return { short, kind: 'slots', perDay: used.length, slots, dose: same ? used[0]! : null };
  }
  return { error: 'Not understood. Try 111, 1-0-1, 2hr, 6x, bd, hs, sos or 6>1/7d' };
}

export const isOften = (o: ReturnType<typeof parseOften>): o is Often => !!o && !('error' in o);

/** Values offered by the mouse wheel on the How often box when the form is not known, in order. */
export const OFTEN_WHEEL = ['od', 'bd', 'tds', 'qid', '5x', '6x', '8x', '2hr', '1hr', 'hs', 'sos', 'alt'];

/* ------------------------------------------------------------------ for how long */

/** RX-05 unit options */
export const DURATION_UNITS = { day: 'RX-05-001', week: 'RX-05-002', month: 'RX-05-003', continue: 'RX-05-004', nextVisit: 'RX-05-005' } as const;
const DUR_WORD: Record<string, [string, string]> = {
  'RX-05-001': ['day', 'days'],
  'RX-05-002': ['week', 'weeks'],
  'RX-05-003': ['month', 'months'],
};
const DUR_DAYS: Record<string, number> = { 'RX-05-001': 1, 'RX-05-002': 7, 'RX-05-003': 30 };

export interface Duration {
  num: string | null;
  code: string;
}

/**
 * Read the For box: 5 (days, or the unit given), 5d, 2w, 1m, 3 months, c / cont (continue), tnv / nv (till
 * next visit). Returns null for empty, or { error }.
 */
export function parseDuration(raw: string | null | undefined, defaultUnit: string = DURATION_UNITS.day): Duration | { error: string } | null {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(c|cont|continue|contd|long ?term|lt)$/.test(s)) return { num: null, code: DURATION_UNITS.continue };
  if (/^(tnv|nv|till next visit|next visit|tfu)$/.test(s)) return { num: null, code: DURATION_UNITS.nextVisit };
  const m = /^(\d{1,3})\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mon|month|months)?$/.exec(s);
  if (!m) return { error: 'Not understood. Try 5d, 2w, 1m, c (continue) or tnv (till next visit)' };
  const n = Number(m[1]);
  if (!n) return { error: 'Give a number above 0' };
  const u = m[2] ? (m[2].startsWith('d') ? DURATION_UNITS.day : m[2].startsWith('w') ? DURATION_UNITS.week : DURATION_UNITS.month) : defaultUnit;
  return { num: String(n), code: u };
}

export const isDuration = (d: ReturnType<typeof parseDuration>): d is Duration => !!d && !('error' in d);

/** Short text for a saved duration (5d, 2w, 1m, c, tnv), to show in the For box. */
export function durationShort(d: { num?: string | null; code?: string | null } | null | undefined): string {
  if (!d?.code) return d?.num ?? '';
  if (d.code === DURATION_UNITS.continue) return 'c';
  if (d.code === DURATION_UNITS.nextVisit) return 'tnv';
  const u = d.code === DURATION_UNITS.week ? 'w' : d.code === DURATION_UNITS.month ? 'm' : 'd';
  return d.num ? `${d.num}${u}` : '';
}

export function durationDays(d: { num?: string | null; code?: string | null } | null | undefined): number | null {
  if (!d?.code || !d.num || !DUR_DAYS[d.code]) return null;
  return Number(d.num) * DUR_DAYS[d.code]!;
}

export function durationText(d: { num?: string | null; code?: string | null } | null | undefined): string {
  if (!d?.code) return '';
  if (d.code === DURATION_UNITS.continue) return 'continue';
  if (d.code === DURATION_UNITS.nextVisit) return 'till next visit';
  const w = DUR_WORD[d.code];
  if (!w || !d.num) return '';
  return `for ${d.num} ${Number(d.num) === 1 ? w[0] : w[1]}`;
}

/* ------------------------------------------------------------------ the sentence */

const fmtN = (n: number) => (n === 0.5 ? '½' : Number.isInteger(n) ? String(n) : String(n).replace(/\.5$/, '½'));
const unitWord = (f: MedicineForm | null, n: number) => (f?.unit ? (n > 1 ? f.unit[1] : f.unit[0]) : '');
const doseWords = (f: MedicineForm | null, n: number | null) => (!f?.unit ? 'apply' : n == null ? '' : `${fmtN(n)} ${unitWord(f, n)}`);
const timesWord = (n: number) => (n === 1 ? 'once a day' : `${n} times a day`);

const EYE_WORDS: Record<string, string> = { RE: 'in right eye', LE: 'in left eye', BE: 'in both eyes' };

/** What one medicine line says, in plain words (English); prints turn it into Hindi / Gujarati with translateDose. */
export function rxSentence(line: { form?: string | null; dose?: number | null; often?: string | null; eye?: string | null; duration?: { num?: string | null; code?: string | null } | null }): string {
  const f = formOf(line.form);
  const o = parseOften(line.often);
  const dose = line.dose ?? null;
  // dose, then the eye, then how often, then for how long: "1 drop in left eye 3 times a day for 1 month"
  let doseTxt = '';
  let oftenTxt = '';
  if (isOften(o)) {
    const d1 = doseWords(f, dose ?? f?.dose ?? 1);
    switch (o.kind) {
      case 'slots': {
        const names = SLOT_NAMES[o.slots!.length];
        const used = o.slots!.map((n, i) => ({ n, i })).filter((x) => x.n > 0);
        if (!names || (o.dose != null && used.length === o.slots!.length)) {
          doseTxt = doseWords(f, o.dose ?? dose ?? f?.dose ?? 1);
          oftenTxt = timesWord(o.perDay!);
        } else if (o.dose != null) {
          doseTxt = doseWords(f, o.dose);
          oftenTxt = used.map((x) => names[x.i]).join(' and ');
        } else oftenTxt = used.map((x) => `${doseWords(f, x.n)} ${names[x.i]}`).join(', ');
        break;
      }
      case 'hours':
        doseTxt = d1;
        oftenTxt = `${o.hours! < 1 ? `every ${Math.round(o.hours! * 60)} minutes` : o.hours === 1 ? 'every hour' : `every ${fmtN(o.hours!)} hours`} (while awake)`;
        break;
      case 'times':
        doseTxt = d1;
        oftenTxt = timesWord(o.perDay!);
        break;
      case 'word':
        doseTxt = d1;
        oftenTxt = o.word!.meaning;
        break;
      case 'taper': {
        const t = o.taper!;
        doseTxt = d1;
        oftenTxt = `${t.steps.map((n) => timesWord(n)).join(', then ')} (${t.days} ${t.days === 1 ? 'day' : 'days'} each step), then stop`;
        break;
      }
    }
  } else if (dose != null) doseTxt = doseWords(f, dose);
  // drops taken by mouth say so (oral drops are not eye drops)
  if (f?.site === 'mouth' && f.unit?.[0] === 'drop' && doseTxt) doseTxt += ' by mouth';
  const parts = [doseTxt, line.eye && f?.eye !== false ? (EYE_WORDS[line.eye] ?? '') : '', oftenTxt];
  if (!(isOften(o) && o.kind === 'taper')) parts.push(durationText(line.duration));
  const out = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return out ? out[0]!.toUpperCase() + out.slice(1) : '';
}

/** Days a taper runs (steps x days per step), to fill the For box. */
export function taperDays(often: string | null | undefined): number | null {
  const o = parseOften(often);
  return isOften(o) && o.taper ? o.taper.steps.length * o.taper.days : null;
}

/* ------------------------------------------------------------------ contents and checks */

/**
 * A content (generic) from CORE "Medicine contents" (MCT): its drug group, the most times a day it is
 * usually given, whether it is a steroid, and words that match it in an allergy note.
 */
export interface MedicineContent {
  code: string;
  name: string;
  group: string;
  site: string;
  maxPerDay: number | null;
  steroid: boolean;
  allergyWords: string[];
}

/** One line as the checks see it. */
export interface RxCheckLine {
  name: string;
  form: string | null;
  eye: string | null;
  often: string | null;
  duration: { num?: string | null; code?: string | null } | null;
  /** MCT codes of the medicine's contents */
  contents: string[];
  /** typed contents (when not from the list) */
  contentsText?: string | null;
}

export interface RxProblem {
  /** index of the line */
  line: number;
  /** stop: cannot save until fixed; warn: shown, can be saved */
  level: 'stop' | 'warn';
  /** rule that raised it (Settings > Rules) */
  rule: string;
  text: string;
}

/**
 * Checks across the prescription. Each check has its rule code; `on` says whether the clinic has it
 * switched on (Settings > Rules).
 */
export function rxChecks(lines: RxCheckLine[], ctx: { contents: Map<string, MedicineContent>; allergies?: string | null; on: (rule: string) => boolean }): RxProblem[] {
  const out: RxProblem[] = [];
  const c = (code: string) => ctx.contents.get(code);
  lines.forEach((l, i) => {
    const f = formOf(l.form);
    const o = parseOften(l.often);
    if (o && 'error' in o) out.push({ line: i, level: 'stop', rule: 'RUL-095', text: `How often: ${o.error}` });
    const d = parseDuration(durationShort(l.duration));
    if (d && 'error' in d) out.push({ line: i, level: 'stop', rule: 'RUL-095', text: `For: ${d.error}` });
    if (ctx.on('RUL-099') && f?.eye && !l.eye) out.push({ line: i, level: 'stop', rule: 'RUL-099', text: `${l.name}: which eye? (RE / LE / BE)` });
    if (f && !f.eye && l.eye) out.push({ line: i, level: 'warn', rule: 'RUL-099', text: `${l.name} is a ${f.name.toLowerCase()}, not for the eye: the eye is not printed` });
    if (ctx.on('RUL-102') && isOften(o) && o.perDay != null) {
      const most = Math.min(...l.contents.map((x) => c(x)?.maxPerDay ?? Infinity));
      if (Number.isFinite(most) && o.perDay > most) out.push({ line: i, level: 'warn', rule: 'RUL-102', text: `${l.name}: ${o.perDay} times a day is above the usual ${most} for ${l.contents.map((x) => c(x)?.name).filter(Boolean).join(' + ')}` });
      else if (f?.site === 'eye' && o.perDay > 12 && o.kind !== 'hours') out.push({ line: i, level: 'warn', rule: 'RUL-102', text: `${l.name}: ${o.perDay} times a day, please check` });
    }
    if (ctx.on('RUL-101') && f?.site === 'eye' && l.contents.some((x) => c(x)?.steroid)) {
      const taper = isOften(o) && o.kind === 'taper';
      const end = !!durationDays(l.duration);
      if (!taper && !end) out.push({ line: i, level: 'warn', rule: 'RUL-101', text: `${l.name} has a steroid: give a taper (e.g. 4>1/7d) or an end date` });
    }
    if (ctx.on('RUL-100') && ctx.allergies) {
      const allergy = ctx.allergies.toLowerCase();
      const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4);
      const hit = l.contents
        .map((x) => c(x))
        .filter((x): x is MedicineContent => !!x)
        .find((x) => [...words(x.name), ...x.allergyWords.map((w) => w.toLowerCase())].some((w) => allergy.includes(w)));
      const typedHit = !hit && l.contentsText ? words(l.contentsText).find((w) => allergy.includes(w)) : null;
      const nameHit = !hit && !typedHit ? words(l.name).find((w) => w.length >= 5 && allergy.includes(w)) : null;
      if (hit || typedHit || nameHit) out.push({ line: i, level: 'warn', rule: 'RUL-100', text: `Allergy: the patient's note says "${ctx.allergies}"; ${l.name} has ${hit ? `${hit.name}, ${hit.group.toLowerCase()}` : (typedHit ?? nameHit)}` });
    }
  });
  if (ctx.on('RUL-098')) {
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i]!;
        const b = lines[j]!;
        if (a.eye && b.eye && a.eye !== 'BE' && b.eye !== 'BE' && a.eye !== b.eye) continue; // different eyes
        const same = a.contents.filter((x) => b.contents.includes(x));
        if (same.length) {
          out.push({ line: j, level: 'warn', rule: 'RUL-098', text: `${b.name} and ${a.name} both have ${same.map((x) => c(x)?.name ?? x).join(' + ')}` });
          continue;
        }
        if (a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && a.name.trim()) {
          out.push({ line: j, level: 'warn', rule: 'RUL-098', text: `${b.name} is on two lines` });
          continue;
        }
        const groups = (l: RxCheckLine) => new Set(l.contents.map((x) => c(x)?.group).filter((g): g is string => !!g && !/lubricant|tear|vitamin|supplement/i.test(g)));
        const ga = groups(a);
        const shared = [...groups(b)].filter((g) => ga.has(g));
        if (shared.length) out.push({ line: j, level: 'warn', rule: 'RUL-098', text: `${b.name} and ${a.name} are both ${shared.join(', ').toLowerCase()}` });
      }
  }
  return out;
}
