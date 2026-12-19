import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { labelOf, useLabels, useRules, type Opt } from '../lists';

type Mode = 'used' | 'fixed' | 'az' | 'topic';
type Orders = Record<string, { mode: Mode; codes: string[]; by?: string; at?: string }>;
/** Headings over a tick list (CORE "Tick list topics"). */
export type TickTopic = { code: string; field: string; topic: string; options: string[] };

/** A list this long gets a search box and a Chosen line (RUL-106). */
const LONG = 10;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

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
  topics,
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
  /** topic headings for this field (sort "by topic") */
  topics?: TickTopic[];
}) {
  const rules = useRules();
  const helpers = rules.on('RUL-106', true);
  const [q, setQ] = useState('');
  const qc = useQueryClient();
  const orders = useBunchOrders();
  const saved = orders.data?.orders[field];
  const hasTopics = helpers && !!topics?.some((t) => t.options.some((c) => items.some((i) => i.code === c)));
  const savedMode = saved?.mode ?? (hasTopics ? 'topic' : 'used');
  const mode: Mode = (savedMode === 'topic' && !hasTopics) || (!helpers && (savedMode === 'az' || savedMode === 'topic')) ? 'used' : savedMode;
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const fixedCodes = mode === 'fixed' ? (saved?.codes ?? []).filter((c) => !complete || items.some((i) => i.code === c)) : [];
  useLabels(fixedCodes);
  const ordered: Opt[] =
    mode === 'fixed' && fixedCodes.length
      ? [...fixedCodes.map((c) => items.find((i) => i.code === c) ?? { code: c, label: labelOf(c) }), ...items.filter((i) => !fixedCodes.includes(i.code))]
      : mode === 'az'
        ? [...items].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
        : items;
  // search: every word typed must be in the label (any order); the code works too
  const words = norm(q).split(' ').filter(Boolean);
  const shown = words.length ? ordered.filter((o) => words.every((w) => norm(o.label).includes(w) || o.code.toLowerCase().includes(w))) : ordered;
  const long = helpers && items.length > LONG;
  const chosen = long ? items.filter((o) => isOn(o.code)) : [];
  const save = async (m: Mode, codes: string[]) => {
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
  const arranging = mode === 'fixed' && canArrange && !words.length;
  const chip = (o: Opt) => (
    <label
      key={o.code}
      className={`chip ${isOn(o.code) ? 'on' : ''} ${arranging ? 'draggable' : ''} ${over === o.code && drag && drag !== o.code ? 'drop-here' : ''}`}
      draggable={arranging}
      onDragStart={(e) => (setDrag(o.code), e.dataTransfer.setData('text/plain', o.code), (e.dataTransfer.effectAllowed = 'move'))}
      onDragOver={(e) => arranging && drag && (e.preventDefault(), setOver(o.code))}
      onDragLeave={() => setOver((x) => (x === o.code ? null : x))}
      onDrop={(e) => (e.preventDefault(), drop(o.code), setDrag(null), setOver(null))}
      onDragEnd={() => (setDrag(null), setOver(null))}
      title={arranging ? 'Drag to move' : o.label.length > 70 ? o.label : undefined}
    >
      {arranging && <span className="grip">⋮⋮</span>}
      <input type="checkbox" disabled={disabled} checked={isOn(o.code)} onChange={() => onToggle(o.code)} />
      {o.label}
    </label>
  );
  // by topic: a heading per topic (in the masters' order), options inside in most used order; the rest under Other
  let body: ReactNode;
  if (mode === 'topic' && topics) {
    const mine = topics.filter((t) => t.field === field);
    const placed = new Set(mine.flatMap((t) => t.options));
    const sections = [
      ...mine.map((t) => ({ key: t.code, title: t.topic, opts: shown.filter((o) => t.options.includes(o.code)) })),
      { key: 'other', title: 'Other', opts: shown.filter((o) => !placed.has(o.code)) },
    ].filter((x) => x.opts.length);
    body = (
      <div className="chip-topics">
        {sections.map((x) => (
          <div key={x.key} className="chip-topic">
            <div className="chip-topic-title">
              {x.title} <span className="muted">{x.opts.filter((o) => isOn(o.code)).length ? `· ${x.opts.filter((o) => isOn(o.code)).length} chosen` : ''}</span>
            </div>
            <div className="chips">{x.opts.map(chip)}</div>
          </div>
        ))}
      </div>
    );
  } else body = <div className="chips">{shown.map(chip)}</div>;
  return (
    <div className="ordered-chips">
      <div className="order-bar">
        {note && <span className="muted small">{note}</span>}
        {long && (
          <input
            className="chip-search"
            type="search"
            value={q}
            placeholder={`search ${items.length}…`}
            title="Type words from the advice: Enter ticks the first match, Esc clears"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (q) e.preventDefault();
                setQ('');
              }
              if (e.key === 'Enter' && words.length) {
                e.preventDefault();
                const first = shown.find((o) => !isOn(o.code)) ?? shown[0];
                if (first && !disabled) onToggle(first.code);
                setQ('');
              }
            }}
          />
        )}
        {canArrange && (
          <select
            className="order-mode"
            value={mode}
            aria-label="Order of the tick boxes"
            title="Order of these tick boxes, for the whole clinic"
            onChange={(e) => void save(e.target.value as Mode, e.target.value === 'fixed' ? (saved?.codes.length ? saved.codes : ordered.map((o) => o.code)) : saved?.codes ?? [])}
          >
            {hasTopics && <option value="topic">by topic</option>}
            <option value="used">most used first</option>
            {helpers && <option value="az">A to Z</option>}
            <option value="fixed">fixed order (drag to arrange)</option>
          </select>
        )}
        {err && <span className="error small">{err}</span>}
      </div>
      {long && chosen.length > 0 && (
        <div className="chosen-line small">
          <b>Chosen ({chosen.length}):</b>{' '}
          {chosen.map((o, n) => (
            <span key={o.code}>
              {n > 0 && ' · '}
              {o.label.length > 60 ? `${o.label.slice(0, 57)}…` : o.label}
              {!disabled && (
                <button className="link small" tabIndex={-1} title="Untick" onClick={() => onToggle(o.code)}>
                  ✕
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {body}
      {words.length > 0 && !shown.length && <div className="muted small">Nothing matches “{q}”.</div>}
    </div>
  );
}

/** Put the clinic's most used codes first, the rest in list order. */
export function byUse(opts: Opt[], used: { code: string; count: number }[] | undefined): Opt[] {
  if (!used) return opts;
  const rank = new Map(used.filter((u) => u.count > 0).map((u, i) => [u.code, i]));
  return [...opts].sort((a, b) => (rank.get(a.code) ?? 1e6) - (rank.get(b.code) ?? 1e6));
}
