import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText, fmtDate } from '../api';

export type OccItem = { code: string; label: string; local?: boolean };
type OccLists = { occupations: OccItem[]; vehicles: OccItem[] };

export function useOccupations() {
  return useQuery({ queryKey: ['lists', 'occupations'], queryFn: () => api<OccLists>('/api/lists/occupations'), staleTime: 5 * 60_000 });
}

const DRIVER = 'OCC-05';
/** Icons for what a driver drives (OCV-01..06). */
const VEHICLE_ICON: Record<string, string> = { 'OCV-01': '🏍️', 'OCV-02': '🚗', 'OCV-03': '🚌', 'OCV-04': '🚆', 'OCV-05': '✈️', 'OCV-06': '🚢' };
const shortVehicle = (label: string) => label.replace(/\s*\(.*\)$/, '').split(' / ')[0]!;

/** Words for the picked codes: "Teacher, Driver (🏍️ 🚗)". */
export function occupationText(codes: string[], lists?: OccLists): string {
  if (!lists) return codes.join(', ');
  const word = (c: string) => lists.occupations.find((o) => o.code === c)?.label ?? c;
  const veh = codes.filter((c) => c.startsWith('OCV-'));
  return codes
    .filter((c) => !c.startsWith('OCV-'))
    .map((c) => (c === DRIVER && veh.length ? `${word(c)} (${veh.map((v) => VEHICLE_ICON[v] ?? v).join(' ')})` : word(c)))
    .join(', ');
}

/**
 * Occupation picker (M3): several occupations can be ticked; Driver opens what they drive as icons
 * (bike, car, bus, train, aircraft, ship). "+ add to list" saves the clinic's own occupation.
 */
export function OccupationPicker({ value, onChange, disabled }: { value: string[]; onChange: (codes: string[]) => void; disabled?: boolean }) {
  const qc = useQueryClient();
  const lists = useOccupations();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const has = (c: string) => value.includes(c);
  const toggle = (c: string) => {
    if (has(c)) onChange(value.filter((x) => x !== c && !(c === DRIVER && x.startsWith('OCV-'))));
    else onChange([...value, c]);
  };
  const add = async () => {
    setErr('');
    try {
      const r = await api<{ occupation: OccItem; occupations: OccItem[] }>('/api/lists/occupations', { body: { label: text } });
      qc.setQueryData(['lists', 'occupations'], { ...(lists.data ?? { vehicles: [] }), occupations: r.occupations });
      if (!has(r.occupation.code)) onChange([...value, r.occupation.code]);
      setAdding(false);
      setText('');
    } catch (e) {
      setErr(errorText(e));
    }
  };
  if (!lists.data) return <span className="muted small">…</span>;
  return (
    <div className="occ-pick">
      <div className="chips">
        {lists.data.occupations.map((o) => (
          <button type="button" key={o.code} disabled={disabled} className={`chip ${has(o.code) ? 'on' : ''}`} onClick={() => toggle(o.code)}>
            {o.label}
          </button>
        ))}
        {!disabled &&
          (adding ? (
            <span className="row tight" style={{ margin: 0 }}>
              <input autoFocus value={text} placeholder="new occupation" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
              <button type="button" className="small primary" disabled={text.trim().length < 2} onClick={add}>
                Add
              </button>
              <button type="button" className="small" onClick={() => setAdding(false)}>
                ✕
              </button>
            </span>
          ) : (
            <button type="button" className="chip add" onClick={() => setAdding(true)}>
              + add to list
            </button>
          ))}
      </div>
      {has(DRIVER) && (
        <div className="vehicles" aria-label="Drives">
          <span className="muted small">Drives:</span>
          {lists.data.vehicles.map((v) => (
            <button type="button" key={v.code} disabled={disabled} title={v.label} className={`vehicle ${has(v.code) ? 'on' : ''}`} onClick={() => toggle(v.code)}>
              <span className="icon">{VEHICLE_ICON[v.code] ?? '•'}</span>
              <span className="small">{shortVehicle(v.label)}</span>
            </button>
          ))}
        </div>
      )}
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

/**
 * The patient's occupation on every working screen (visit: optometrist, physiotherapist,
 * counsellor, doctor). One shared value: whoever fills it first, everyone sees it and can add.
 * Saved at once, with who set it and when.
 */
export function OccupationLine({ patientId, canEdit }: { patientId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const lists = useOccupations();
  const q = useQuery({ queryKey: ['occupation', patientId], queryFn: () => api<{ codes: string[]; by: string | null; at: string | null }>(`/api/patients/${patientId}/occupation`) });
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const save = async (codes: string[]) => {
    setErr('');
    try {
      const r = await api<{ codes: string[]; by: string; at: string }>(`/api/patients/${patientId}/occupation`, { method: 'PUT', body: { codes } });
      qc.setQueryData(['occupation', patientId], r);
      qc.invalidateQueries({ queryKey: ['patient', patientId] });
    } catch (e) {
      setErr(errorText(e));
    }
  };
  if (!q.data) return null;
  const codes = q.data.codes;
  return (
    <div className="occ-line">
      <span className="muted">Occupation:</span> {codes.length ? <b>{occupationText(codes, lists.data)}</b> : <span className="muted">not recorded yet</span>}
      {q.data.by && (
        <span className="muted small">
          {' '}
          (by {q.data.by}, {fmtDate(q.data.at)})
        </span>
      )}
      {canEdit && (
        <button className="link small" onClick={() => setOpen(!open)}>
          {open ? 'done' : codes.length ? 'change / add' : 'select'}
        </button>
      )}
      {open && <OccupationPicker value={codes} onChange={save} />}
      {err && <span className="error small"> {err}</span>}
    </div>
  );
}
