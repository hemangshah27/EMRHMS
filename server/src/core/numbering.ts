import { sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/index.js';

/** Next running number for an organisation, kind and year. Safe with many PCs saving at once. */
export async function nextNumber(db: DbOrTx, organisationId: string, kind: string, year: number): Promise<number> {
  const rows = (await db.execute(sql`
    INSERT INTO number_sequence (organisation_id, kind, year, last)
    VALUES (${organisationId}, ${kind}, ${year}, 1)
    ON CONFLICT (organisation_id, kind, year) DO UPDATE SET last = number_sequence.last + 1
    RETURNING last
  `)) as unknown as { last: number }[];
  return rows[0]!.last;
}

/** Clinic-local date as yyyy-mm-dd (the server PC's own time zone). */
export function todayLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function yy(d = new Date()): number {
  return d.getFullYear() % 100;
}

/** AVC-26-000123 */
export function formatPatientNo(orgCode: string, year: number, n: number): string {
  return `${orgCode}-${String(year).padStart(2, '0')}-${String(n).padStart(6, '0')}`;
}

/** AVC/26/000045 (bill) and AVC/R/26/000012 (receipt) */
export function formatBillNo(orgCode: string, year: number, n: number): string {
  return `${orgCode}/${String(year).padStart(2, '0')}/${String(n).padStart(6, '0')}`;
}
export function formatReceiptNo(orgCode: string, year: number, n: number): string {
  return `${orgCode}/R/${String(year).padStart(2, '0')}/${String(n).padStart(6, '0')}`;
}
