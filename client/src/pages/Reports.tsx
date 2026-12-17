import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SECTION, paiseToRupees, type SessionUser } from '@avc/shared';
import { api, fmtDate } from '../api';
import { FlagActions, fmtDay, type Flag, type FlagKind } from '../clinical/Flags';
import { canEdit } from '../App';
import { t } from '../i18n';
import { fmtMin } from '../clinical/Timeline';
import { Board } from '../clinical/Board';
import { CloseReport, RevenueReport } from '../clinical/Money';

type Day = {
  date: string;
  visits: number;
  newPatients: number;
  bills: number;
  billedPaise: number;
  duePaise: number;
  collected: { method: string; label: string; count: number; paise: number }[];
};

export function ReportsPage({ me }: { me: SessionUser }) {
  return (
    <Board
      screen="G2"
      boxes={[
        { id: 'day', title: 'Day summary', node: <DaySummary /> },
        { id: 'timeline', title: 'Patient time and waiting', node: <TimelineReport /> },
        { id: 'recall', title: 'Recall list', node: <RecallList me={me} /> },
        { id: 'occupation', title: 'Patients by occupation', node: <OccupationReport /> },
        { id: 'referrals', title: 'Referral sources', node: <ReferralReport /> },
        { id: 'revenue', title: 'Revenue', node: <RevenueReport /> },
        { id: 'close', title: 'Day close-out', node: <CloseReport /> },
      ]}
      defaultLayout={{ cols: [{ w: 1, boxes: ['day', 'timeline', 'recall', 'occupation', 'referrals', 'revenue', 'close'] }] }}
    />
  );
}

type OccRow = { id: string; patientNo: string; name: string; sex: string; age: number | null; mobile: string | null; city: string | null; occupation: string[]; occupationLabel: string; lastVisit: string; diagnoses: string[] };
type OccReport = { counts: { code: string | null; label: string; count: number }[]; patients: OccRow[] };

const csvCell = (v: unknown) => {
  const t = v == null ? '' : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/**
 * Patients by occupation (M3), for planning campaigns: patients seen in the period, counted by
 * occupation (a teacher who also drives counts in both), narrowed by diagnosis words if given.
 */
function OccupationReport() {
  const year = new Date();
  year.setFullYear(year.getFullYear() - 1);
  const [from, setFrom] = useState(year.toISOString().slice(0, 10));
  const [to, setTo] = useState('');
  const [dx, setDx] = useState('');
  const [occ, setOcc] = useState('');
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(dx.trim() ? { dx: dx.trim() } : {}), ...(occ ? { occupation: occ } : {}) }).toString();
  const r = useQuery({ queryKey: ['report-occupation', qs], queryFn: () => api<OccReport>(`/api/reports/occupation?${qs}`) });
  const all = useQuery({ queryKey: ['report-occupation-counts', from, to, dx], queryFn: () => api<OccReport>(`/api/reports/occupation?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(dx.trim() ? { dx: dx.trim() } : {}) })}`) });
  const exportCsv = () => {
    const head = ['Patient no', 'Name', 'Sex', 'Age', 'Mobile', 'City', 'Occupation', 'Last visit', 'Diagnoses'];
    const lines = [head, ...(r.data?.patients ?? []).map((p) => [p.patientNo, p.name, p.sex, p.age, p.mobile, p.city, p.occupationLabel, p.lastVisit, p.diagnoses.join('; ')])].map((l) => l.map(csvCell).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `patients-by-occupation${from ? `-${from}` : ''}${to ? `-to-${to}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Patients by occupation</h2>
        <div className="row wrap">
          <label className="inline">
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="inline">
            to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <input placeholder="diagnosis words, e.g. cataract" value={dx} onChange={(e) => setDx(e.target.value)} />
          <button onClick={exportCsv} disabled={!r.data?.patients.length}>
            Export (Excel / CSV)
          </button>
          <button onClick={() => window.print()}>{t('print')}</button>
        </div>
      </div>
      <p className="muted small">Patients seen in the period. Click an occupation to list its patients, for example to plan a camp for teachers or factory workers.</p>
      <div className="chips">
        <button className={`chip ${occ === '' ? 'on' : ''}`} onClick={() => setOcc('')}>
          All ({all.data?.patients.length ?? 0})
        </button>
        {all.data?.counts.map((c) => (
          <button key={c.code ?? 'none'} className={`chip ${occ === (c.code ?? 'none') ? 'on' : ''}`} onClick={() => setOcc(c.code ?? 'none')}>
            {c.label} <b>{c.count}</b>
          </button>
        ))}
      </div>
      {r.data && (
        <table className="data small" style={{ marginTop: '0.7rem' }}>
          <thead>
            <tr>
              <th>Patient</th>
              <th>Age / sex</th>
              <th>Mobile</th>
              <th>City</th>
              <th>Occupation</th>
              <th>Last visit</th>
              <th>Diagnoses</th>
            </tr>
          </thead>
          <tbody>
            {r.data.patients.map((p) => (
              <tr key={p.id}>
                <td>
                  <a href={`/patients/${p.id}`}>{p.name}</a> <span className="code">{p.patientNo}</span>
                </td>
                <td>
                  {p.age ?? '—'} / {p.sex}
                </td>
                <td>{p.mobile ?? '—'}</td>
                <td>{p.city ?? ''}</td>
                <td>{p.occupationLabel}</td>
                <td>{p.lastVisit}</td>
                <td>{p.diagnoses.join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.data && !r.data.patients.length && <p className="muted">No patients for these filters.</p>}
    </div>
  );
}

function DaySummary() {
  const [date, setDate] = useState('');
  const d = useQuery({ queryKey: ['report-day', date], queryFn: () => api<Day>(`/api/reports/day${date ? `?date=${date}` : ''}`) });
  const r = d.data;
  return (
    <div className="card">
      <div className="row between">
        <h2>Day summary {r?.date}</h2>
        <div className="row">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button onClick={() => window.print()}>{t('print')}</button>
        </div>
      </div>
      {r && (
        <>
          <div className="grid">
            <div className="stat">
              <div className="n">{r.visits}</div>Visits
            </div>
            <div className="stat">
              <div className="n">{r.newPatients}</div>New patients
            </div>
            <div className="stat">
              <div className="n">{r.bills}</div>Bills
            </div>
            <div className="stat">
              <div className="n">₹ {paiseToRupees(r.billedPaise)}</div>Billed
            </div>
            <div className="stat">
              <div className="n">₹ {paiseToRupees(r.duePaise)}</div>Still due
            </div>
          </div>
          <h3>Collected</h3>
          <table className="data">
            <tbody>
              {r.collected.map((c) => (
                <tr key={c.method}>
                  <td>{c.label}</td>
                  <td>{c.count} receipts</td>
                  <td className="right">₹ {paiseToRupees(c.paise)}</td>
                </tr>
              ))}
              <tr>
                <td>
                  <strong>{t('total')}</strong>
                </td>
                <td />
                <td className="right">
                  <strong>₹ {paiseToRupees(r.collected.reduce((n, c) => n + c.paise, 0))}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

type FlagReport = { rows: Flag[]; counts: Record<string, { open: number; overdue: number; resolved: number }>; kinds: FlagKind[] };

/**
 * Recall list (attention flags): patients flagged for special attention (first high glasses power,
 * proposed cataract surgery, fever follow-up ...). Staff call them, write what was done, and
 * resolve the flag with how it ended. Overdue = recall date passed and still open.
 */
function RecallList({ me }: { me: SessionUser }) {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('open');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const base = { ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const qs = new URLSearchParams({ ...base, ...(code ? { code } : {}) }).toString();
  const r = useQuery({ queryKey: ['report-flags', qs], queryFn: () => api<FlagReport>(`/api/reports/flags?${qs}`) });
  const all = useQuery({ queryKey: ['report-flags-counts', status, from, to], queryFn: () => api<FlagReport>(`/api/reports/flags?${new URLSearchParams(base)}`) });
  const editable = [SECTION.reports, SECTION.registration, SECTION.queue, SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx].some((x) => canEdit(me, x));
  const total = all.data?.rows.length ?? 0;
  const lastNote = (f: Flag) => f.notes.at(-1);
  const exportCsv = () => {
    const head = ['Flag', 'Status', 'Recall date', 'Patient no', 'Name', 'Mobile', 'City', 'Note', 'Raised by', 'Raised on', 'Follow-up remarks', 'Resolution', 'Resolved by'];
    const lines = [
      head,
      ...(r.data?.rows ?? []).map((f) => [
        f.label,
        f.overdue ? 'Overdue' : f.status,
        f.dueDate,
        f.patient.patientNo,
        f.patient.name,
        f.patient.mobile,
        f.patient.city,
        f.note,
        f.raisedBy,
        fmtDate(f.raisedAt),
        f.notes.map((n) => `${fmtDate(n.at)} ${n.by}: ${[n.outcomeLabel, n.note].filter(Boolean).join('. ')}`).join(' | '),
        f.resolution,
        f.resolvedBy,
      ]),
    ].map((l) => l.map(csvCell).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `recall-list-${status || 'all'}${code ? `-${code}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const update = () => {
    void r.refetch();
    void all.refetch();
  };
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Recall list (attention flags)</h2>
        <div className="row wrap">
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="open">Open</option>
            <option value="overdue">Overdue</option>
            <option value="resolved">Resolved</option>
            <option value="">All</option>
          </select>
          <label className="inline">
            Raised from <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="inline">
            to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button onClick={exportCsv} disabled={!r.data?.rows.length}>
            Export (Excel / CSV)
          </button>
          <button onClick={() => window.print()}>{t('print')}</button>
        </div>
      </div>
      <p className="muted small">Patients flagged for special attention. Click a row to write what was done (called, no answer, booked ...) or to resolve it.</p>
      <div className="chips">
        <button className={`chip ${code === '' ? 'on' : ''}`} onClick={() => setCode('')}>
          All ({total})
        </button>
        {(all.data?.kinds ?? [])
          .filter((k) => all.data?.counts[k.code])
          .map((k) => {
            const c = all.data!.counts[k.code]!;
            return (
              <button key={k.code} className={`chip ${code === k.code ? 'on' : ''}`} onClick={() => setCode(k.code)}>
                {k.label} <b>{c.open + c.resolved}</b>
                {c.overdue > 0 && <span className="overdue-count"> · {c.overdue} overdue</span>}
              </button>
            );
          })}
      </div>
      {r.data && r.data.rows.length > 0 && (
        <table className="data small" style={{ marginTop: '0.7rem' }}>
          <thead>
            <tr>
              <th>Flag</th>
              <th>Recall</th>
              <th>Patient</th>
              <th>Mobile</th>
              <th>Note</th>
              <th>Raised</th>
              <th>Last follow-up</th>
            </tr>
          </thead>
          <tbody>
            {r.data.rows.map((f) => (
              <Fragment key={f.id}>
                <tr key={f.id} className={`click ${f.overdue ? 'overdue-row' : ''}`} onClick={() => setOpenId(openId === f.id ? null : f.id)}>
                  <td>
                    ⚑ {f.label}
                    {f.status === 'resolved' && <span className="muted"> (resolved)</span>}
                  </td>
                  <td>{f.status === 'open' ? <span className={f.overdue ? 'error' : ''}>{fmtDay(f.dueDate)}</span> : fmtDay(f.resolvedAt)}</td>
                  <td>
                    <a href={`/patients/${f.patientId}`} onClick={(e) => e.stopPropagation()}>
                      {f.patient.name}
                    </a>{' '}
                    <span className="code">{f.patient.patientNo}</span>
                  </td>
                  <td>{f.patient.mobile ?? '—'}</td>
                  <td>{f.note}</td>
                  <td>
                    {fmtDay(f.raisedAt)} · {f.raisedBy}
                  </td>
                  <td>{f.status === 'resolved' ? f.resolution : lastNote(f) ? `${[lastNote(f)!.outcomeLabel, lastNote(f)!.note].filter(Boolean).join('. ')} (${lastNote(f)!.by})` : <span className="muted">none yet</span>}</td>
                </tr>
                {openId === f.id && (
                  <tr key={`${f.id}-x`}>
                    <td colSpan={7}>
                      <FlagActions flag={f} canEdit={editable} onChange={update} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {r.data && !r.data.rows.length && <p className="muted">No flagged patients for these filters.</p>}
    </div>
  );
}

type TL = {
  from: string;
  to: string;
  summary: {
    patients: number;
    avgTotal: number | null;
    avgWait: number | null;
    avgChair: number | null;
  };
  areas: {
    area: string;
    name: string;
    patients: number;
    avgWait: number | null;
    avgTime: number | null;
    maxTime: number | null;
  }[];
  bottleneck: string | null;
  staff: {
    userId: string | null;
    name: string;
    area: string;
    areaName: string;
    patients: number;
    avgTime: number | null;
  }[];
  peak: { byHour: number[]; byWeekday: number[]; grid: number[][] };
  visits: {
    visitId: string;
    date: string;
    patientNo: string;
    name: string;
    arrived: string;
    finished: string | null;
    totalMin: number | null;
    waitMin: number | null;
    chairMin: number;
    areas: string[];
  }[];
};
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hhmm = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

/**
 * Patient timeline reports: RPT-24 time at each area and the bottleneck, RPT-33 per staff member, RPT-34 peak
 * hours, RPT-36 total visit time. (RPT-32 waiting badge and RPT-35 expected wait are on the queue screen.)
 */
function TimelineReport() {
  const today = new Date().toLocaleDateString('en-CA');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [show, setShow] = useState<'areas' | 'staff' | 'peak' | 'visits'>('areas');
  const r = useQuery({
    queryKey: ['report-timeline', from, to],
    queryFn: () => api<TL>(`/api/reports/timeline?from=${from}&to=${to || from}`),
  });
  const d = r.data;
  const areaName = new Map((d?.areas ?? []).map((a) => [a.area, a.name]));
  const hours = d ? d.peak.byHour.map((n, h) => ({ h, n })).filter((x) => x.n > 0 || (x.h >= 8 && x.h <= 20)) : [];
  const maxHour = Math.max(1, ...hours.map((x) => x.n));
  const maxCell = Math.max(1, ...(d?.peak.grid.flat() ?? [1]));
  const exportCsv = () => {
    const head = ['Date', 'Patient no', 'Name', 'Arrived', 'Finished', 'Total min', 'Waiting min', 'Time at areas min', 'Areas'];
    const lines = [
      head,
      ...(d?.visits ?? []).map((v) => [
        v.date,
        v.patientNo,
        v.name,
        hhmm(v.arrived),
        hhmm(v.finished),
        v.totalMin,
        v.waitMin,
        v.chairMin,
        v.areas.map((a) => areaName.get(a) ?? a).join(' > '),
      ]),
    ].map((l) => l.map(csvCell).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `visit-times-${from}${to && to !== from ? `-to-${to}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card timeline-report">
      <div className="row between wrap">
        <h2>Patient time and waiting</h2>
        <div className="row wrap">
          <label>
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      </div>
      {d && (
        <>
          <div className="tiles">
            <div className="tile">
              <span className="muted">Patients</span>
              <strong>{d.summary.patients}</strong>
            </div>
            <div className="tile">
              <span className="muted">Average visit (arrival to finish)</span>
              <strong>{fmtMin(d.summary.avgTotal)}</strong>
            </div>
            <div className="tile">
              <span className="muted">Average waiting</span>
              <strong>{fmtMin(d.summary.avgWait)}</strong>
            </div>
            <div className="tile">
              <span className="muted">Average time with staff</span>
              <strong>{fmtMin(d.summary.avgChair)}</strong>
            </div>
          </div>
          <div className="row wrap tabs-row" role="tablist">
            {(
              [
                ['areas', 'RPT-24 Each area'],
                ['staff', 'RPT-33 Each staff member'],
                ['peak', 'RPT-34 Peak hours'],
                ['visits', 'RPT-36 Each visit'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={show === k} className={show === k ? 'primary' : ''} onClick={() => setShow(k)}>
                {label}
              </button>
            ))}
          </div>
          {show === 'areas' && (
            <table className="data">
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Patients</th>
                  <th>Average wait before</th>
                  <th>Average time there</th>
                  <th>Longest</th>
                </tr>
              </thead>
              <tbody>
                {d.areas.map((a) => (
                  <tr key={a.area} className={a.area === d.bottleneck ? 'bottleneck' : ''}>
                    <td>
                      {a.name} {a.area === d.bottleneck && <span className="wait-badge red">longest wait</span>}
                    </td>
                    <td>{a.patients}</td>
                    <td>{fmtMin(a.avgWait)}</td>
                    <td>{fmtMin(a.avgTime)}</td>
                    <td>{fmtMin(a.maxTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {show === 'staff' && (
            <table className="data">
              <thead>
                <tr>
                  <th>Staff member</th>
                  <th>Area</th>
                  <th>Patients</th>
                  <th>Average time per patient</th>
                </tr>
              </thead>
              <tbody>
                {d.staff.map((s) => (
                  <tr key={`${s.userId}-${s.area}`}>
                    <td>{s.name}</td>
                    <td>{s.areaName}</td>
                    <td>{s.patients}</td>
                    <td>{fmtMin(s.avgTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {show === 'peak' && (
            <div className="peak">
              <h3>Patients arriving by hour</h3>
              <div className="bars">
                {hours.map((x) => (
                  <div key={x.h} className="bar-col" title={`${x.n} patients ${x.h}:00 to ${x.h + 1}:00`}>
                    <span className="bar" style={{ height: `${(x.n / maxHour) * 100}%` }} />
                    <span className="small">{x.h}</span>
                    <span className="small muted">{x.n || ''}</span>
                  </div>
                ))}
              </div>
              <h3>By weekday and hour</h3>
              <table className="data heat">
                <thead>
                  <tr>
                    <th />
                    {hours.map((x) => (
                      <th key={x.h}>{x.h}</th>
                    ))}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {WEEKDAYS.map((w, i) => (
                    <tr key={w}>
                      <th>{w}</th>
                      {hours.map((x) => {
                        const n = d.peak.grid[i]![x.h]!;
                        return (
                          <td
                            key={x.h}
                            style={{
                              background: n ? `rgba(37, 99, 235, ${0.12 + (0.6 * n) / maxCell})` : undefined,
                            }}
                          >
                            {n || ''}
                          </td>
                        );
                      })}
                      <td>
                        <strong>{d.peak.byWeekday[i]}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {show === 'visits' && (
            <>
              <button onClick={exportCsv}>Download CSV</button>
              <table className="data">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Patient</th>
                    <th>Arrived</th>
                    <th>Finished</th>
                    <th>Total</th>
                    <th>Waiting</th>
                    <th>With staff</th>
                    <th>Areas</th>
                  </tr>
                </thead>
                <tbody>
                  {d.visits.map((v) => (
                    <tr key={v.visitId}>
                      <td>{v.date}</td>
                      <td>
                        {v.name} <span className="code">{v.patientNo}</span>
                      </td>
                      <td>{hhmm(v.arrived)}</td>
                      <td>{hhmm(v.finished)}</td>
                      <td>{fmtMin(v.totalMin)}</td>
                      <td>{fmtMin(v.waitMin)}</td>
                      <td>{fmtMin(v.chairMin)}</td>
                      <td className="small">{v.areas.map((a) => areaName.get(a) ?? a).join(' › ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {d.summary.patients === 0 && <p className="muted">No visits in these dates.</p>}
        </>
      )}
    </div>
  );
}

type RefRow = { month: string; source: string | null; sourceName: string | null; referredBy: string | null; patients: number };

/** Referral sources (RPT-37): new patients by who referred them, month by month. */
function ReferralReport() {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [from, setFrom] = useState(iso(start));
  const [to, setTo] = useState(iso(today));
  const r = useQuery({ queryKey: ['report-referrals', from, to], queryFn: () => api<{ rows: RefRow[] }>(`/api/reports/referrals?from=${from}&to=${to}`) });
  const rows = r.data?.rows ?? [];
  const bySource = new Map<string, number>();
  for (const x of rows) bySource.set(x.sourceName ?? 'Not asked', (bySource.get(x.sourceName ?? 'Not asked') ?? 0) + x.patients);
  const total = rows.reduce((s, x) => s + x.patients, 0);
  const exportCsv = () => {
    const lines = [['Month', 'Source', 'Referred by', 'New patients'], ...rows.map((x) => [x.month, x.sourceName ?? '', x.referredBy ?? '', x.patients])].map((l) => l.map(csvCell).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `referral-sources-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Referral sources</h2>
        <div className="row wrap">
          <label className="inline">
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="inline">
            to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button onClick={exportCsv} disabled={!rows.length}>
            Export (Excel / CSV)
          </button>
        </div>
      </div>
      <p className="muted small">New patients registered in the period, by who referred them (asked at registration).</p>
      <div className="chips">
        {[...bySource.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => (
          <span key={k} className="chip">
            {k}: <strong>{n}</strong> {total ? `(${Math.round((n * 100) / total)}%)` : ''}
          </span>
        ))}
      </div>
      <table className="data small">
        <thead>
          <tr>
            <th>Month</th>
            <th>Source</th>
            <th>Referred by</th>
            <th>New patients</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x, n) => (
            <tr key={n}>
              <td>{x.month}</td>
              <td>{x.sourceName ?? <span className="muted">not asked</span>}</td>
              <td>{x.referredBy ?? ''}</td>
              <td>{x.patients}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
