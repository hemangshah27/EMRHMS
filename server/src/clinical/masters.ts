/**
 * M3 master look-ups: rule words, workups, grading scales and the ICD-10 eye list, read from the
 * master tables (loaded from the OPH / OPT / CORE workbooks). Kept for a minute so a busy OPD
 * does not read the same sheets for every patient; a masters reload shows within that minute.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { makeIcd10, parseValueSpec, workupItemType, type Icd10, type RuleText, type ValueSpec } from '@avc/shared';
import type { DbOrTx } from '../db/index.js';
import { masterItem, masterOption } from '../db/schema.js';

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? null : String(v).trim() || null);

let cache: { at: number; key: string; value: unknown }[] = [];
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.find((c) => c.key === key && now - c.at < 60_000);
  if (hit) return hit.value as T;
  const value = await load();
  cache = [...cache.filter((c) => c.key !== key), { at: now, key, value }];
  return value;
}
/** Forget cached masters (after a masters reload, and in tests). */
export function clearClinicalMasters() {
  cache = [];
}

export async function sheetRows(db: DbOrTx, sheet: string, modules?: string[]): Promise<{ module: string; code: string | null; data: Row }[]> {
  const rows = await db
    .select({ module: masterItem.module, code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.sheet, sheet), modules ? inArray(masterItem.module, modules) : undefined))
    .orderBy(asc(masterItem.module), asc(masterItem.rowNo));
  return rows.map((r) => ({ module: r.module, code: r.code, data: r.data as Row }));
}

/** Smart assist and rule words of the switched-on modules. */
export function ruleTexts(db: DbOrTx, modules: string[]): Promise<{ texts: Map<string, RuleText>; redFlags: RuleText[] }> {
  return cached(`rules:${modules.join(',')}`, async () => {
    const texts = new Map<string, RuleText>();
    for (const r of await sheetRows(db, 'Smart assist', modules)) {
      const code = s(r.data['Rule code']);
      if (!code) continue;
      texts.set(code, {
        code,
        area: s(r.data['Area']),
        type: 'Smart assist',
        when: s(r.data['When (input)']) ?? '',
        clue: s(r.data['Clue shown']) ?? code,
        diagnosis: s(r.data['Suggested diagnosis']),
        advice: s(r.data['Suggested advice / education']),
        next: s(r.data['Next step and follow-up']),
        strength: 'Suggest (doctor confirms)',
        basis: s(r.data['Basis']),
      });
    }
    const redFlags: RuleText[] = [];
    for (const r of await sheetRows(db, 'Rules and alerts', modules)) {
      const code = s(r.data['Rule code']);
      const type = s(r.data['Type']);
      if (!code || type === 'Smart assist') continue;
      const t: RuleText = {
        code,
        area: s(r.data['Module']),
        type,
        when: s(r.data['When (condition)']) ?? '',
        clue: (s(r.data['Then (action)']) ?? '').replace(/\.$/, ''),
        diagnosis: null,
        advice: null,
        next: null,
        strength: s(r.data['Strength']),
        basis: s(r.data['Source section']),
      };
      if (code.startsWith('FC-')) {
        texts.set(code, { ...t, clue: t.when, next: t.clue });
      } else if (type && /red-flag|clinical rule/i.test(type)) {
        if (t.clue === 'Show red-flag alert (urgent review)') t.clue = 'urgent review';
        redFlags.push(t);
      }
    }
    return { texts, redFlags };
  });
}

export interface WorkupDef {
  code: string;
  diagnosis: string;
  links: string | null;
  followUp: string | null;
  items: { code: string; type: 'S' | 'G' | 'I' | 'V'; text: string; spec: ValueSpec | null }[];
}

/** Diagnosis workups with their items; result values come with unit, usual range and answers. */
export function workupDefs(db: DbOrTx): Promise<WorkupDef[]> {
  return cached('workups', async () => {
    const defs = new Map<string, WorkupDef>();
    for (const r of await sheetRows(db, 'Diagnosis workups', ['OPH'])) {
      const code = s(r.data['Workup code']);
      if (!code) continue;
      defs.set(code, { code, diagnosis: s(r.data['Diagnosis']) ?? code, links: s(r.data['Links (GR scales, SA rules, FC checks)']), followUp: s(r.data['Follow-up']), items: [] });
    }
    for (const r of await sheetRows(db, 'Workup items', ['OPH'])) {
      const code = s(r.data['Item code']);
      const w = defs.get(s(r.data['Workup']) ?? '');
      const type = code ? workupItemType(code) : null;
      if (!code || !w || !type) continue;
      const text = s(r.data['Item']) ?? code;
      w.items.push({ code, type, text, spec: type === 'V' ? parseValueSpec(text) : null });
    }
    return [...defs.values()];
  });
}

export interface ScaleDef {
  field: string;
  scale: string;
  group: string;
  source: string | null;
  options: { code: string; label: string; criteria: string | null; next: string | null }[];
}

/** Grading scales (GR-xx) with criteria help, from "Grading help". */
export function scaleDefs(db: DbOrTx): Promise<ScaleDef[]> {
  return cached('scales', async () => {
    const by = new Map<string, ScaleDef>();
    for (const r of await sheetRows(db, 'Grading help', ['OPH'])) {
      const code = s(r.data['Option code']);
      const field = s(r.data['Field code']);
      if (!code || !field) continue;
      const def = by.get(field) ?? { field, scale: s(r.data['Scale']) ?? field, group: s(r.data['Group']) ?? '', source: s(r.data['Source']), options: [] };
      def.options.push({ code, label: s(r.data['Stage / option']) ?? code, criteria: s(r.data['Criteria and signs (help text)']), next: s(r.data['Suggested next step']) });
      by.set(field, def);
    }
    // Only Active options of the GR fields are offered.
    const active = await db.select({ code: masterOption.optionCode }).from(masterOption).where(and(sql`${masterOption.fieldCode} like 'GR-%'`, eq(masterOption.status, 'Active')));
    const ok = new Set(active.map((a) => a.code));
    for (const d of by.values()) d.options = d.options.filter((o) => ok.has(o.code) || !ok.size);
    return [...by.values()];
  });
}

/** The ICD-10 eye list and its suggestion rules (OPH masters). */
export function icd10(db: DbOrTx): Promise<{ data: { codes: { code: string; title: string }[]; rules: { pattern: string; code: string }[] }; lookup: Icd10 }> {
  return cached('icd10', async () => {
    const codes = (await sheetRows(db, 'ICD-10 eye codes', ['OPH']))
      .filter((r) => (s(r.data['Status']) ?? 'Active') === 'Active')
      .map((r) => ({ code: s(r.data['ICD-10 code'])!, title: s(r.data['Title']) ?? '' }))
      .filter((c) => c.code);
    const rules = (await sheetRows(db, 'ICD-10 suggestions', ['OPH']))
      .map((r) => ({ pattern: s(r.data['Diagnosis words (pattern, any case)'])!, code: s(r.data['ICD-10 code'])! }))
      .filter((r) => r.pattern && r.code);
    const data = { codes, rules };
    return { data, lookup: makeIcd10(data) };
  });
}

/** Words of option codes, retired ones included. */
export async function labelsOf(db: DbOrTx, codes: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const need = [...new Set(codes.filter(Boolean))];
  for (let i = 0; i < need.length; i += 1000) {
    const part = need.slice(i, i + 1000);
    const rows = await db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(inArray(masterOption.optionCode, part));
    for (const r of rows) out.set(r.code, r.label);
  }
  return out;
}
