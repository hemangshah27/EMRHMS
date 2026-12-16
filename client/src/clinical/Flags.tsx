import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText, fmtDate } from '../api';
import { useCoreLists } from '../lists';

/* ------------------------------------------------------------------ reason for visit */

/** Reason for visit as tick boxes (several allowed). Used at registration and on the visit. */
export function ReasonPicker({ value, onChange, disabled }: { value: string[]; onChange: (codes: string[]) => void; disabled?: boolean }) {
  const lists = useCoreLists();
  if (!lists.data) return <span className="muted small">…</span>;
  const has = (c: string) => value.includes(c);
  return (
    <div className="chips reason-pick">
      {lists.data.visitReasons.map((o) => (
        <label key={o.code} className={`chip check ${has(o.code) ? 'on' : ''}`}>
          <input type="checkbox" disabled={disabled} checked={has(o.code)} onChange={() => onChange(has(o.code) ? value.filter((x) => x !== o.code) : [...value, o.code])} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function reasonText(codes: string[], labels: { code: string; label: string }[] | undefined) {
  return codes.map((c) => labels?.find((o) => o.code === c)?.label ?? c).join(', ');
}

/**
 * Reason for visit on the visit screen: one shared value. Reception sets it; the optometrist,
 * counsellor or doctor can change it and every screen shows the same, with who changed it last.
 */
export function ReasonLine({ visitId, canEdit }: { visitId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const lists = useCoreLists();
  const q = useQuery({ queryKey: ['reasons', visitId], queryFn: () => api<{ codes: string[]; by: string | null; at: string | null }>(`/api/visits/${visitId}/reasons`) });
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const save = async (codes: string[]) => {
    setErr('');
    try {
      const r = await api<{ codes: string[]; by: string; at: string }>(`/api/visits/${visitId}/reasons`, { method: 'PUT', body: { reasons: codes } });
      qc.setQueryData(['reasons', visitId], r);
      qc.invalidateQueries({ queryKey: ['visit', visitId] });
      qc.invalidateQueries({ queryKey: ['queue'] });
    } catch (e) {
      setErr(errorText(e));
    }
  };
  if (!q.data) return null;
  const codes = q.data.codes;
  return (
    <div className="occ-line">
      <span className="muted">Reason for visit:</span> {codes.length ? <b>{reasonText(codes, lists.data?.visitReasons)}</b> : <span className="muted">not recorded yet</span>}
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
      {open && <ReasonPicker value={codes} onChange={save} />}
      {err && <span className="error small"> {err}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ attention flags */

/** A day (yyyy-mm-dd) without the time. */
export function fmtDay(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export type FlagKind = { code: string; label: string; module: string; when: string; recallDays: number | null; note: string };
export type FlagNote = { id: string; outcome: string | null; outcomeLabel: string | null; note: string | null; by: string; at: string };
export type Flag = {
  id: string;
  patientId: string;
  visitId: string | null;
  code: string;
  label: string;
  module: string;
  note: string | null;
  status: 'open' | 'resolved';
  dueDate: string | null;
  overdue: boolean;
  raisedBy: string;
  raisedAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolution: string | null;
  patient: { patientNo: string; name: string; mobile: string | null; sex: string | null; dob: string | null; city: string | null };
  notes: FlagNote[];
};

export function useFlagLists() {
  return useQuery({
    queryKey: ['lists', 'flags'],
    queryFn: () => api<{ flags: FlagKind[]; outcomes: { code: string; label: string }[] }>('/api/lists/flags'),
    staleTime: 5 * 60_000,
  });
}

export function usePatientFlags(patientId: string) {
  return useQuery({ queryKey: ['flags', patientId], queryFn: () => api<{ flags: Flag[] }>(`/api/patients/${patientId}/flags`) });
}

/** Raise a flag (also used by the smart assist "Flag for follow-up" button). */
export async function raiseFlag(patientId: string, body: { code: string; note?: string | null; visitId?: string | null; dueDate?: string | null }) {
  return api<{ flag: Flag; existing: boolean }>(`/api/patients/${patientId}/flags`, { body });
}

/** Follow-up remark and resolve controls for one flag. Shared by the patient line and the recall list. */
export function FlagActions({ flag, canEdit, onChange }: { flag: Flag; canEdit: boolean; onChange: (f: Flag) => void }) {
  const lists = useFlagLists();
  const [mode, setMode] = useState<'' | 'note' | 'resolve'>('');
  const [outcome, setOutcome] = useState('');
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [err, setErr] = useState('');
  const reset = () => {
    setMode('');
    setOutcome('');
    setText('');
    setDue('');
  };
  const send = async () => {
    setErr('');
    try {
      const r =
        mode === 'resolve'
          ? await api<{ flag: Flag }>(`/api/flags/${flag.id}/resolve`, { body: { resolution: text } })
          : await api<{ flag: Flag }>(`/api/flags/${flag.id}/notes`, { body: { outcome: outcome || null, note: text || null, dueDate: due || null } });
      onChange(r.flag);
      reset();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const reopen = async () => {
    setErr('');
    try {
      onChange((await api<{ flag: Flag }>(`/api/flags/${flag.id}/reopen`, { body: {} })).flag);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <div className="flag-actions">
      {flag.notes.length > 0 && (
        <ul className="flag-notes">
          {flag.notes.map((n) => (
            <li key={n.id}>
              <span className="muted small">
                {fmtDate(n.at)} · {n.by}:
              </span>{' '}
              {n.outcomeLabel && <b>{n.outcomeLabel}</b>}
              {n.outcomeLabel && n.note ? '. ' : ''}
              {n.note}
            </li>
          ))}
        </ul>
      )}
      {flag.status === 'resolved' && (
        <div className="small">
          <b>Resolved</b> by {flag.resolvedBy}, {fmtDate(flag.resolvedAt)}: {flag.resolution}{' '}
          {canEdit && (
            <button className="link small" onClick={reopen}>
              reopen
            </button>
          )}
        </div>
      )}
      {canEdit && flag.status === 'open' && !mode && (
        <span className="row tight" style={{ margin: 0 }}>
          <button className="small" onClick={() => setMode('note')}>
            + Follow-up remark
          </button>
          <button className="small" onClick={() => setMode('resolve')}>
            ✓ Resolve
          </button>
        </span>
      )}
      {mode && (
        <div className="flag-form">
          {mode === 'note' && (
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="What was done">
              <option value="">What was done…</option>
              {lists.data?.outcomes.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          <input autoFocus value={text} placeholder={mode === 'resolve' ? 'How it was resolved (e.g. surgery done on 2 Jan)' : 'Remark'} onChange={(e) => setText(e.target.value)} style={{ minWidth: 260 }} />
          {mode === 'note' && (
            <label className="small muted">
              next recall <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
          )}
          <button className="small primary" onClick={send} disabled={mode === 'resolve' ? text.trim().length < 2 : !outcome && !text.trim()}>
            Save
          </button>
          <button className="small" onClick={reset}>
            Cancel
          </button>
        </div>
      )}
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

/**
 * Attention flags of the patient on the visit and patient screens: open ones stand out, with
 * follow-up remarks and resolve; anyone who sees the patient can raise a new one.
 */
export function FlagsLine({ patientId, visitId, canEdit }: { patientId: string; visitId?: string | null; canEdit: boolean }) {
  const qc = useQueryClient();
  const lists = useFlagLists();
  const q = usePatientFlags(patientId);
  const [adding, setAdding] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const update = (f: Flag) =>
    qc.setQueryData<{ flags: Flag[] }>(['flags', patientId], (d) => ({ flags: d ? d.flags.map((x) => (x.id === f.id ? f : x)) : [f] }));
  const add = async () => {
    setErr('');
    try {
      await raiseFlag(patientId, { code, note: note || null, visitId: visitId ?? null });
      await qc.invalidateQueries({ queryKey: ['flags', patientId] });
      setAdding(false);
      setCode('');
      setNote('');
    } catch (e) {
      setErr(errorText(e));
    }
  };
  if (!q.data) return null;
  const open = q.data.flags.filter((f) => f.status === 'open');
  const resolved = q.data.flags.filter((f) => f.status === 'resolved');
  const kind = lists.data?.flags.find((k) => k.code === code);
  return (
    <div className="flags-line">
      <div>
        <span className="muted">Attention:</span>{' '}
        {open.length === 0 && <span className="muted">none open</span>}
        {open.map((f) => (
          <button key={f.id} className={`flag-chip ${f.overdue ? 'overdue' : ''}`} onClick={() => setOpenId(openId === f.id ? null : f.id)} title={f.note ?? ''}>
            ⚑ {f.label}
            {f.dueDate && <span className="small"> · recall {fmtDay(f.dueDate)}</span>}
          </button>
        ))}
        {resolved.length > 0 && (
          <button className="link small" onClick={() => setShowResolved(!showResolved)}>
            {showResolved ? 'hide' : `${resolved.length} resolved`}
          </button>
        )}
        {canEdit && !adding && (
          <button className="link small" onClick={() => setAdding(true)}>
            + flag for follow-up
          </button>
        )}
      </div>
      {adding && (
        <div className="flag-form">
          <select value={code} onChange={(e) => setCode(e.target.value)} aria-label="Attention flag">
            <option value="">Choose what needs attention…</option>
            {lists.data?.flags.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </select>
          <input value={note} placeholder="Note (optional)" onChange={(e) => setNote(e.target.value)} style={{ minWidth: 240 }} />
          <button className="small primary" disabled={!code} onClick={add}>
            Flag
          </button>
          <button className="small" onClick={() => setAdding(false)}>
            Cancel
          </button>
          {kind && (
            <div className="muted small" style={{ flexBasis: '100%' }}>
              {kind.note ? `${kind.note}. ` : ''}
              {kind.recallDays ? `Recall date set ${kind.recallDays} days from today; staff can change it.` : ''}
            </div>
          )}
        </div>
      )}
      {err && <div className="error small">{err}</div>}
      {[...open.filter((f) => f.id === openId), ...(showResolved ? resolved : [])].map((f) => (
        <div key={f.id} className={`flag-card ${f.status}`}>
          <div>
            <b>⚑ {f.label}</b>{' '}
            <span className="muted small">
              raised by {f.raisedBy}, {fmtDate(f.raisedAt)}
              {f.dueDate && f.status === 'open' ? ` · recall ${fmtDay(f.dueDate)}` : ''}
            </span>
          </div>
          {f.note && <div className="small">{f.note}</div>}
          <FlagActions flag={f} canEdit={canEdit} onChange={update} />
        </div>
      ))}
    </div>
  );
}
