import { useState } from 'react';
import { fmtD, type AssistAction } from '@avc/shared';
import { ApiError, errorText } from '../api';
import { labelOf } from '../lists';
import type { Obs } from '../pages/Visit';
import { applyAction, decide, type AssistData, type AssistItem, type WorkupDef } from './hooks';

/** After an action the rule may be met already (an ADD now in the Rx): then there is nothing left to answer. */
async function decideAfterAction(visitId: string, key: string) {
  try {
    await decide(visitId, key, 'confirmed');
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}

/** Words on the button that carries out an action. */
function actionLabel(a: AssistAction, workups: WorkupDef[]): string {
  switch (a.kind) {
    case 'add-diagnosis':
      return `Add diagnosis: ${a.option ? labelOf(a.option) : a.label}${a.eye ? ` (${a.eye})` : ''}`;
    case 'set-add': {
      const v = Object.values(a.values)[0];
      return `Put ADD ${fmtD(v ?? 0)} in the glasses Rx`;
    }
    case 'open-workup':
      return `Open workup: ${workups.find((w) => w.code === a.workup)?.diagnosis ?? a.workup}`;
    case 'set-follow-up':
      return `Set follow-up: ${labelOf(a.option)}`;
    case 'add-advice':
      return `Add to advice: “${a.text.length > 60 ? `${a.text.slice(0, 57)}…` : a.text}”`;
    case 'add-flag':
      return `⚑ Flag for follow-up: ${labelOf(a.code)}`;
  }
}

/**
 * Clinical assist beside the visit (M3): quiet by default. Urgent items stay open at the top;
 * suggestions show one line each and open on click. Every item waits for the doctor: an action
 * button (add the diagnosis, put the ADD ...), "OK" or "Not needed" with an optional note.
 */
export function AssistPanel({ visitId, patientId, data, observations, workups, canDecide, onChanged }: { visitId: string; patientId?: string; data: AssistData; observations: Obs[]; workups: WorkupDef[]; canDecide: boolean; onChanged: () => void }) {
  const [showDone, setShowDone] = useState(false);
  const open = data.suggestions.filter((s) => !s.decision);
  const done = data.suggestions.filter((s) => s.decision);
  return (
    <aside className="assist" aria-label="Clinical assist">
      <div className="assist-head">
        <b>Clinical assist</b>
        <span className="muted small">{open.length ? `${open.length} to look at` : 'nothing to look at'}</span>
      </div>
      {!canDecide && open.length > 0 && <p className="muted small">The doctor confirms or dismisses these.</p>}
      {open.map((s) => (
        <AssistCard key={s.key} s={s} visitId={visitId} patientId={patientId} observations={observations} workups={workups} canDecide={canDecide} onChanged={onChanged} />
      ))}
      {done.length > 0 && (
        <button className="link small" onClick={() => setShowDone(!showDone)}>
          {showDone ? 'Hide' : 'Show'} answered ({done.length})
        </button>
      )}
      {showDone &&
        done.map((s) => (
          <div key={s.key} className={`assist-item answered`}>
            <span className="code">{s.code}</span> {s.eye && <span className={`eye-badge small ${s.eye}`}>{s.eye}</span>} {s.clue}
            <div className="muted small">
              {s.decision!.decision === 'confirmed' ? 'OK' : 'Not needed'} by {s.decision!.by}
              {s.decision!.note ? `: ${s.decision!.note}` : ''}
            </div>
          </div>
        ))}
    </aside>
  );
}

function AssistCard({ s, visitId, patientId, observations, workups, canDecide, onChanged }: { s: AssistItem; visitId: string; patientId?: string; observations: Obs[]; workups: WorkupDef[]; canDecide: boolean; onChanged: () => void }) {
  const loud = s.level === 'urgent' || s.level === 'require' || s.blocks.length > 0;
  const [open, setOpen] = useState(loud);
  const [dismissing, setDismissing] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      onChanged();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`assist-item ${s.level} ${s.blocks.length ? 'blocking' : ''}`}>
      <button className="assist-line" onClick={() => setOpen(!open)} title={open ? 'Show less' : 'Show more'}>
        <span className="code">{s.code}</span>
        {s.eye && <span className={`eye-badge small ${s.eye}`}>{s.eye}</span>}
        <span className="assist-clue">{s.clue}</span>
        {s.blocks.includes('glasses') && <span className="tag warn">holds glasses Rx</span>}
        {s.blocks.includes('close') && <span className="tag warn">holds closing</span>}
      </button>
      {open && (
        <div className="assist-body">
          {s.detail && <div className="assist-detail">{s.detail}</div>}
          {s.diagnosis && (
            <div>
              <span className="muted">Diagnosis to consider:</span> {s.diagnosis}
            </div>
          )}
          {s.advice && (
            <div>
              <span className="muted">Advice:</span> {s.advice}
            </div>
          )}
          {s.next && (
            <div>
              <span className="muted">Next step:</span> {s.next}
            </div>
          )}
          {s.basis && <div className="muted small">Basis: {s.basis}</div>}
          {canDecide && (
            <div className="row wrap tight assist-buttons">
              {s.actions.map((a, i) => (
                <button key={i} className="small primary" disabled={busy} onClick={() => run(async () => (await applyAction(visitId, observations, a, patientId), await decideAfterAction(visitId, s.key)))}>
                  {actionLabel(a, workups)}
                </button>
              ))}
              <button className="small" disabled={busy} onClick={() => run(() => decide(visitId, s.key, 'confirmed'))} title="Seen; done or agreed">
                OK
              </button>
              {!dismissing ? (
                <button className="small" disabled={busy} onClick={() => setDismissing(true)}>
                  Not needed
                </button>
              ) : (
                <span className="row tight">
                  <input value={note} placeholder="reason (optional)" onChange={(e) => setNote(e.target.value)} />
                  <button className="small" disabled={busy} onClick={() => run(() => decide(visitId, s.key, 'dismissed', note || null))}>
                    Dismiss
                  </button>
                </span>
              )}
            </div>
          )}
          {err && <div className="error small">{err}</div>}
        </div>
      )}
    </div>
  );
}
