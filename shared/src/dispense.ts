/**
 * Medicines given at the desk (RUL-105): how much of each medicine a prescription line needs, and what it costs.
 *
 * A medicine is bought in packs (a strip of 10 tablets, a 100 ml bottle, a 21 g tin) but given in pieces,
 * millilitres or grams. The clinic saves, once per medicine: what a pack holds, its price, and whether it
 * may be sold loose. The quantity then comes from the line itself (dose x times a day x days), and the
 * price from the pack: 2 tablets from a strip of 10 at Rs 20 cost Rs 4 when sold loose, or a whole strip
 * when not.
 *
 * The same numbers are written as stock-out rows when the medicine bill is paid, so the pharmacy module
 * (PHA) can take over stock without changing the prescription.
 */
import { durationDays, formOf, isOften, parseOften, type MedicineForm } from './medicines.js';

/**
 * piece:  counted pieces (tablets, capsules, sachets, vials); pack = strip / box of `size` pieces
 * ml:     liquids by mouth; pack = bottle of `size` ml, always sold whole
 * gram:   powder by weight; pack = tin / pouch of `size` g, `doseAmount` g each dose
 * whole:  one pack lasts the course (eye / ear / nose drops, tubes, inhalers); `size` ml of drops, when given,
 *         lets a long course need a second bottle
 */
export type PackKind = 'piece' | 'ml' | 'gram' | 'whole';
export const PACK_KINDS: PackKind[] = ['piece', 'ml', 'gram', 'whole'];

export interface PackInfo {
  kind: PackKind;
  /** pieces, ml or grams in one pack (null: not known, count packs) */
  size: number | null;
  /** price of one pack, in paise (null: not set, typed on the bill) */
  pricePaise: number | null;
  /** may a pack be opened and sold by the piece / gram (strips cut, powder weighed) */
  loose: boolean;
  /** ml in one dose unit (teaspoon = 5) or grams in one dose of powder */
  doseAmount: number | null;
  /** word for one pack: strip, bottle, tube, tin ... */
  packName: string | null;
}

/** Drops in one ml of eye / ear / nose drops (about 20 for most bottles). */
export const DROPS_PER_ML = 20;
export const TEASPOON_ML = 5;

/** How each form is usually packed, used until the clinic saves its own pack details. */
export function defaultPack(formCode: string | null | undefined): PackInfo {
  const f = formOf(formCode);
  const base = { size: null, pricePaise: null, doseAmount: null } as const;
  if (!f) return { ...base, kind: 'whole', loose: false, packName: 'pack' };
  const u = f.unit?.[0];
  if (f.site === 'mouth' && (u === 'tablet' || u === 'capsule')) return { ...base, kind: 'piece', size: 10, loose: true, packName: 'strip' };
  if (f.site === 'mouth' && u === 'sachet') return { ...base, kind: 'piece', size: 1, loose: true, packName: 'sachet' };
  if (f.site === 'mouth' && u === 'teaspoon') return { ...base, kind: 'ml', size: 100, doseAmount: TEASPOON_ML, loose: false, packName: 'bottle' };
  if (f.site === 'injection') return { ...base, kind: 'piece', size: 1, loose: true, packName: 'vial' };
  if (!f.unit) return { ...base, kind: 'whole', loose: false, packName: 'tube' };
  if (f.site === 'inhaled') return { ...base, kind: 'whole', loose: false, packName: 'inhaler' };
  return { ...base, kind: 'whole', loose: false, packName: 'bottle' };
}

export interface RxQtyLine {
  form?: string | null;
  dose?: number | null;
  often?: string | null;
  eye?: string | null;
  duration?: { num?: string | null; code?: string | null } | null;
}

/** Dose units for the whole course (tablets, teaspoons, drops, doses of powder). null: cannot tell (when needed, continue). */
export function courseUnits(line: RxQtyLine, form: MedicineForm | null = formOf(line.form)): number | null {
  const o = parseOften(line.often);
  if (!isOften(o)) return null;
  const dose = line.dose ?? form?.dose ?? 1;
  if (o.kind === 'taper') return o.taper!.steps.reduce((n, s) => n + s, 0) * o.taper!.days * dose;
  if (o.kind === 'word' && o.word?.every === 'once') return dose;
  if (o.kind === 'word' && o.word?.every === 'sos') return null;
  const days = durationDays(line.duration);
  if (days == null) return null;
  if (o.kind === 'word' && o.word?.every === 'week') return Math.ceil(days / 7) * dose;
  if (o.kind === 'word' && o.word?.every === 'twice-week') return Math.ceil((days * 2) / 7) * dose;
  if (o.kind === 'word' && o.word?.every === 'alternate') return Math.ceil(days / 2) * dose;
  const perDay = o.kind === 'slots' ? o.slots!.reduce((n, s) => n + s, 0) : dose * (o.perDay ?? 0);
  return perDay * days;
}

export interface RxQty {
  /** quantity sold, in `unit` (pieces or grams when loose, else packs) */
  qty: number | null;
  /** singular word for one unit sold (tablet, strip, bottle, g) */
  unit: string;
  /** price of one unit sold, in paise */
  ratePaise: number | null;
  /** qty x rate, in paise */
  amountPaise: number | null;
  /** what the patient gets, in words: "6 tablets", "2 bottles (100 ml)" */
  text: string;
  /** whole packs taken out of stock (a cut strip counts its pieces, see `pieces`) */
  packs: number | null;
  /** pieces / ml / grams taken out of stock */
  pieces: number | null;
}

const plural = (w: string, n: number) => (n === 1 || w === 'g' || w === 'ml' ? w : w.endsWith('s') ? w : `${w}s`);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));

/**
 * The quantity and price for one prescription line. `qtyOverride` is a quantity typed at the desk, in the
 * same unit the line sells in; it wins over the worked-out one.
 */
export function rxQty(line: RxQtyLine, packIn?: Partial<PackInfo> | null, qtyOverride?: number | null): RxQty {
  const form = formOf(line.form);
  const pack: PackInfo = { ...defaultPack(line.form), ...Object.fromEntries(Object.entries(packIn ?? {}).filter(([, v]) => v != null)) } as PackInfo;
  const packName = pack.packName || 'pack';
  const units = courseUnits(line, form);
  const size = pack.size && pack.size > 0 ? pack.size : null;
  let need: number | null = null; // in the stock unit (pieces, ml, g) or packs for 'whole'
  let unit = packName;
  let perUnit: number | null = pack.pricePaise; // price of one unit sold
  let looseSale = false;
  let stockWord = '';

  switch (pack.kind) {
    case 'piece': {
      const w = form?.unit?.[0] && form.site !== 'injection' ? form.unit[0] : packName === 'strip' || packName === 'box' ? 'piece' : packName;
      stockWord = w;
      need = units == null ? null : Math.ceil(units - 1e-9); // half tablets: a whole tablet is given
      looseSale = pack.loose && !!size;
      if (looseSale) {
        unit = w;
        perUnit = pack.pricePaise == null ? null : pack.pricePaise / size!;
      }
      break;
    }
    case 'ml': {
      stockWord = 'ml';
      need = units == null ? null : units * (pack.doseAmount ?? TEASPOON_ML);
      break;
    }
    case 'gram': {
      stockWord = 'g';
      need = units == null ? null : units * (pack.doseAmount ?? 1);
      looseSale = pack.loose && !!size;
      if (looseSale) {
        unit = 'g';
        perUnit = pack.pricePaise == null ? null : pack.pricePaise / size!;
      }
      break;
    }
    case 'whole': {
      // drops: a long course in both eyes may need a second bottle, when the bottle size is known
      const drops = form?.unit?.[0] === 'drop' && units != null && size ? units * (line.eye === 'BE' ? 2 : 1) : null;
      need = drops != null ? Math.max(1, Math.ceil(drops / (size! * DROPS_PER_ML))) : 1;
      break;
    }
  }

  let qty: number | null;
  if (qtyOverride != null && Number.isFinite(qtyOverride)) qty = qtyOverride;
  else if (need == null) qty = null;
  else if (pack.kind === 'whole') qty = need;
  else if (looseSale) qty = need;
  else qty = size ? Math.ceil(need / size - 1e-9) : pack.kind === 'piece' ? need : 1;
  if (!looseSale && pack.kind === 'piece' && !size) {
    // pack size not known: sell by the piece at the pack price
    unit = stockWord;
  }

  const ratePaise = perUnit;
  const amountPaise = qty != null && ratePaise != null ? Math.round(qty * ratePaise) : null;
  let packs: number | null = null;
  let pieces: number | null = null;
  if (qty != null) {
    if (looseSale) {
      pieces = qty;
      packs = Math.floor(qty / size!);
    } else if (pack.kind === 'whole' || unit === packName) {
      packs = qty;
      pieces = size ? qty * size : null;
    } else {
      pieces = qty;
    }
  }
  let text = '';
  if (qty != null) {
    text = `${fmt(qty)} ${plural(unit, qty)}`;
    if (!looseSale && unit === packName && size && pack.kind !== 'whole') text += ` (${fmt(qty * size)} ${plural(stockWord, qty * size)})`;
    else if (!looseSale && unit === packName && size && pack.kind === 'whole' && pack.packName === 'bottle') text += ` (${fmt(size)} ml each)`;
  }
  return { qty, unit, ratePaise, amountPaise, text, packs, pieces };
}

/** Rupees with two decimals only when needed: 4, 4.50. */
export function rupees(paise: number | null | undefined): string {
  if (paise == null) return '';
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

/** Medicine bill kind on the bill table (RUL-105). */
export const BILL_KIND = { services: 'SRV', medicines: 'MED' } as const;

/** Stock-out row states: billed (waiting for payment), out (paid, taken from stock), void (bill cancelled before payment), returned (cancelled after). */
export const DISPENSE_STATUS = { billed: 'billed', out: 'out', void: 'void', returned: 'returned' } as const;
