import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readWorkbook, str, type RawSheet } from './xlsx.js';
import type {
  CellValue,
  CodeMapRow,
  FieldRow,
  MasterPack,
  ModuleRow,
  OptionRow,
  PrefixRow,
  SheetData,
  SheetRow,
} from './types.js';

export const INDEX_FILE = 'module-index.xlsx';

/** Sheets that only explain the workbook; they are not loaded. */
const SKIP_SHEETS = new Set(['Read me']);

/** Excel cuts sheet names at 31 characters; the index keeps the full name. */
export function sameSheet(a: string, b: string): boolean {
  return a.slice(0, 31) === b.slice(0, 31);
}

/** module-index.xlsx writes paths as masters/L1-core/...; in the repo they live under masters/source/. */
export function resolveModuleFile(sourceDir: string, file: string): string {
  return join(sourceDir, file.replace(/^masters\//, ''));
}

function headerNames(values: CellValue[]): string[] {
  const seen = new Map<string, number>();
  return values.map((v, i) => {
    let name = str(v) ?? `Column ${i + 1}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (n > 0) name = `${name} (${n + 1})`;
    return name;
  });
}

/** Pick the column that carries each row's code. */
export function pickCodeColumn(sheet: string, headers: string[]): string | null {
  // A sheet can carry a parent code next to the item's own code (Section code + Field code,
  // List code + Item code, Option code + Field code): the item's own code wins.
  for (const preferred of ['Option code', 'Item code', 'Field code']) {
    if (headers.includes(preferred)) return preferred;
  }
  const byName = headers.find((h) => /(^|\s)code$/i.test(h));
  if (byName) return byName;
  // Review sheets ("Check these ...") name the item in their first column.
  if (/^check these/i.test(sheet)) return headers[0] ?? null;
  return null;
}

function toSheet(module: string, file: string, raw: RawSheet): SheetData | null {
  if (SKIP_SHEETS.has(raw.name) || raw.rows.length === 0) return null;
  const [head, ...body] = raw.rows;
  const headers = headerNames(head!.values);
  const codeColumn = pickCodeColumn(raw.name, headers);
  const codeIdx = codeColumn ? headers.indexOf(codeColumn) : -1;
  const rows: SheetRow[] = body.map((r) => {
    const data: Record<string, CellValue> = {};
    headers.forEach((h, i) => {
      data[h] = r.values[i] ?? null;
    });
    return { rowNo: r.rowNo, code: codeIdx >= 0 ? str(r.values[codeIdx]) : null, data };
  });
  return { module, file, sheet: raw.name, headers, codeColumn, rows };
}

function tableRows(raw: RawSheet | undefined, sheet: string): Record<string, CellValue>[] {
  if (!raw) throw new Error(`module-index.xlsx has no sheet "${sheet}"`);
  const [head, ...body] = raw.rows;
  const headers = headerNames(head!.values);
  return body.map((r) => Object.fromEntries(headers.map((h, i) => [h, r.values[i] ?? null])));
}

function required(row: Record<string, CellValue>, key: string, where: string): string {
  const v = str(row[key]);
  if (!v) throw new Error(`${where}: missing "${key}"`);
  return v;
}

function readIndex(sheets: RawSheet[]) {
  const get = (n: string) => sheets.find((s) => s.name === n);

  const modules: ModuleRow[] = tableRows(get('Modules'), 'Modules').map((r, i) => {
    const file = str(r['File']);
    return {
      layer: required(r, 'Layer', `Modules row ${i + 2}`),
      code: required(r, 'Module code', `Modules row ${i + 2}`),
      name: required(r, 'Module', `Modules row ${i + 2}`),
      phase: str(r['Phase']) ?? '',
      file: file && file.endsWith('.xlsx') ? file : null,
      dependsOn: str(r['Depends on']),
      covers: str(r['Covers']),
      prefixes: (str(r['Item code prefixes']) ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
      rows: Number(r['Rows'] ?? 0),
    };
  });

  const prefixes: PrefixRow[] = tableRows(get('Prefix register'), 'Prefix register').map((r, i) => ({
    prefix: required(r, 'Prefix', `Prefix register row ${i + 2}`),
    module: required(r, 'Module code', `Prefix register row ${i + 2}`),
    sheet: str(r['Sheet']) ?? '',
    items: Number(r['Items'] ?? 0),
  }));

  const codeMap: CodeMapRow[] = tableRows(get('Code map'), 'Code map').map((r, i) => ({
    oldCode: required(r, 'Old code', `Code map row ${i + 2}`),
    oldFile: str(r['Old file']),
    oldSheet: str(r['Old sheet']),
    module: required(r, 'Module', `Code map row ${i + 2}`),
    newFile: required(r, 'New file', `Code map row ${i + 2}`),
    newSheet: required(r, 'New sheet', `Code map row ${i + 2}`),
    newCode: required(r, 'New code', `Code map row ${i + 2}`),
    note: str(r['Note']),
  }));

  return { modules, prefixes, codeMap };
}

function deriveFields(sheets: SheetData[]): FieldRow[] {
  const byCode = new Map<string, FieldRow>();
  for (const s of sheets.filter((x) => x.sheet === 'Naming key')) {
    for (const r of s.rows) {
      const fieldCode = str(r.data['Field code']);
      if (!fieldCode) continue;
      const owner = str(r.data['Field owner']) ?? s.module;
      const candidate: FieldRow = {
        fieldCode,
        sectionCode: str(r.data['Section code']) ?? fieldCode.split('-')[0]!,
        section: str(r.data['Section']) ?? '',
        field: str(r.data['Field']) ?? fieldCode,
        howRecorded: str(r.data['How recorded']),
        eye: str(r.data['Eye']),
        owner,
        notes: str(r.data['Notes']),
        modules: [s.module],
      };
      const existing = byCode.get(fieldCode);
      if (!existing) {
        byCode.set(fieldCode, candidate);
      } else {
        if (!existing.modules.includes(s.module)) existing.modules.push(s.module);
        // The owner's own row wins for the descriptive columns.
        if (s.module === owner && existing.modules[0] !== owner) {
          byCode.set(fieldCode, { ...candidate, modules: existing.modules });
        }
      }
    }
  }
  return [...byCode.values()];
}

function deriveOptions(sheets: SheetData[]): OptionRow[] {
  const out: OptionRow[] = [];
  for (const s of sheets.filter((x) => x.sheet === 'Master options')) {
    for (const r of s.rows) {
      const optionCode = str(r.data['Option code']);
      if (!optionCode) continue;
      out.push({
        optionCode,
        fieldCode: str(r.data['Field code']) ?? optionCode.split('-').slice(0, 2).join('-'),
        label: str(r.data['Option']) ?? '',
        source: str(r.data['Source']),
        subArea: str(r.data['Sub-area']),
        status: str(r.data['Status']) ?? 'Active',
        module: str(r.data['Module']) ?? s.module,
        fieldOwner: str(r.data['Field owner']) ?? s.module,
      });
    }
  }
  return out;
}

async function fileInfo(path: string, rel: string) {
  const buf = await readFile(path);
  const st = await stat(path);
  return { path: rel, sha256: createHash('sha256').update(buf).digest('hex'), bytes: st.size };
}

/**
 * Read module-index.xlsx and every module workbook it lists, and return one master pack.
 * The pack is plain JSON: the server loads it into the master tables, and a release ships it.
 */
export async function buildMasterPack(sourceDir: string, now = new Date()): Promise<MasterPack> {
  const indexSheets = await readWorkbook(join(sourceDir, INDEX_FILE));
  const { modules, prefixes, codeMap } = readIndex(indexSheets);

  const sourceFiles = [await fileInfo(join(sourceDir, INDEX_FILE), INDEX_FILE)];
  const sheets: SheetData[] = [];
  for (const m of modules) {
    if (!m.file) continue;
    const abs = resolveModuleFile(sourceDir, m.file);
    sourceFiles.push(await fileInfo(abs, m.file));
    for (const raw of await readWorkbook(abs)) {
      const s = toSheet(m.code, m.file, raw);
      if (s) sheets.push(s);
    }
  }

  const hash = createHash('sha256');
  for (const f of [...sourceFiles].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(`${f.path}\0${f.sha256}\n`);
  }
  const sourceHash = hash.digest('hex');

  return {
    format: 1,
    version: `masters-${sourceHash.slice(0, 12)}`,
    sourceHash,
    builtAt: now.toISOString(),
    sourceFiles,
    modules,
    prefixes,
    codeMap,
    sheets,
    fields: deriveFields(sheets),
    options: deriveOptions(sheets),
  };
}
