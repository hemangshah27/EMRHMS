import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { Patient } from '../pages/Patients';
import { ageSex } from '../pages/Patients';

/**
 * Find a registered patient by name, mobile, patient ID or old ID. Type, then ↓ ↑ to move through the
 * results and Enter to pick (or click). Used on the new bill and on appointment booking.
 */
export function PatientFinder({ onPick, autoFocus, placeholder }: { onPick: (p: Patient) => void; autoFocus?: boolean; placeholder?: string }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const found = useQuery({ queryKey: ['patients', q, 8], enabled: q.trim().length >= 2, queryFn: () => api<{ patients: Patient[] }>(`/api/patients?q=${encodeURIComponent(q.trim())}&limit=8`) });
  const rows = q.trim().length >= 2 ? (found.data?.patients ?? []) : [];
  const pick = (p: Patient | undefined) => {
    if (!p) return;
    onPick(p);
    setQ('');
    setAt(0);
  };
  return (
    <div className="search-pick wide finder" data-own-enter>
      <input
        autoFocus={autoFocus}
        value={q}
        placeholder={placeholder ?? 'Name, mobile, patient ID or old ID'}
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, rows.length - 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(at - 1, 0)));
          else if (e.key === 'Enter' && rows.length) (e.preventDefault(), pick(rows[at]));
          else if (e.key === 'Escape') setQ('');
        }}
        role="combobox"
        aria-expanded={rows.length > 0}
      />
      {rows.length > 0 && (
        <ul className="dropdown" role="listbox">
          {rows.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === at} className={i === at ? 'active' : ''} onMouseEnter={() => setAt(i)} onMouseDown={(e) => (e.preventDefault(), pick(p))}>
              <strong>{p.name}</strong> <span className="muted">{ageSex(p)}</span> <span className="code">{p.patientNo}</span> <span className="muted">{p.mobile ?? ''}</span>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && found.data && !rows.length && <div className="muted small">Nobody found. Register the patient first on R2 Patients.</div>}
    </div>
  );
}
