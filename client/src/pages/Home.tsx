import type { HealthReport, SessionUser } from '@avc/shared';
import { fmtBytes, fmtDate, workstation } from '../api';

export function HomePage({ user, status }: { user: SessionUser; status?: HealthReport }) {
  return (
    <div>
      <h1>Hello, {user.displayName}</h1>
      <p className="muted">
        Signed in on {workstation() || 'this PC'}. This is milestone M0 (foundations): users and access, masters, activity log and backups. Patient
        screens arrive in M1.
      </p>
      {status && (
        <div className="grid">
          <div className="card">
            <h3>Masters</h3>
            <p className={status.masters.gatePassed ? 'ok' : 'error'}>
              {status.masters.gatePassed ? '✓ All masters loaded; every code matches the module index' : '✗ Masters need attention'}
            </p>
            <p className="muted">
              Pack {status.masters.packVersion ?? '—'}, loaded {fmtDate(status.masters.loadedAt)}
              <br />
              {status.masters.counts.options?.toLocaleString('en-IN')} options, {status.masters.counts.fields} fields, {status.masters.counts.modules} modules
            </p>
          </div>
          <div className="card">
            <h3>Backups</h3>
            <p className={status.backup.overdue ? 'error' : 'ok'}>
              {!status.backup.configured ? 'Not set up' : status.backup.overdue ? '✗ Backup overdue' : '✓ Backups up to date'}
            </p>
            <p className="muted">Last good backup: {fmtDate(status.backup.lastSuccessAt)}</p>
          </div>
          <div className="card">
            <h3>Server</h3>
            <p className="ok">✓ Running, version {status.version}</p>
            <p className="muted">
              Database {fmtBytes(status.database.sizeBytes)}; free disk {fmtBytes(status.disk.freeBytes)}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
