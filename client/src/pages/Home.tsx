import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { HealthReport, SessionUser } from '@avc/shared';
import { BILL_STATUS, SECTION, VISIT_STATUS, paiseToRupees } from '@avc/shared';
import { api, fmtBytes, fmtDate, workstation } from '../api';
import { canEdit, canView } from '../App';
import { t } from '../i18n';
import { codeOf } from '../screens';
import { useRules } from '../lists';
import { SetupStepsCard } from './OrgSetup';

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * H1 Home: today's work at a glance, one tap to each desk screen. Masters, backup and server status
 * are shown to the people who look after them.
 */
export function HomePage({ user, status }: { user: SessionUser; status?: HealthReport }) {
  const today = localDate();
  const rules = useRules();
  const clinical = [SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction].some((s) => canView(user, s));
  const seeQueue = canView(user, SECTION.queue) || clinical;
  const queue = useQuery({
    queryKey: ['queue', ''],
    enabled: seeQueue,
    refetchInterval: 30_000,
    queryFn: () => api<{ visits: { visit: { status: string } }[] }>('/api/queue'),
  });
  const appts = useQuery({
    queryKey: ['appointments', today],
    enabled: canView(user, SECTION.queue),
    queryFn: () => api<{ appointments: { appointment: { status: string } }[] }>(`/api/appointments?date=${today}`),
  });
  const bills = useQuery({
    queryKey: ['bills', today],
    enabled: canView(user, SECTION.billing),
    queryFn: () => api<{ bills: { bill: { totalPaise: number; paidPaise: number; status: string } }[] }>(`/api/bills?date=${today}`),
  });
  const n = (s: string) => queue.data?.visits.filter((v) => v.visit.status === s).length ?? 0;
  const liveBills = bills.data?.bills.filter((b) => b.bill.status !== BILL_STATUS.cancelled) ?? [];
  const admin = canView(user, SECTION.masters) || canView(user, SECTION.backups);

  const tiles = [
    seeQueue && { to: '/queue', label: t('queue'), big: String(n(VISIT_STATUS.waiting)), small: `waiting · ${n(VISIT_STATUS.engaged)} with doctor · ${n(VISIT_STATUS.completed)} done` },
    canEdit(user, SECTION.registration) && { to: '/patients', label: t('newPatient'), big: '+', small: 'Form is open and ready' },
    canView(user, SECTION.queue) && { to: '/appointments', label: t('appointments'), big: String(appts.data?.appointments.length ?? '…'), small: 'booked today' },
    canView(user, SECTION.billing) && {
      to: '/billing',
      label: t('billing'),
      big: `₹ ${paiseToRupees(liveBills.reduce((s, b) => s + b.bill.paidPaise, 0))}`,
      small: `received today · ${liveBills.length} bills`,
    },
    canView(user, SECTION.reports) && { to: '/reports', label: t('reports'), big: '', small: 'Day summary, recall list, occupation' },
  ].filter(Boolean) as { to: string; label: string; big: string; small: string }[];

  return (
    <div>
      <h1>Hello, {user.displayName}</h1>
      <p className="muted">
        {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · signed in on {workstation() || 'this device'}
      </p>
      {canEdit(user, SECTION.settings) && rules.on('RUL-130', true) && <SetupStepsCard />}
      <div className="tiles">
        {tiles.map((x) => (
          <Link key={x.to} to={x.to} className="tile">
            <span className="tile-code">{codeOf(x.to)}</span>
            <span className="tile-label">{x.label}</span>
            {x.big && <span className="tile-big">{x.big}</span>}
            <span className="tile-small muted">{x.small}</span>
          </Link>
        ))}
      </div>
      {admin && status && (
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
