import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { api } from './api';
import { screenOf } from './screens';

/**
 * Print trail (user 18 Dec 2026, RUL-138): on every printed page, in 5 pt type in the page margins: organisation,
 * its head and branch at the top left; who printed it, on which PC and when at the top right; what it is and the
 * responsible doctor at the bottom left; "Page 2 of 3" at the bottom right. Table header rows repeat on each page.
 * Uses the page margin boxes of Chrome / Edge print, so it repeats on every page by itself.
 */
export type Trail = {
  on: boolean;
  doctorOnPrints: boolean;
  organisation: { name: string; legalName: string | null; registrationNo: string | null; gstin: string | null; head: string | null };
  branch: { name: string; code: string | null };
  doctor: { name: string; title: string | null; qualification: string | null; registrationNo: string | null; council: string | null; signatureLine: string | null; department: string | null; profile: boolean } | null;
  by: { name: string; username: string; role: string };
  workstation: string | null;
  at: string;
  ref: string;
};

/** What the current page prints: a bill, a visit document, or a screen report. */
function subject(path: string): { kind: string; id: string; ref: string } {
  const m = path.match(/^\/print\/([a-z-]+)\/([0-9a-f-]{36})/);
  if (m) return { kind: m[1] === 'bill' ? 'bill' : 'visit', id: m[2]!, ref: '' };
  const s = screenOf(path);
  return { kind: 'report', id: '', ref: s ? `${s.code} ${s.name}` : path };
}

export function useTrail() {
  const loc = useLocation();
  const s = subject(loc.pathname);
  return useQuery({
    queryKey: ['print-trail', s.kind, s.id, s.ref],
    queryFn: () => api<Trail>(`/api/print/trail?${new URLSearchParams(s)}`),
    staleTime: 30_000,
  });
}

const q = (t: string) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ')}"`;
const when = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function trailLines(t: Trail) {
  const o = t.organisation;
  const top = [o.legalName || o.name, o.head && `Head: ${o.head}`, `Branch: ${t.branch.name}${t.branch.code ? ` (${t.branch.code})` : ''}`, o.registrationNo && `Reg. ${o.registrationNo}`, o.gstin && `GSTIN ${o.gstin}`].filter(Boolean).join(' · ');
  const by = `Printed by ${t.by.name} (${t.by.username}, ${t.by.role})${t.workstation ? ` · PC ${t.workstation}` : ''} · ${when(t.at)}`;
  const d = t.doctor;
  const doc = d ? `Responsible doctor: ${[d.name, d.qualification, d.registrationNo && `Reg. ${d.registrationNo}${d.council ? ` (${d.council})` : ''}`, d.department].filter(Boolean).join(', ')}` : '';
  const bottom = [t.ref, doc].filter(Boolean).join(' · ');
  return { top, by, bottom };
}

/** Mount once on a print page or report; it only adds print CSS. */
export function PrintTrail() {
  const trail = useTrail();
  const t = trail.data;
  const lines = t?.on ? trailLines(t) : null;
  const small = 'font-size: 5pt; color: #555; font-family: Arial, sans-serif;';
  return (
    <style>{`
@page {
  ${lines ? `@top-left { content: ${q(lines.top)}; ${small} vertical-align: bottom; }
  @top-right { content: ${q(lines.by)}; ${small} vertical-align: bottom; }
  @bottom-left { content: ${q(lines.bottom)}; ${small} vertical-align: top; }` : ''}
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 6pt; color: #333; font-family: Arial, sans-serif; vertical-align: top; }
}
@media print {
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { break-inside: avoid; }
}`}</style>
  );
}
