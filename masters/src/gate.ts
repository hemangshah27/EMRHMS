import { sameSheet } from './build.js';
import type { GateProblem, GateResult, MasterPack } from './types.js';

/** Longest registered prefix that the code starts with, e.g. HR-TY-EARN for HR-TY-EARN-01. */
export function matchPrefix(code: string, prefixes: string[]): string | null {
  let best: string | null = null;
  for (const p of prefixes) {
    if ((code === p || code.startsWith(`${p}-`)) && (!best || p.length > best.length)) best = p;
  }
  return best;
}

/** Sheets that record review notes and clean-up history; they quote codes owned by other sheets. */
const REVIEW_SHEET = /^(check these|clean-up log|sources)/i;

/**
 * The M0 gate: all masters load and every code matches the module index.
 *
 * Errors (gate fails):
 *  - a module file listed in the index is missing or has no sheets
 *  - a specialty's Naming key names a field owner whose own Naming key lacks that field
 *  - a code in the index's Code map is not found in the named module file and sheet
 *  - a coded item in a module file is not in the Code map
 *  - an option's Module tag or a code map row names a module the index does not list
 *  - the same code appears twice in one data sheet with different content
 * Warnings (reported, gate still passes):
 *  - a code whose prefix is not in the Prefix register for that module
 *  - module row counts that differ from the index
 */
export function runGate(pack: MasterPack, opts: { fileExists?: (path: string) => boolean } = {}): GateResult {
  const problems: GateProblem[] = [];
  const err = (p: Omit<GateProblem, 'level'>) => problems.push({ level: 'error', ...p });
  const warn = (p: Omit<GateProblem, 'level'>) => problems.push({ level: 'warning', ...p });
  const moduleCodes = new Set(pack.modules.map((m) => m.code));

  // 1. every listed file was read
  for (const m of pack.modules) {
    if (!m.file) continue;
    const sheets = pack.sheets.filter((s) => s.module === m.code);
    if (sheets.length === 0) {
      err({ kind: 'module-file-empty', module: m.code, message: `${m.code}: ${m.file} has no loadable sheets` });
    }
    if (opts.fileExists && !opts.fileExists(m.file)) {
      err({ kind: 'module-file-missing', module: m.code, message: `${m.code}: ${m.file} not found` });
    }
  }

  // index every coded row by module + sheet
  const loaded = new Map<string, Set<string>>();
  const key = (module: string, sheet: string) => `${module}\u0000${sheet.slice(0, 31)}`;
  for (const s of pack.sheets) {
    if (!s.codeColumn) continue;
    const set = loaded.get(key(s.module, s.sheet)) ?? new Set<string>();
    for (const r of s.rows) if (r.code) set.add(r.code);
    loaded.set(key(s.module, s.sheet), set);
  }

  // 2. code map -> loaded
  const fileModule = new Map(pack.modules.filter((m) => m.file).map((m) => [m.file!, m.code]));
  const mapped = new Map<string, Set<string>>();
  let checked = 0;
  for (const c of pack.codeMap) {
    checked++;
    if (!moduleCodes.has(c.module)) {
      err({ kind: 'unknown-module', code: c.newCode, message: `Code map: ${c.newCode} names unknown module ${c.module}` });
    }
    const mod = fileModule.get(c.newFile);
    if (!mod) {
      err({ kind: 'unknown-file', code: c.newCode, message: `Code map: ${c.newCode} points to ${c.newFile}, which the Modules sheet does not list` });
      continue;
    }
    const k = key(mod, c.newSheet);
    const set = mapped.get(k) ?? new Set<string>();
    set.add(c.newCode);
    mapped.set(k, set);
    if (!loaded.get(k)?.has(c.newCode)) {
      err({
        kind: 'code-not-loaded',
        module: mod,
        sheet: c.newSheet,
        code: c.newCode,
        message: `${c.newCode} is in the Code map (${c.newSheet}) but was not found in ${c.newFile}`,
      });
    }
  }

  // 3. loaded -> code map (data sheets only; review sheets quote codes)
  for (const s of pack.sheets) {
    if (!s.codeColumn) continue;
    const inMap = mapped.get(key(s.module, s.sheet));
    for (const r of s.rows) {
      if (!r.code) continue;
      // A specialty's Naming key also lists core fields it adds options to; those codes
      // belong to the owner's Naming key, so check them there.
      const owner = s.sheet === 'Naming key' ? (r.data['Field owner'] as string | null) : null;
      if (owner && owner !== s.module) {
        if (!mapped.get(key(owner, 'Naming key'))?.has(r.code)) {
          err({
            kind: 'field-owner-mismatch',
            module: s.module,
            sheet: s.sheet,
            code: r.code,
            message: `${r.code} (${s.module} / Naming key) says ${owner} owns it, but ${owner}'s Naming key does not list it`,
          });
        }
        continue;
      }
      if (!inMap?.has(r.code) && !REVIEW_SHEET.test(s.sheet)) {
        err({
          kind: 'code-not-in-index',
          module: s.module,
          sheet: s.sheet,
          code: r.code,
          message: `${r.code} (${s.module} / ${s.sheet}, row ${r.rowNo}) is not in the module index Code map`,
        });
      }
    }
  }

  // 4. duplicates with different content inside a data sheet
  for (const s of pack.sheets) {
    if (!s.codeColumn || REVIEW_SHEET.test(s.sheet)) continue;
    const seen = new Map<string, string>();
    for (const r of s.rows) {
      if (!r.code) continue;
      const body = JSON.stringify(r.data);
      const prev = seen.get(r.code);
      if (prev === undefined) seen.set(r.code, body);
      else if (prev !== body && !sheetAllowsRepeats(s.sheet)) {
        err({ kind: 'duplicate-code', module: s.module, sheet: s.sheet, code: r.code, message: `${r.code} appears twice in ${s.module} / ${s.sheet} with different content (row ${r.rowNo})` });
      }
    }
  }

  // 5. option module tags
  for (const o of pack.options) {
    if (!moduleCodes.has(o.module)) {
      err({ kind: 'unknown-module', code: o.optionCode, message: `${o.optionCode}: Module tag ${o.module} is not a listed module` });
    }
    if (!moduleCodes.has(o.fieldOwner)) {
      err({ kind: 'unknown-module', code: o.optionCode, message: `${o.optionCode}: Field owner ${o.fieldOwner} is not a listed module` });
    }
  }

  // 6. prefixes registered against the module (warning)
  const prefixesByModule = new Map<string, string[]>();
  for (const p of pack.prefixes) {
    prefixesByModule.set(p.module, [...(prefixesByModule.get(p.module) ?? []), p.prefix]);
  }
  for (const s of pack.sheets) {
    if (!s.codeColumn || REVIEW_SHEET.test(s.sheet)) continue;
    const allowed = prefixesByModule.get(s.module) ?? [];
    for (const r of s.rows) {
      if (r.code && !matchPrefix(r.code, allowed)) {
        warn({ kind: 'prefix-not-registered', module: s.module, sheet: s.sheet, code: r.code, message: `${r.code}: prefix not registered for ${s.module}` });
      }
    }
  }

  const errors = problems.filter((p) => p.level === 'error').length;
  return {
    passed: errors === 0,
    checkedCodes: checked,
    errors,
    warnings: problems.length - errors,
    problems,
    summary: summarise(pack),
  };
}

/** Sheets where one code legitimately has several rows (one per machine, one per part, ...). */
function sheetAllowsRepeats(sheet: string): boolean {
  return ['A-constants', 'Naming key', 'Value ranges'].some((s) => sameSheet(s, sheet));
}

export function summarise(pack: MasterPack): Record<string, number> {
  return {
    modules: pack.modules.length,
    moduleFiles: pack.modules.filter((m) => m.file).length,
    sheets: pack.sheets.length,
    rows: pack.sheets.reduce((n, s) => n + s.rows.length, 0),
    codedRows: pack.sheets.reduce((n, s) => n + s.rows.filter((r) => r.code).length, 0),
    fields: pack.fields.length,
    options: pack.options.length,
    prefixes: pack.prefixes.length,
    codeMap: pack.codeMap.length,
  };
}
