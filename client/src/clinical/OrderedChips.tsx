import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { labelOf, useLabels, type Opt } from '../lists';

type Orders = Record<string, { mode: 'used' | 'fixed'; codes: string[]; by?: string; at?: string }>;

export function useBunchOrders() {
  return useQuery({ queryKey: ['lists', 'bunch-order'], queryFn: () => api<{ orders: Orders }>('/api/lists/bunch-order'), staleTime: 5 * 60_000 });
}

/** The clinic's most used options of a field, with counts (for "most used first"). */
export function useFrequent(field: string, limit: number, enabled = true) {
  return useQuery({
    queryKey: ['frequent', field, limit],
    enabled,
    staleTime: 10 * 60_000,
    queryFn: () => api<{ options: (Opt & { count: number })[] }>(`/api/lists/frequent?field=${field}&limit=${limit}`),
  });
}

/**
 * Tick boxes of a field in the clinic's chosen order (user request 16 Dec 2026): "Most used first"
 * follows how often the clinic picks each one; "Fixed order" keeps them where staff put them,
 * arranged by dragging with the mouse. The order is kept for the whole clinic, per field.
 */
export function OrderedChips({
  field,
  items,
  isOn,
  onToggle,
  disabled,
  canArrange,
  note,
  complete,
}: {
  field: string;
  /** Options in "most used first" order. */
  items: Opt[];
  isOn: (code: string) => boolean;
  onToggle: (code: string) => void;
  disabled?: boolean;
  canArrange: boolean;
  /** Small words before the order switch. */
  note?: string;
  /** items is the whole list: a fixed code no longer in it (retired) is left out. */
  complete?: boolean;
}) {
  const qc = useQueryClient();
  const orders = useBunchOrders();
  const saved = orders.data?.orders[field];
  const mode = saved?.mode ?? 'used';
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const fixedCodes = mode === 'fixed' ? (saved?.codes ?? []).filter((c) => !complete || items.some((i) => i.code === c)) : [];
  useLabels(fixedCodes);
  const shown: Opt[] =
    mode === 'fixed' && fixedCodes.length
      ? [...fixedCodes.map((c) => items.find((i) => i.code === c) ?? { code: c, label: labelOf(c) }), ...items.filter((i) => !fixedCodes.includes(i.code))]
      : items;
  const save = async (m: 'used' | 'fixed', codes: string[]) => {
    setErr('');
    try {
      const r = await api<{ orders: Orders }>('/api/lists/bunch-order', { method: 'PUT', body: { field, mode: m, codes } });
      qc.setQueryData(['lists', 'bunch-order'], r);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const drop = (target: string) => {
    if (!drag || drag === target) return;
    const codes = shown.map((o) => o.code).filter((c) => c !== drag);
    codes.splice(codes.indexOf(target), 0, drag);
    void save('fixed', codes);
  };
  const arranging = mode === 'fixed' && canArrange;
  return (
    <div className="ordered-chips">
      <div className="order-bar">
        {note && <span className="muted small">{note}</span>}
        {canArrange && (
          <select
            className="order-mode"
            value={mode}
            aria-label="Order of the tick boxes"
            title="Order of these tick boxes, for the whole clinic"
            onChange={(e) => void save(e.target.value as 'used' | 'fixed', e.target.value === 'fixed' ? (saved?.codes.length ? saved.codes : shown.map((o) => o.code)) : saved?.codes ?? [])}
          >
            <option value="used">most used first</option>
            <option value="fixed">fixed order (drag to arrange)</option>
          </select>
        )}
        {err && <span className="error small">{err}</span>}
      </div>
      <div className="chips">
        {shown.map((o) => (
          <label
            key={o.code}
            className={`chip ${isOn(o.code) ? 'on' : ''} ${arranging ? 'draggable' : ''} ${over === o.code && drag && drag !== o.code ? 'drop-here' : ''}`}
            draggable={arranging}
            onDragStart={(e) => (setDrag(o.code), e.dataTransfer.setData('text/plain', o.code), (e.dataTransfer.effectAllowed = 'move'))}
            onDragOver={(e) => arranging && drag && (e.preventDefault(), setOver(o.code))}
            onDragLeave={() => setOver((x) => (x === o.code ? null : x))}
            onDrop={(e) => (e.preventDefault(), drop(o.code), setDrag(null), setOver(null))}
            onDragEnd={() => (setDrag(null), setOver(null))}
            title={arranging ? 'Drag to move' : undefined}
          >
            {arranging && <span className="grip">⋮⋮</span>}
            <input type="checkbox" disabled={disabled} checked={isOn(o.code)} onChange={() => onToggle(o.code)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

/** Put the clinic's most used codes first, the rest in list order. */
export function byUse(opts: Opt[], used: { code: string; count: number }[] | undefined): Opt[] {
  if (!used) return opts;
  const rank = new Map(used.filter((u) => u.count > 0).map((u, i) => [u.code, i]));
  return [...opts].sort((a, b) => (rank.get(a.code) ?? 1e6) - (rank.get(b.code) ?? 1e6));
}
