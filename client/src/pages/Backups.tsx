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
      {editable && <RestoreWizard />}
    </div>
  );
}

type BackupFile = {
  dir: string;
  fileName: string;
  bytes: number;
  manifest: { createdAt: string; kind: string; counts: Record<string, number> } | null;
  keyId: string | null;
  error: string | null;
};
type CheckResult = { ok: boolean; createdAt: string; counts: Record<string, number>; mismatches: string[] };

/**
 * Restore wizard: 1 pick a backup file (backup folder or USB drive), 2 check it opens in a
 * scratch copy without touching live data, 3 restore it over the live data with the printed
 * recovery key. A safety backup of the current data is taken first.
 */
function RestoreWizard() {
  const qc = useQueryClient();
  const files = useQuery({ queryKey: ['backup-files'], queryFn: () => api<{ files: BackupFile[] }>('/api/backups/files') });
  const [pick, setPick] = useState<BackupFile | null>(null);
  const [key, setKey] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState('');
  const [check, setCheck] = useState<CheckResult | null>(null);
  const doCheck = useMutation({
    mutationFn: () => api<CheckResult>('/api/backups/restore-check', { body: { dir: pick!.dir, fileName: pick!.fileName, recoveryKey: key || undefined } }),
    onSuccess: (r) => (setCheck(r), setMsg('')),
    onError: (e) => setMsg(errorText(e)),
  });
  const doRestore = useMutation({
    mutationFn: () =>
      api<{ restoredFrom: string; safetyBackup: string | null; counts: Record<string, number> }>('/api/backups/restore', {
        body: { dir: pick!.dir, fileName: pick!.fileName, recoveryKey: key, confirm },
      }),
    onSuccess: (r) => {
      setMsg(`✓ Restored the data of ${fmtDate(r.restoredFrom)}.${r.safetyBackup ? ` The data from before the restore was saved first as ${r.safetyBackup}.` : ''} Everyone should sign in again.`);
      setConfirm('');
      void qc.invalidateQueries();
    },
    onError: (e) => setMsg(errorText(e)),
  });
  const counts = (c: Record<string, number>) =>
    Object.entries(c)
      .map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`)
      .join(', ');

  return (
    <div className="card">
      <h3>Restore from a backup</h3>
      <p className="muted">
        Use this after a PC failure, or to move to a new server PC. Step 1: pick a file. Step 2: check that it opens (live data is not touched). Step 3: restore. Restoring replaces all
        current data, so a safety backup of the current data is taken first.
      </p>
      <table className="data small">
        <thead>
          <tr>
            <th />
            <th>Made on</th>
            <th>Kind</th>
            <th>Folder</th>
            <th>Size</th>
            <th>Holds</th>
          </tr>
        </thead>
        <tbody>
          {files.data?.files.map((f) => (
            <tr key={f.dir + f.fileName} className={pick === f ? 'active click' : 'click'} onClick={() => (setPick(f), setCheck(null), setMsg(''))}>
              <td>
                <input type="radio" readOnly checked={pick?.dir === f.dir && pick?.fileName === f.fileName} />
              </td>
              <td>{f.manifest ? fmtDate(f.manifest.createdAt) : <span className="error">{f.error}</span>}</td>
              <td>{f.manifest?.kind ?? ''}</td>
              <td className="code">{f.dir}</td>
              <td>{fmtBytes(f.bytes)}</td>
              <td className="muted">{f.manifest ? counts(f.manifest.counts) : ''}</td>
            </tr>
          ))}
          {files.data && !files.data.files.length && (
            <tr>
              <td colSpan={6} className="muted">
                No backup files found. Plug in the USB drive with the backups and press Refresh.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row">
        <button onClick={() => files.refetch()}>Refresh</button>
      </div>
      {pick && (
        <>
          <div className="row wrap">
            <label className="grow">
              Printed recovery key (needed for a file from another server PC, and always for step 3)
              <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="XXXX-XXXX-…" />
            </label>
            <button disabled={doCheck.isPending} onClick={() => doCheck.mutate()}>
              {doCheck.isPending ? 'Checking…' : '2. Check it opens'}
            </button>
          </div>
          {check && (
            <p className={check.ok ? 'ok' : 'error'}>
              {check.ok ? '✓ The backup opens and its contents match: ' : '✗ The backup opened but does not match its own list: '}
              {check.ok ? counts(check.counts) : check.mismatches.join('; ')}
            </p>
          )}
          {check?.ok && (
            <div className="row wrap">
              <label className="grow">
                3. Type RESTORE to replace all current data with this backup
                <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </label>
              <button className="primary danger" disabled={confirm !== 'RESTORE' || !key || doRestore.isPending} onClick={() => doRestore.mutate()}>
                {doRestore.isPending ? 'Restoring…' : 'Restore now'}
              </button>
            </div>
          )}
        </>
      )}
      {msg && <p className={msg.startsWith('✓') ? 'ok' : 'error'}>{msg}</p>}
    </div>
  );
}
