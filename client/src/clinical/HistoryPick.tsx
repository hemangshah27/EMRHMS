import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { relativeShort } from '@avc/shared';
import { api, errorText } from '../api';
import { labelOf, type Opt } from '../lists';

export type QuickGroup = { code: string; field: string; group: string; pinned: boolean; options: string[] };

export function useQuickPicks() {
  return useQuery({ queryKey: ['lists', 'quick'], queryFn: () => api<{ groups: QuickGroup[] }>('/api/lists/quick'), staleTime: 5 * 60_000 });
}

/** Every typed word somewhere in the words, any order. */
const matches = (label: string, q: string) => q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => label.toLowerCase().includes(w));

/**
 * A long tick list made short (masters CORE "Quick picks"): the common items as tick boxes in
 * groups, anything else one search away. A picked item that is not in the short list can be
 * pinned to it for the whole clinic with one click.
 */
export function QuickTickPick({ field, opts, groups, picked, onChange, editable, canPin }: { field: string; opts: Opt[]; groups: QuickGroup[]; picked: string[]; onChange: (codes: string[]) => void; editable: boolean; canPin: boolean }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const shown = new Set(groups.flatMap((g) => g.options));
  const extra = picked.filter((c) => !shown.has(c));
  const toggle = (c: string) => onChange(picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c]);
  const pin = async (code: string, on: boolean) => {
    setErr('');
    try {
      const r = await api<{ groups: QuickGroup[] }>('/api/lists/quick-pin', { body: { field, code, pin: on } });
      qc.setQueryData(['lists', 'quick'], r);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const found = q.trim().length >= 2 ? opts.filter((o) => !picked.includes(o.code) && matches(o.label, q)).slice(0, 12) : [];
  return (
    <div className="quick-pick">
      {groups.map((g) => (
        <div key={g.code} className="quick-group">
          <span className="quick-label">{g.group}</span>
          <span className="chips">
            {g.options
              .filter((c) => opts.some((o) => o.code === c) || picked.includes(c))
              .map((c) => (
                <label key={c} className={`chip ${picked.includes(c) ? 'on' : ''}`}>
                  <input type="checkbox" disabled={!editable} checked={picked.includes(c)} onChange={() => toggle(c)} />
                  {labelOf(c)}
                  {g.pinned && canPin && editable && (
                    <button className="link" title="Take off the short list" onClick={(e) => (e.preventDefault(), pin(c, false))}>
                      ✕
                    </button>
                  )}
                </label>
              ))}
          </span>
        </div>
      ))}
      {extra.length > 0 && (
        <div className="quick-group">
          <span className="quick-label">Also picked</span>
          <span className="chips">
            {extra.map((c) => (
              <span key={c} className="chip on">
                {labelOf(c)}
                {editable && (
                  <button className="link" title="Remove" onClick={() => toggle(c)}>
                    ✕
                  </button>
                )}
                {editable && canPin && (
                  <button className="link small" title="Show this as a tick box from now on, for every patient" onClick={() => pin(c, true)}>
                    + add to tick list
                  </button>
                )}
              </span>
            ))}
          </span>
        </div>
      )}
      {editable && (
        <div className="quick-search">
          <input value={q} placeholder="search more…" onChange={(e) => setQ(e.target.value)} />
          {found.length > 0 && (
            <span className="chips">
              {found.map((o) => (
                <button key={o.code} className="chip" onClick={() => (toggle(o.code), setQ(''))}>
                  + {o.label}
                </button>
              ))}
            </span>
          )}
          {q.trim().length >= 2 && !found.length && <span className="muted small">nothing found</span>}
        </div>
      )}
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };

/**
 * Family history: tick a condition, then tick who in the family has it (F, M, Bro, Sis, Sib, S, D).
 * Each ticked condition is its own entry (HX-03 + HX-04 relatives), so the record says who has what.
 */
export function FamilyEditor({ rows, conditions, relatives, order, editable, onChange, onAdd, onRemove }: {
  rows: { values: Val[]; i: number }[];
  conditions: Opt[];
  relatives: Opt[];
  order: string[];
  editable: boolean;
  onChange: (i: number, v: Val[]) => void;
  onAdd: (v: Val[]) => void;
  onRemove: (i: number) => void;
}) {
  const rowOf = (code: string) => rows.find((r) => r.values.some((v) => v.field === 'HX-03' && v.code === code));
  // the short list from the masters (Quick picks); without one, every condition
  const listed = order.length ? order.filter((c) => conditions.some((o) => o.code === c)) : conditions.map((o) => o.code);
  const savedOnly = rows.flatMap((r) => r.values.filter((v) => v.field === 'HX-03' && v.code && !listed.includes(v.code)).map((v) => v.code!));
  // the short chips: Father (F) ... and Sibling (Sib) first, broader words last
  const ORDER = ['F', 'M', 'Bro', 'Sis', 'Sib', 'S', 'D'];
  const rank = (o: Opt) => {
    const i = ORDER.indexOf(relativeShort(o.label));
    return i < 0 ? 99 : i;
  };
  const rel = [...relatives].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
  return (
    <div className="family">
      {[...listed, ...savedOnly].map((c) => {
        const r = rowOf(c);
        const who = r ? r.values.filter((v) => v.field === 'HX-04').map((v) => v.code!) : [];
        const none = /no family history/i.test(labelOf(c));
        return (
          <div key={c} className={`family-row ${r ? 'on' : ''}`}>
            <label className={`chip ${r ? 'on' : ''}`}>
              <input type="checkbox" disabled={!editable} checked={!!r} onChange={() => (r ? onRemove(r.i) : onAdd([{ field: 'HX-03', code: c }]))} />
              {labelOf(c).replace(/^H\/O\s+/i, '')}
            </label>
            {r && !none && (
              <span className="rel-chips" aria-label="Who in the family">
                {rel.map((o) => {
                  const on = who.includes(o.code);
                  return (
                    <button
                      key={o.code}
                      type="button"
                      className={`rel ${on ? 'on' : ''}`}
                      disabled={!editable}
                      title={o.label}
                      onClick={() => onChange(r.i, on ? r.values.filter((v) => !(v.field === 'HX-04' && v.code === o.code)) : [...r.values, { field: 'HX-04', code: o.code }])}
                    >
                      {relativeShort(o.label)}
                    </button>
                  );
                })}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
