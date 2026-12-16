import { createContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { mergePrintWords, PRINT_LANGS, type PrintLang, type PrintWordOverrides } from '@avc/shared';
import { api, fmtDate } from '../api';

type PrintMarkRow = { lang: string; by: string; at: string; count: number };

export function usePrints(visitId: string) {
  return useQuery({ queryKey: ['prints', visitId], queryFn: () => api<{ prints: Record<string, PrintMarkRow> }>(`/api/visits/${visitId}/prints`), refetchInterval: 20_000 });
}

export type PrintWordsReply = { words: PrintWordOverrides; drafts: PrintWordOverrides };

/** Print words for prints: masters drafts with the clinic's corrections on top. */
export function usePrintWords() {
  return useQuery({
    queryKey: ['print-words'],
    queryFn: () => api<PrintWordsReply>('/api/settings/print-words'),
    staleTime: 5 * 60_000,
    // masters drafts with the clinic's corrections on top
    select: (r) => ({ words: mergePrintWords(r.drafts, r.words) }),
  });
}

/** Record a print once the print dialog closes (called by the print pages). */
export function logPrint(visitId: string, what: string, lang: string) {
  void api(`/api/visits/${visitId}/prints`, { body: { what, lang } }).catch(() => undefined);
}

/** State of a section's print: not printed, printed, or changed since it was printed. */
export function printState(p: PrintMarkRow | undefined, changedAt: string | null | undefined): 'none' | 'printed' | 'stale' {
  if (!p) return 'none';
  if (changedAt && new Date(changedAt) > new Date(p.at)) return 'stale';
  return 'printed';
}

/**
 * Print button for one section, with a colour mark once printed (green), or amber when the
 * section was changed after its last print. Opens the section's own print in a new tab.
 */
export function SectionPrintButton({ visitId, what, lang, mark, changedAt }: { visitId: string; what: string; lang?: PrintLang; mark?: PrintMarkRow; changedAt?: string | null }) {
  const state = printState(mark, changedAt);
  const langLabel = (c: string) => (c === 'en' ? '' : ` (${PRINT_LANGS.find((l) => l.code === c)?.label.split(' ')[0] ?? c})`);
  return (
    <span className="row tight" style={{ margin: 0 }}>
      {state !== 'none' && mark && (
        <span className={`print-mark ${state}`} title={`Printed ${mark.count} time${mark.count > 1 ? 's' : ''}`}>
          {state === 'printed' ? '✓ Printed' : '⚠ Changed after print'} {fmtDate(mark.at)} · {mark.by}
          {langLabel(mark.lang)}
        </span>
      )}
      <button className="small" tabIndex={-1} onClick={() => window.open(`/print/section/${visitId}?key=${encodeURIComponent(what)}${lang && lang !== 'en' ? `&lang=${lang}` : ''}`, '_blank')} title="Print this section only">
        🖨 Print
      </button>
    </span>
  );
}

/** Language switch shown on print pages (not printed). */
export function LangSwitch({ value, onChange }: { value: PrintLang; onChange: (l: PrintLang) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as PrintLang)} aria-label="Print language">
      {PRINT_LANGS.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

/** The visit open on screen (lets the eye cards show their print button). */
export const VisitIdContext = createContext<string | null>(null);
