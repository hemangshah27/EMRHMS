import ExcelJS from 'exceljs';
import type { CellValue } from './types.js';

/** Turn whatever exceljs gives for a cell into a plain JSON value. */
export function normaliseCell(v: ExcelJS.CellValue): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) {
      return normaliseCell(v.richText.map((r) => r.text).join(''));
    }
    if ('formula' in v || 'sharedFormula' in v) {
      const result = (v as { result?: ExcelJS.CellValue }).result;
      return normaliseCell(result ?? null);
    }
    if ('text' in v && typeof (v as { text: unknown }).text === 'string') {
      return normaliseCell((v as { text: string }).text);
    }
    if ('error' in v) return null;
  }
  return String(v);
}

export interface RawSheet {
  name: string;
  /** Header row then data rows; each row is an array of normalised values. */
  rows: { rowNo: number; values: CellValue[] }[];
}

export async function readWorkbook(path: string): Promise<RawSheet[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const out: RawSheet[] = [];
  wb.eachSheet((ws) => {
    const rows: RawSheet['rows'] = [];
    const width = ws.columnCount;
    ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
      const values: CellValue[] = [];
      for (let c = 1; c <= width; c++) values.push(normaliseCell(row.getCell(c).value));
      // drop trailing nulls
      while (values.length && values[values.length - 1] === null) values.pop();
      if (values.length) rows.push({ rowNo, values });
    });
    out.push({ name: ws.name, rows });
  });
  return out;
}

export function str(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  return String(v).trim() || null;
}
