/**
 * ICD-10 eye codes. Since M3 the list lives in the OPH masters (sheets "ICD-10 eye codes",
 * ICD-#### items, and "ICD-10 suggestions", ICDW-### word rules). The server sends both to
 * the screens (/api/lists/icd10) and checks saved codes against them. This file only holds the
 * look-up logic, so the same rules run on the server and in the browser.
 */
export interface Icd10Code {
  code: string;
  title: string;
}

export interface Icd10Rule {
  /** Words of a diagnosis, as a case-insensitive pattern ("allergic conj|vernal|\\bvkc\\b"). */
  pattern: string;
  code: string;
}

export interface Icd10List {
  codes: Icd10Code[];
  rules: Icd10Rule[];
}

export interface Icd10 {
  list: Icd10Code[];
  title(code: string | null | undefined): string | null;
  isCode(code: string): boolean;
  /** Search by code ("H25", "h251") or words ("nuclear cat"). */
  search(q: string, limit?: number): Icd10Code[];
  /** First guess of the code for a diagnosis label, from the suggestion rules (first match wins). */
  suggest(label: string | null | undefined): string | null;
  /** Codes of the same 3-character block (H25.0 -> H25.x). */
  block(code: string): Icd10Code[];
}

export function makeIcd10(data: Icd10List): Icd10 {
  const byCode = new Map(data.codes.map((c) => [c.code, c.title]));
  const rules: [RegExp, string][] = [];
  for (const r of data.rules) {
    try {
      rules.push([new RegExp(r.pattern, 'i'), r.code]);
    } catch {
      // a pattern the masters got wrong is skipped rather than breaking the screen
    }
  }
  return {
    list: data.codes,
    title: (code) => (code ? byCode.get(code) ?? null : null),
    isCode: (code) => byCode.has(code),
    search(q, limit = 15) {
      const s = q.trim().toLowerCase();
      if (!s) return [];
      const compact = s.replace(/[^a-z0-9]/g, '');
      const words = s.split(/\s+/).filter(Boolean);
      const hits: (Icd10Code & { score: number })[] = [];
      for (const { code, title } of data.codes) {
        const c = code.toLowerCase().replace('.', '');
        const t = title.toLowerCase();
        let score = -1;
        if (/^[a-z]\d/.test(compact) && c.startsWith(compact)) score = 0;
        else if (words.every((w) => t.includes(w))) score = 1 + t.indexOf(words[0]!) / 100;
        if (score >= 0) hits.push({ code, title, score });
      }
      return hits
        .sort((a, b) => a.score - b.score || a.code.localeCompare(b.code))
        .slice(0, limit)
        .map(({ code, title }) => ({ code, title }));
    },
    suggest(label) {
      if (!label) return null;
      for (const [re, code] of rules) if (re.test(label)) return code;
      return null;
    },
    block: (code) => data.codes.filter((c) => c.code.slice(0, 3) === code.slice(0, 3)),
  };
}
