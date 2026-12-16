import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText, fmtDate } from '../api';
import { OrderedChips } from './OrderedChips';

export type Charge = { id: string; code: string; label: string; qty: number; note: string | null; rate: number | null; by: string; at: string; billed: boolean; billId: string | null };
type Service = { code: string; label: string; rate: number | null; active: boolean };

export function useVisitCharges(visitId: string | null | undefined) {
  return useQuery({ queryKey: ['charges', visitId], enabled: !!visitId, queryFn: () => api<{ charges: Charge[] }>(`/api/visits/${visitId}/charges`) });
}

/**
 * Procedures and services done in this visit (user request 16 Dec 2026): the optometrist or doctor
 * ticks them here; reception finds them already on the bill. Billed ones are locked.
 */
export function ChargesCard({ visitId, canEdit }: { visitId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useVisitCharges(visitId);
  const services = useQuery({ queryKey: ['rates'], queryFn: () => api<{ services: Service[] }>('/api/settings/rates') });
  const [err, setErr] = useState('');
  if (!q.data || !services.data) return null;
  const open = q.data.charges.filter((c) => !c.billed);
  const billed = q.data.charges.filter((c) => c.billed);
  const save = async (items: { code: string; qty: number; note?: string | null }[]) => {
    setErr('');
    try {
      const r = await api<{ charges: Charge[] }>(`/api/visits/${visitId}/charges`, { method: 'PUT', body: { items } });
      qc.setQueryData(['charges', visitId], r);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const list = open.map((c) => ({ code: c.code, qty: c.qty, note: c.note }));
  const has = (code: string) => open.some((c) => c.code === code);
  const toggle = (code: string) => void save(has(code) ? list.filter((c) => c.code !== code) : [...list, { code, qty: 1 }]);
  const setQty = (code: string, qty: number) => void save(list.map((c) => (c.code === code ? { ...c, qty } : c)));
  return (
    <section className="card section charges" id="CHARGES">
      <div className="row between">
        <h3>Procedures done today (for billing)</h3>
        <span className="muted small">Ticked items appear on the bill at reception</span>
      </div>
      {canEdit && (
        <OrderedChips field="BL-01" items={services.data.services.filter((s) => s.active)} canArrange={canEdit} complete isOn={has} onToggle={toggle} disabled={!canEdit} />
      )}
      {(open.length > 0 || billed.length > 0) && (
        <table className="data small" style={{ marginTop: '0.5rem' }}>
          <tbody>
            {[...open, ...billed].map((c) => (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td>
                  {c.billed || !canEdit ? (
                    `× ${c.qty}`
                  ) : (
                    <input className="charge-qty" inputMode="numeric" defaultValue={c.qty} onBlur={(e) => Number(e.target.value) !== c.qty && setQty(c.code, Math.max(1, Number(e.target.value) || 1))} aria-label="Quantity" />
                  )}
                </td>
                <td>{c.rate != null ? `₹ ${c.rate * c.qty}` : <span className="muted">rate at billing</span>}</td>
                <td className="muted small">
                  {c.by}, {fmtDate(c.at)}
                </td>
                <td>{c.billed ? <span className="print-mark printed">billed</span> : <span className="print-mark stale">to bill</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <div className="error small">{err}</div>}
    </section>
  );
}
