/**
 * Mobile numbers (screen rules RUL-002 digits, RUL-003 country code). The number is kept without the
 * country code, exactly `digits` long (10 for India today; Settings > Rules changes it if that changes).
 * Typed forms that are accepted: 9825012345, 098250 12345, +91 98250-12345, 919825012345.
 */
export function normalizeMobile(raw: string | null | undefined, digits = 10, countryCode = 91): { ok: true; local: string | null } | { ok: false; error: string } {
  const typed = (raw ?? '').trim();
  if (!typed) return { ok: true, local: null };
  let d = typed.replace(/[^\d]/g, '');
  const cc = String(countryCode);
  if (d.length === digits + cc.length && d.startsWith(cc)) d = d.slice(cc.length);
  else if (d.length === digits + cc.length + 2 && d.startsWith(`00${cc}`)) d = d.slice(cc.length + 2);
  else if (d.length === digits + 1 && d.startsWith('0')) d = d.slice(1);
  if (d.length !== digits) return { ok: false, error: `Mobile number must have ${digits} digits (without the country code +${cc}); ${d.length} typed` };
  return { ok: true, local: d };
}

/** The number for WhatsApp click-to-chat: country code + local number. */
export function whatsappNumber(local: string | null | undefined, countryCode = 91): string | null {
  const d = (local ?? '').replace(/\D/g, '');
  if (d.length < 6) return null;
  return d.startsWith(String(countryCode)) && d.length > 10 ? d : `${countryCode}${d}`;
}
