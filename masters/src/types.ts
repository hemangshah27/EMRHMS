export type CellValue = string | number | boolean | null;

export interface ModuleRow {
  layer: string;
  code: string;
  name: string;
  phase: string;
  /** Path as written in module-index.xlsx, e.g. masters/L1-core/CORE-core-platform.xlsx, or null when the module has no lists yet. */
  file: string | null;
  dependsOn: string | null;
  covers: string | null;
  prefixes: string[];
  rows: number;
}

export interface PrefixRow {
  prefix: string;
  module: string;
  sheet: string;
  items: number;
}

export interface CodeMapRow {
  oldCode: string;
  oldFile: string | null;
  oldSheet: string | null;
  module: string;
  newFile: string;
  newSheet: string;
  newCode: string;
  note: string | null;
}

export interface SheetRow {
  /** Row number in the worksheet (1 = header). */
  rowNo: number;
  /** Value of the sheet's code column, or null for rows without one. */
  code: string | null;
  /** Header name -> cell value. */
  data: Record<string, CellValue>;
}

export interface SheetData {
  module: string;
  /** Path as in module-index.xlsx (masters/L1-core/...). */
  file: string;
  sheet: string;
  headers: string[];
  /** Header of the column that holds each row's code, or null for reference tables. */
  codeColumn: string | null;
  rows: SheetRow[];
}

export interface FieldRow {
  fieldCode: string;
  sectionCode: string;
  section: string;
  field: string;
  howRecorded: string | null;
  eye: string | null;
  owner: string;
  notes: string | null;
  /** Modules whose Naming key lists this field (owner plus modules that add options). */
  modules: string[];
}

export interface OptionRow {
  optionCode: string;
  fieldCode: string;
  label: string;
  source: string | null;
  subArea: string | null;
  status: string;
  module: string;
  fieldOwner: string;
}

export interface MasterPack {
  format: 1;
  /** masters-<first 12 hex of sourceHash>: the same sources always give the same version. */
  version: string;
  /** SHA-256 over every source file, in path order. */
  sourceHash: string;
  builtAt: string;
  sourceFiles: { path: string; sha256: string; bytes: number }[];
  modules: ModuleRow[];
  prefixes: PrefixRow[];
  codeMap: CodeMapRow[];
  sheets: SheetData[];
  fields: FieldRow[];
  options: OptionRow[];
}

export interface GateProblem {
  level: 'error' | 'warning';
  kind: string;
  message: string;
  module?: string;
  sheet?: string;
  code?: string;
}

export interface GateResult {
  passed: boolean;
  checkedCodes: number;
  errors: number;
  warnings: number;
  problems: GateProblem[];
  summary: Record<string, number>;
}
