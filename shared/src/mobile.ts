/**
 * Mobile numbers (screen rules RUL-002 digits, RUL-003 country code, RUL-087 country picker). The number is
 * kept without the country code; for the clinic's default country exactly `digits` long (10 for India today;
 * Settings > Rules changes it if that changes). Other countries come from CORE "Country codes" with their
 * fewest and most digits.
 * Typed forms that are accepted: 9825012345, 098250 12345, +91 98250-12345, 919825012345.
 */
export function normalizeMobile(
  raw: string | null | undefined,
  digits = 10,
  countryCode: number | string = 91,
  maxDigits = digits,
): { ok: true; local: string | null } | { ok: false; error: string } {
  const typed = (raw ?? '').trim();
  if (!typed) return { ok: true, local: null };
  let d = typed.replace(/[^\d]/g, '');
  const cc = String(countryCode);
  const fits = (n: number) => n >= digits && n <= maxDigits;
  if (cc && d.startsWith(`00${cc}`) && fits(d.length - cc.length - 2)) d = d.slice(cc.length + 2);
  else if (cc && d.startsWith(cc) && fits(d.length - cc.length) && (typed.startsWith('+') || !fits(d.length))) d = d.slice(cc.length);
  else if (!cc && d.startsWith('00')) d = d.slice(2);
  else if (cc && d.startsWith('0') && fits(d.length - 1)) d = d.slice(1);
  if (!fits(d.length)) {
    const want = digits === maxDigits ? `${digits}` : `${digits} to ${maxDigits}`;
    return { ok: false, error: `Number must have ${want} digits (without the country code${cc ? ` +${cc}` : ''}); ${d.length} typed` };
  }
  return { ok: true, local: d };
}

/** The number for WhatsApp click-to-chat: country code + local number. */
export function whatsappNumber(local: string | null | undefined, countryCode: number | string = 91): string | null {
  const d = (local ?? '').replace(/\D/g, '');
  if (d.length < 6) return null;
  const cc = String(countryCode);
  return d.startsWith(cc) && d.length > 10 ? d : `${cc}${d}`;
}

/** A row of CORE "Country codes" (CCD-xx). */
export type CountryCode = { code: string; country: string; dial: string; min: number; max: number; whatsapp: boolean };

/**
 * The digits rule for a number: the picked country (CCD-xx), or the clinic's default country when none is
 * picked or the picker is off. The default country's digits follow RUL-002, so the clinic can still change them.
 */
export function phoneRule(cc: string | null | undefined, countries: CountryCode[], defaultDial: number | string, defaultDigits: number) {
  const dial = String(defaultDial);
  const picked = cc ? countries.find((c) => c.code === cc) : undefined;
  if (picked && !picked.dial) return { dial: '', min: picked.min, max: picked.max, whatsapp: picked.whatsapp, country: picked.country };
  if (picked && picked.dial !== dial) return { dial: picked.dial, min: picked.min, max: picked.max, whatsapp: picked.whatsapp, country: picked.country };
  if (picked) return { dial, min: defaultDigits, max: defaultDigits, whatsapp: picked.whatsapp, country: picked.country };
  const home = countries.find((c) => c.dial === dial && c.whatsapp);
  return { dial, min: defaultDigits, max: defaultDigits, whatsapp: true, country: home?.country ?? `+${dial}` };
}
