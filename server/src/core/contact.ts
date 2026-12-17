import { and, asc, eq } from 'drizzle-orm';
import type { CountryCode } from '@avc/shared';
import type { DbOrTx } from '../db/index.js';
import { masterItem } from '../db/schema.js';

type Row = Record<string, unknown>;
const active = (d: Row) => !/retired/i.test(String(d['Status'] ?? ''));

async function sheet(db: DbOrTx, name: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, name)))
    .orderBy(asc(masterItem.rowNo));
  return rows.filter((r) => r.code && active(r.data as Row)).map((r) => ({ code: r.code!, d: r.data as Row }));
}

/** CORE "Country codes" (CCD-xx): dial code and digits per country, for the picker beside phone boxes (RUL-087). */
export async function countryCodes(db: DbOrTx): Promise<CountryCode[]> {
  return (await sheet(db, 'Country codes')).map(({ code, d }) => ({
    code,
    country: String(d['Country'] ?? code),
    dial: String(d['Dial code'] ?? '').replace(/\D/g, ''),
    min: Number(d['Digits (fewest)'] ?? 6) || 6,
    max: Number(d['Digits (most)'] ?? 15) || 15,
    whatsapp: !/^no$/i.test(String(d['WhatsApp'] ?? 'Yes').trim()),
  }));
}

/** A box of CORE "Payer details" (PYD-xx): shown for the listed payer types (PAY-xx) when RUL-089 is on. */
export type PayerField = { code: string; key: string; label: string; kind: 'text' | 'date' | 'number' | 'list'; list: string | null; payers: string[]; required: boolean };

export async function payerFields(db: DbOrTx): Promise<PayerField[]> {
  return (await sheet(db, 'Payer details')).map(({ code, d }) => {
    const kind = String(d['Kind'] ?? 'Text').toLowerCase();
    return {
      code,
      key: String(d['Field key'] ?? code),
      label: String(d['Label'] ?? code),
      kind: kind === 'date' || kind === 'number' || kind === 'list' ? kind : 'text',
      list: String(d['List code'] ?? '') || null,
      payers: String(d['Shown for'] ?? '')
        .split(/[,\s]+/)
        .filter((x) => /^[A-Z]+-\d+$/.test(x)),
      required: /^yes$/i.test(String(d['Required'] ?? '').trim()),
    };
  });
}

/**
 * Keeps only the payer boxes that belong to the patient's payer type, trims empty ones, checks dates and
 * numbers, and (RUL-090) that Required ones are filled. Returns null when nothing is left.
 */
export function cleanPayerDetails(
  fields: PayerField[],
  payerType: string | null,
  details: Record<string, string> | null | undefined,
  needRequired: boolean,
): { ok: true; value: Record<string, string> | null } | { ok: false; error: string } {
  if (!payerType) return { ok: true, value: null };
  const mine = fields.filter((f) => f.payers.includes(payerType));
  const out: Record<string, string> = {};
  for (const f of mine) {
    const v = String(details?.[f.key] ?? '').trim();
    if (!v) {
      if (needRequired && f.required) return { ok: false, error: `${f.label} is needed for this payer (Settings > Rules RUL-090)` };
      continue;
    }
    if (f.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: `${f.label}: give a date` };
    if (f.kind === 'number' && !/^\d+(\.\d+)?$/.test(v.replace(/,/g, ''))) return { ok: false, error: `${f.label}: give a number` };
    out[f.key] = f.kind === 'number' ? v.replace(/,/g, '') : v;
  }
  return { ok: true, value: Object.keys(out).length ? out : null };
}
