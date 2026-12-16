import { useQuery } from '@tanstack/react-query';
import type { ActivityEntry } from '@avc/shared';
import { api, fmtDate } from '../api';

type Check = { ok: boolean; entries: number; firstBadSeq: number | null; reason: string | null };

function short(v: unknown): string {
  if (v == null) return '';
  const s = JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

export function ActivityPage() {
  const log = useQuery({ queryKey: ['activity'], queryFn: () => api<{ entries: ActivityEntry[] }>('/api/activity?limit=200') });
  const check = useQuery({ queryKey: ['activity', 'verify'], queryFn: () => api<Check>('/api/activity/verify'), enabled: false });
  return (
    <div className="card">
      <div className="row between">
        <h2>Activity log</h2>
        <button onClick={() => check.refetch()}>Check the log has not been changed</button>
      </div>
      <p className="muted">Every sign-in, change, print and backup is recorded here. Nobody can edit or delete these entries, including an admin.</p>
      {check.data && (
        <p className={check.data.ok ? 'ok' : 'error'}>
          {check.data.ok
            ? `✓ All ${check.data.entries} entries checked: nothing has been changed or removed.`
            : `✗ Entry ${check.data.firstBadSeq}: ${check.data.reason}`}
        </p>
      )}
      <div className="scroll">
        <table className="data small">
          <thead>
            <tr>
              <th>#</th>
              <th>When</th>
              <th>Who</th>
              <th>PC</th>
              <th>Action</th>
              <th>What</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {log.data?.entries.map((e) => (
              <tr key={e.seq}>
                <td>{e.seq}</td>
                <td>{fmtDate(e.at)}</td>
                <td>{e.username ?? '—'}</td>
                <td>{e.workstation ?? ''}</td>
                <td className="code">{e.action}</td>
                <td>
                  {e.entity} {e.section && <span className="tag">{e.section}</span>}
                </td>
                <td className="json">{short(e.before)}</td>
                <td className="json">{short(e.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
