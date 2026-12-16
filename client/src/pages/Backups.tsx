import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SECTION, type SessionUser } from '@avc/shared';
import { api, errorText, fmtBytes, fmtDate } from '../api';
import { canEdit } from '../App';

type Run = {
  id: string;
  kind: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  fileName: string | null;
  bytes: number | null;
  copies: string[];
  error: string | null;
  verifiedAt: string | null;
  verifyOk: boolean | null;
  verifyNote: string | null;
};
type List = {
  configured: boolean;
  keyId: string | null;
  backupDir: string;
  copyDirs: string[];
  schedule: { hour: number; keepDaily: number; keepMonthly: number };
  lastSuccessAt: string | null;
  overdue: boolean;
  runs: Run[];
};

export function BackupsPage({ me }: { me: SessionUser }) {
  const qc = useQueryClient();
  const editable = canEdit(me, SECTION.backups);
  const list = useQuery({ queryKey: ['backups'], queryFn: () => api<List>('/api/backups') });
  const [msg, setMsg] = useState('');
  const [rk, setRk] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['backups'] });
  const run = useMutation({ mutationFn: () => api('/api/backups/run', { method: 'POST' }), onSuccess: () => (setMsg('Backup done.'), refresh()), onError: (e) => setMsg(errorText(e)) });
  const verify = useMutation({ mutationFn: (id: string) => api(`/api/backups/${id}/verify`, { method: 'POST' }), onSuccess: refresh, onError: (e) => setMsg(errorText(e)) });
  const checkKey = useMutation({
    mutationFn: () => api<{ ok: boolean }>('/api/backups/check-recovery-key', { body: { recoveryKey: rk } }),
    onSuccess: (r) => setMsg(r.ok ? '✓ That is the right recovery key.' : '✗ That recovery key does not match this server.'),
    onError: (e) => setMsg(errorText(e)),
  });
  const d = list.data;
  return (
    <div>
      <div className="card">
        <div className="row between">
          <h2>Backups</h2>
          {editable && (
            <button className="primary" disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? 'Backing up…' : 'Back up now'}
            </button>
          )}
        </div>
        {d && (
          <>
            <p className={d.overdue ? 'error' : 'ok'}>{d.overdue ? '✗ No backup in the last 26 hours' : `✓ Last good backup ${fmtDate(d.lastSuccessAt)}`}</p>
            <p className="muted">
              Every night at {String(d.schedule.hour).padStart(2, '0')}:00 (the first one each month is kept as the monthly archive). Kept: {d.schedule.keepDaily} daily,{' '}
              {d.schedule.keepMonthly} monthly. Every file is encrypted. Folder: <span className="code">{d.backupDir}</span>
              {d.copyDirs.length > 0 && (
                <>
                  ; copied to <span className="code">{d.copyDirs.join(', ')}</span> when that drive is plugged in
                </>
              )}
              .
            </p>
          </>
        )}
        {msg && <p className="muted">{msg}</p>}
      </div>
      <div className="card">
        <table className="data small">
          <thead>
            <tr>
              <th>When</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Size</th>
              <th>Copies</th>
              <th>Restore check</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {d?.runs.map((r) => (
              <tr key={r.id}>
                <td>{fmtDate(r.startedAt)}</td>
                <td>{r.kind}</td>
                <td className={r.status === 'failed' ? 'error' : ''}>{r.status === 'failed' ? `failed: ${r.error}` : r.status}</td>
                <td>{fmtBytes(r.bytes)}</td>
                <td>{r.copies.length ? r.copies.join(', ') : '—'}</td>
                <td className={r.verifyOk === false ? 'error' : ''}>{r.verifiedAt ? `${r.verifyOk ? '✓' : '✗'} ${r.verifyNote ?? ''} (${fmtDate(r.verifiedAt)})` : '—'}</td>
                <td>
                  {editable && r.status === 'ok' && (
                    <button onClick={() => verify.mutate(r.id)} disabled={verify.isPending}>
                      Check it opens
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="card">
          <h3>Check your printed recovery key</h3>
          <p className="muted">Type the key from your printout to confirm it is the right one. The key itself is never stored on this server.</p>
          <div className="row">
            <input className="grow" value={rk} onChange={(e) => setRk(e.target.value)} placeholder="XXXX-XXXX-…" />
            <button disabled={!rk} onClick={() => checkKey.mutate()}>
              Check
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
