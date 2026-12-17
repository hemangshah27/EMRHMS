import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, errorText, fmtDate } from '../api';
import { useRules } from '../lists';
import { say } from '../keys';

/**
 * Front desk pieces shared by many screens (PR B, Dec 2026). Each has its switch in Settings > Rules:
 * red alert banner (RUL-038), staff notes (RUL-036), mobile number history (RUL-037), quick re-visit (RUL-070).
 */

export type Note = { id: string; note: string; byName: string; at: string; doneAt: string | null };

/** Red banner for allergies and the high-risk note, on every patient screen (RUL-038). */
export function AlertBanner({ allergies, riskNote, compact }: { allergies?: string | null; riskNote?: string | null; compact?: boolean }) {
  const rules = useRules();
  if (!rules.on('RUL-038', true)) return allergies ? <div className="error">Allergies: {allergies}</div> : null;
  if (!allergies && !riskNote) return null;
  return (
    <div className={`alert-banner ${compact ? 'compact' : ''}`} role="alert">
      <span className="alert-icon" aria-hidden>
        ⚠
      </span>
      {allergies && (
        <span>
          <strong>Allergy:</strong> {allergies}
        </span>
      )}
      {riskNote && (
        <span>
          <strong>High risk:</strong> {riskNote}
        </span>
      )}
    </div>
  );
}

export function useNotes(patientId: string | null | undefined, all = false) {
  return useQuery({
    queryKey: ['notes', patientId, all],
    queryFn: () => api<{ on: boolean; notes: Note[] }>(`/api/patients/${patientId}/notes${all ? '?all=1' : ''}`),
    enabled: !!patientId,
  });
}

/** Open staff notes as yellow lines (case paper, bill); "Done" clears one. */
export function NotesLine({ patientId, canEdit }: { patientId: string; canEdit: boolean }) {
  const notes = useNotes(patientId);
  const qc = useQueryClient();
  if (!notes.data?.on || !notes.data.notes.length) return null;
  const done = async (id: string) => {
    await api(`/api/patients/${patientId}/notes/${id}/done`, { body: {} });
    void qc.invalidateQueries({ queryKey: ['notes', patientId] });
  };
  return (
    <div className="staff-notes">
      {notes.data.notes.map((n) => (
        <div key={n.id} className="staff-note">
          <span aria-hidden>📝</span> {n.note} <span className="muted small">· {n.byName}, {fmtDate(n.at)}</span>
          {canEdit && (
            <button className="link small" onClick={() => done(n.id)} title="Mark this note done; it leaves the screens">
              Done
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Patient page: add a note, see open and done notes. */
export function NotesCard({ patientId, canEdit }: { patientId: string; canEdit: boolean }) {
  const notes = useNotes(patientId, true);
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  if (!notes.data?.on) return null;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['notes', patientId] });
  const add = async () => {
    if (!text.trim()) return;
    try {
      await api(`/api/patients/${patientId}/notes`, { body: { note: text } });
      setText('');
      setErr('');
      refresh();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const toggle = async (n: Note) => {
    await api(`/api/patients/${patientId}/notes/${n.id}/done`, { body: { done: !n.doneAt } });
    refresh();
  };
  return (
    <div className="card">
      <h3>Staff notes</h3>
      {canEdit && (
        <div className="row">
          <input
            className="wide"
            placeholder="Short note for the next desk, e.g. bring old glasses, prefers Hindi, pay pending"
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <button onClick={add} disabled={!text.trim()}>
            Add note
          </button>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      {notes.data.notes.length === 0 && <p className="muted small">No notes.</p>}
      {notes.data.notes.map((n) => (
        <div key={n.id} className={`staff-note ${n.doneAt ? 'done' : ''}`}>
          {canEdit && <input type="checkbox" checked={!!n.doneAt} onChange={() => void toggle(n)} title={n.doneAt ? 'Open again' : 'Mark done'} />} {n.note}{' '}
          <span className="muted small">
            · {n.byName}, {fmtDate(n.at)}
            {n.doneAt && <> · done {fmtDate(n.doneAt)}</>}
          </span>
        </div>
      ))}
    </div>
  );
}

type Change = { id: string; field: string; oldValue: string | null; newValue: string | null; byName: string; at: string };

/** Patient page: earlier mobile numbers (RUL-037). */
export function MobileHistory({ patientId }: { patientId: string }) {
  const h = useQuery({ queryKey: ['mobile-history', patientId], queryFn: () => api<{ on: boolean; changes: Change[] }>(`/api/patients/${patientId}/mobile-history`) });
  if (!h.data?.on || !h.data.changes.length) return null;
  return (
    <details className="mobile-history">
      <summary className="muted small">Mobile number changed {h.data.changes.length} time{h.data.changes.length > 1 ? 's' : ''}</summary>
      <table className="data small">
        <tbody>
          {h.data.changes.map((c) => (
            <tr key={c.id}>
              <td>{fmtDate(c.at)}</td>
              <td>{c.field === 'altMobile' ? 'Other mobile' : 'Mobile'}</td>
              <td>
                {c.oldValue ?? '—'} → {c.newValue ?? '—'}
              </td>
              <td className="muted">{c.byName}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** One click: add a returning patient to today's queue with the last doctor and reasons (RUL-070). */
export function RevisitButton({ patientId, small, goToQueue = true }: { patientId: string; small?: boolean; goToQueue?: boolean }) {
  const rules = useRules();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!rules.on('RUL-070', true)) return null;
  const go = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setBusy(true);
    try {
      await api(`/api/patients/${patientId}/revisit`, { body: {} });
      void qc.invalidateQueries({ queryKey: ['queue'] });
      void qc.invalidateQueries({ queryKey: ['planner'] });
      say("Added to today's queue with the last doctor and reason.");
      if (goToQueue) nav('/queue');
    } catch (err) {
      say(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className={small ? 'small revisit' : 'revisit'} onKeyDown={(e) => e.stopPropagation()} onClick={go} disabled={busy} title="Re-visit: add to today's queue with the last doctor and reason">
      ↻ Re-visit
    </button>
  );
}
