import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { ActivityEntry } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';

type Check = { ok: boolean; entries: number; firstBadSeq: number | null; reason: string | null };

function short(v: unknown): string {
  if (v == null) return '';
  const s = JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

type Problem = { id: string; byName: string; pcName: string | null; screen: string | null; path: string; patientId: string | null; visitId: string | null; patientName: string | null; patientNo: string | null; note: string; hasPicture: boolean; at: string; closedAt: string | null; reply: string | null };

/** Report a problem (RUL-069): what staff sent, with the picture of their screen; close each with a short reply. */
function Problems() {
  const [closed, setClosed] = useState(false);
  const list = useQuery({ queryKey: ['problems', closed], queryFn: () => api<{ problems: Problem[] }>(`/api/problems${closed ? '?closed=1' : ''}`) });
  const [pics, setPics] = useState<Record<string, string>>({});
  const [reply, setReply] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const show = async (id: string) => {
    if (pics[id]) return setPics({ ...pics, [id]: '' });
    const r = await api<{ picture: string | null }>(`/api/problems/${id}/picture`);
    if (r.picture) setPics({ ...pics, [id]: r.picture });
  };
  const close = async (id: string) => {
    try {
      await api(`/api/problems/${id}/close`, { body: { reply: reply[id] || null } });
      void list.refetch();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const rows = list.data?.problems ?? [];
  return (
    <div className="card">
      <div className="row between">
        <h2>Problems reported {rows.filter((p) => !p.closedAt).length > 0 && <span className="badge">{rows.filter((p) => !p.closedAt).length}</span>}</h2>
        <label className="inline">
          <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> show closed too
        </label>
      </div>
      {err && <p className="error">{err}</p>}
      {rows.length === 0 && <p className="muted small">Nothing reported. Staff use ⚑ Problem in the top bar.</p>}
      {rows.map((p) => (
        <div key={p.id} className={`problem-row ${p.closedAt ? 'done' : ''}`}>
          <div>
            <strong>{p.screen ?? ''}</strong> <span className="muted small">{p.path}</span> · {p.byName}
            {p.pcName && <span className="muted small"> on {p.pcName}</span>} · {fmtDate(p.at)}
            {p.patientId && (
              <>
                {' '}
                · <Link to={p.visitId ? `/visits/${p.visitId}` : `/patients/${p.patientId}`}>{p.patientName} {p.patientNo}</Link>
              </>
            )}
          </div>
          <div>{p.note}</div>
          {p.hasPicture && (
            <button className="link small" onClick={() => void show(p.id)}>
              {pics[p.id] ? 'Hide picture' : 'See the screen'}
            </button>
          )}
          {pics[p.id] && <img className="problem-pic" src={pics[p.id]} alt="The reported screen" />}
          {p.closedAt ? (
            <div className="muted small">Closed {fmtDate(p.closedAt)}{p.reply ? `: ${p.reply}` : ''}</div>
          ) : (
            <div className="row">
              <input placeholder="Reply / what was done (optional)" value={reply[p.id] ?? ''} onChange={(e) => setReply({ ...reply, [p.id]: e.target.value })} />
              <button onClick={() => void close(p.id)}>Close</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function ActivityPage() {
  return (
    <div>
      <Problems />
      <ActivityLog />
    </div>
  );
}

function ActivityLog() {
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
