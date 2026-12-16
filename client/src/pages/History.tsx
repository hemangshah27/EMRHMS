import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { TREND_BY_CODE, TREND_PARAMS, abnormalWhy, gradeChanges, myopiaPerYear, type TrendPoint, type VisitPoints } from '@avc/shared';
import { api } from '../api';
import type { Patient } from './Patients';
import { useHistory, type History } from '../clinical/hooks';

/**
 * Visit history and trends (HIS-01..06, M3): every visit in a list, two case papers side by side,
 * the trend table with abnormal values in red, a graph per value, grade change over a chosen
 * period and the treatment timeline. Built from the saved record only.
 */

const TABS = [
  ['visits', 'Visits'],
  ['compare', 'Case papers side by side'],
  ['trends', 'Trend table and graph'],
  ['grades', 'Grade change'],
  ['treatment', 'Treatment timeline'],
] as const;
type Tab = (typeof TABS)[number][0];

const short = (d: string) => {
  const [y, m, dd] = d.split('-');
  return `${dd}/${m}/${y!.slice(2)}`;
};

const PERIODS = [
  ['3m', 'Last 3 months', 3],
  ['6m', 'Last 6 months', 6],
  ['1y', 'Last year', 12],
  ['3y', 'Last 3 years', 36],
  ['all', 'All visits', 0],
] as const;

function since(period: string, today: string): string | null {
  const p = PERIODS.find((x) => x[0] === period);
  if (!p || !p[2]) return null;
  const d = new Date(`${today}T00:00:00`);
  d.setMonth(d.getMonth() - p[2]);
  return d.toISOString().slice(0, 10);
}

export function HistoryPage() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'visits';
  const set = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp);
    if (v == null) n.delete(k);
    else n.set(k, v);
    setSp(n, { replace: true });
  };
  const p = useQuery({ queryKey: ['patient', id], enabled: !!id, queryFn: () => api<{ patient: Patient }>(`/api/patients/${id}`) });
  const h = useHistory(id);
  const period = sp.get('period') ?? 'all';
  const today = new Date().toISOString().slice(0, 10);
  const from = sp.get('from') ?? since(period, today);
  const to = sp.get('to');
  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);

  if (h.isLoading || p.isLoading) return <p>Loading…</p>;
  if (h.error || !h.data) return <p className="error">Could not load the history.</p>;
  const pt = p.data?.patient;
  const data = h.data;
  const points = data.points.filter((v) => inRange(v.date));
  const visits = data.visits.filter((v) => inRange(v.date));

  return (
    <div>
      <div className="card">
        <div className="row between">
          <div>
            <h2 style={{ margin: 0 }}>History and trends{pt ? `: ${pt.name}` : ''}</h2>
            {pt && <span className="code">{pt.patientNo}</span>} <span className="muted">· {data.visits.length} visits</span>
          </div>
          <Link to={`/patients/${id}`}>Back to patient</Link>
        </div>
        <div className="row wrap hist-tabs">
          <div className="tabs">
            {TABS.map(([k, label]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => set('tab', k)}>
                {label}
              </button>
            ))}
          </div>
          {tab !== 'compare' && (
            <label className="inline">
              Period
              <select value={sp.get('from') ? 'custom' : period} onChange={(e) => {
                const n = new URLSearchParams(sp);
                n.delete('from');
                n.delete('to');
                if (e.target.value === 'custom') n.set('from', since('1y', today)!);
                else n.set('period', e.target.value);
                setSp(n, { replace: true });
              }}>
                {PERIODS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
                <option value="custom">From – to…</option>
              </select>
            </label>
          )}
          {tab !== 'compare' && sp.get('from') && (
            <>
              <input type="date" value={from ?? ''} onChange={(e) => set('from', e.target.value || null)} />
              <span>to</span>
              <input type="date" value={to ?? ''} onChange={(e) => set('to', e.target.value || null)} />
            </>
          )}
        </div>
      </div>
      {tab === 'visits' && <VisitList visits={visits} />}
      {tab === 'compare' && <Compare data={data} a={sp.get('a')} b={sp.get('b')} set={set} />}
      {tab === 'trends' && <Trends points={points} param={sp.get('param')} setParam={(v) => set('param', v)} />}
      {tab === 'grades' && <Grades points={points} />}
      {tab === 'treatment' && <Treatment visits={visits} />}
    </div>
  );
}

/* --------------------------------------------------------------- HIS-01 visit list */

function VisitList({ visits }: { visits: History['visits'] }) {
  const [q, setQ] = useState('');
  const shown = visits.filter((v) => !q || JSON.stringify(v).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card">
      <div className="row">
        <input placeholder="Filter: diagnosis, medicine, doctor…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 320 }} />
        <span className="muted small">{shown.length} shown</span>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Date</th>
            <th>Visit</th>
            <th>Doctor</th>
            <th>Complaints</th>
            <th>Diagnoses</th>
            <th>Treatment</th>
            <th>Bill</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((v) => (
            <tr key={v.id}>
              <td>{short(v.date)}</td>
              <td>
                {v.reason ?? v.mode}
                {v.status !== 'completed' && <span className="tag">{v.status}</span>}
              </td>
              <td>{v.doctor ?? '—'}</td>
              <td>{v.complaints.join(', ') || '—'}</td>
              <td>{v.diagnoses.join('; ') || '—'}</td>
              <td className="small">{[...v.medicines.map((m) => `${m.eye ? `${m.eye} ` : ''}${m.text}`), ...v.procedures].join('; ') || '—'}</td>
              <td>{v.billPaise != null ? `₹${(v.billPaise / 100).toFixed(0)}` : '—'}</td>
              <td className="row tight">
                <Link to={`/visits/${v.id}`}>open</Link>
                <a href={`/print/visit/${v.id}`} target="_blank" rel="noreferrer">
                  print
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!shown.length && <p className="muted">No visits in this period.</p>}
    </div>
  );
}

/* --------------------------------------------------------------- HIS-02 side by side */

function Compare({ data, a, b, set }: { data: History; a: string | null; b: string | null; set: (k: string, v: string | null) => void }) {
  const left = a ?? data.visits[1]?.id ?? data.visits[0]?.id ?? null;
  const right = b ?? data.visits[0]?.id ?? null;
  const pick = (k: 'a' | 'b', v: string | null) => (
    <select value={v ?? ''} onChange={(e) => set(k, e.target.value)}>
      {data.visits.map((x) => (
        <option key={x.id} value={x.id}>
          {short(x.date)} {x.diagnoses[0] ? `– ${x.diagnoses[0]}` : ''}
        </option>
      ))}
    </select>
  );
  if (!data.visits.length) return <p className="muted card">No visits yet.</p>;
  return (
    <div className="card">
      <div className="side-by-side">
        <div>
          <div className="row">Earlier: {pick('a', left)}</div>
          {left && <iframe title="Earlier case paper" src={`/print/visit/${left}?embed=1`} />}
        </div>
        <div>
          <div className="row">Later: {pick('b', right)}</div>
          {right && <iframe title="Later case paper" src={`/print/visit/${right}?embed=1`} />}
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- HIS-03/04 trends */

type Row = { param: string; eye: 'RE' | 'LE' | null; name: string };

function rowsOf(points: VisitPoints[]): Row[] {
  const seen = new Map<string, Row>();
  for (const v of points)
    for (const p of v.points) {
      const k = `${p.param}|${p.eye ?? ''}`;
      if (!seen.has(k)) seen.set(k, { param: p.param, eye: p.eye, name: TREND_BY_CODE.get(p.param)?.name ?? p.param });
    }
  const order = (c: string) => {
    const i = TREND_PARAMS.findIndex((x) => x.code === c);
    return i < 0 ? 99 : i;
  };
  return [...seen.values()].sort((x, y) => order(x.param) - order(y.param) || (x.eye === 'RE' ? 0 : x.eye === 'LE' ? 1 : 2) - (y.eye === 'RE' ? 0 : y.eye === 'LE' ? 1 : 2));
}

function Trends({ points, param, setParam }: { points: VisitPoints[]; param: string | null; setParam: (p: string | null) => void }) {
  const rows = useMemo(() => rowsOf(points), [points]);
  const dates = points.map((v) => v.date);
  const cell = (r: Row, vi: number): { p: TrendPoint; why: string | null } | null => {
    const v = points[vi]!;
    const p = v.points.find((x) => x.param === r.param && x.eye === r.eye);
    if (!p) return null;
    let prev: { point: TrendPoint; date: string } | null = null;
    for (let j = vi - 1; j >= 0 && !prev; j--) {
      const q = points[j]!.points.find((x) => x.param === r.param && x.eye === r.eye);
      if (q) prev = { point: q, date: points[j]!.date };
    }
    const other = v.points.find((x) => x.param === r.param && x.eye && x.eye !== r.eye) ?? null;
    return { p, why: abnormalWhy(p, prev, v.date, { age: v.age, otherEye: other }) };
  };
  const params = [...new Set(rows.map((r) => r.param))];
  const shownParam = param && params.includes(param) ? param : params[0] ?? null;
  if (!rows.length) return <p className="card muted">No measured values in this period.</p>;
  return (
    <>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="data trend">
          <thead>
            <tr>
              <th>Value</th>
              <th>Eye</th>
              {dates.map((d, i) => (
                <th key={i}>{short(d)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.param}|${r.eye}`} className={r.param === shownParam ? 'active' : ''} onClick={() => setParam(r.param)} style={{ cursor: 'pointer' }}>
                <td>{r.name}</td>
                <td>{r.eye ? <span className={`eye-badge small ${r.eye}`}>{r.eye}</span> : ''}</td>
                {points.map((_, i) => {
                  const c = cell(r, i);
                  return (
                    <td key={i} className={c?.why ? 'bad' : ''} title={c?.why ?? ''}>
                      {c?.p.text ?? ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Red: outside the usual range or a worrying change (hover for the reason). Click a row to see its graph.</p>
      </div>
      {shownParam && <Graph points={points} param={shownParam} />}
    </>
  );
}

const EYE_COLOUR = { RE: '#1d4ed8', LE: '#15803d', '': '#6d28d9' } as const;

function Graph({ points, param }: { points: VisitPoints[]; param: string }) {
  const def = TREND_BY_CODE.get(param);
  const series = (['RE', 'LE', ''] as const)
    .map((eye) => ({
      eye,
      pts: points.flatMap((v) => v.points.filter((p) => p.param === param && (p.eye ?? '') === eye && p.value != null).map((p) => ({ t: Date.parse(v.date), v: p.value!, text: p.text, date: v.date }))),
    }))
    .filter((s) => s.pts.length);
  const all = series.flatMap((s) => s.pts);
  if (!all.length) return null;
  const W = 820;
  const H = 280;
  const L = 56;
  const R = 44;
  const T = 16;
  const B = 34;
  const band = def?.band ?? [null, null];
  let lo = Math.min(...all.map((p) => p.v), ...(band.filter((x) => x != null) as number[]));
  let hi = Math.max(...all.map((p) => p.v), ...(band.filter((x) => x != null) as number[]));
  if (hi - lo < 1e-9) (lo -= 1), (hi += 1);
  const pad = (hi - lo) * 0.1;
  lo -= pad;
  hi += pad;
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const x = (t: number) => (t1 === t0 ? (L + W - R) / 2 : L + ((t - t0) / (t1 - t0)) * (W - L - R));
  const flip = def?.lowerIsBetter ? -1 : 1; // vision: better (lower LogMAR) at the top
  const y = (v: number) => (flip > 0 ? T + ((hi - v) / (hi - lo)) * (H - T - B) : T + ((v - lo) / (hi - lo)) * (H - T - B));
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const bandLo = band[0] ?? lo;
  const bandHi = band[1] ?? hi;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>
        {def?.name ?? param} {def?.unit ? <span className="muted">({def.unit})</span> : null}
      </h3>
      <svg className="trend-graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${def?.name ?? param} over time`}>
        {def?.band && <rect x={L} width={W - L - R} y={Math.min(y(bandLo), y(bandHi))} height={Math.abs(y(bandHi) - y(bandLo))} fill="#e9f7ee" />}
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#eef1f5" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end">
              {Math.abs(hi - lo) < 5 ? v.toFixed(2) : Math.round(v)}
            </text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="#c9ced6" />
        {[...new Set(all.map((p) => p.date))].map((d) => (
          <text key={d} x={x(Date.parse(d))} y={H - B + 16} textAnchor="middle">
            {short(d)}
          </text>
        ))}
        {series.map((s) => (
          <g key={s.eye}>
            <polyline fill="none" stroke={EYE_COLOUR[s.eye]} strokeWidth={2.5} points={s.pts.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')} />
            {s.pts.map((p, i) => (
              <circle key={i} cx={x(p.t)} cy={y(p.v)} r={4.5} fill={EYE_COLOUR[s.eye]}>
                <title>
                  {s.eye} {short(p.date)}: {p.text}
                </title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div>
        {series.map((s) => (
          <span key={s.eye} className="legend-line">
            <i style={{ background: EYE_COLOUR[s.eye] }} /> {s.eye || 'Both / not eye-specific'}
          </span>
        ))}
        {def?.band && (
          <span className="legend-line">
            <i style={{ background: '#bfe6cb', height: 10 }} /> usual range
          </span>
        )}
        {def?.lowerIsBetter && <span className="muted small">Better vision is higher on the graph.</span>}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- HIS-05 grade change */

function Grades({ points }: { points: VisitPoints[] }) {
  const g = gradeChanges(points);
  const myo = (['RE', 'LE'] as const).map((e) => [e, myopiaPerYear(points, e)] as const).filter(([, v]) => v != null);
  return (
    <div className="card">
      {g.length ? (
        <table className="data">
          <thead>
            <tr>
              <th>Scale</th>
              <th>Eye</th>
              <th>First in period</th>
              <th>Latest</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {g.map((x) => (
              <tr key={`${x.scale}|${x.eye}`}>
                <td>{TREND_PARAMS.find((p) => p.scales?.includes(x.scale))?.name ?? x.scale}</td>
                <td>{x.eye ? <span className={`eye-badge small ${x.eye}`}>{x.eye}</span> : ''}</td>
                <td>
                  {x.first.text} <span className="muted">({short(x.first.date)})</span>
                </td>
                <td>
                  {x.latest.text} <span className="muted">({short(x.latest.date)})</span>
                </td>
                <td className={x.trend === 'worse' ? 'error' : x.trend === 'better' ? 'ok' : 'muted'}>{x.trend === 'worse' ? '▲ worse' : x.trend === 'better' ? '▼ better' : 'same'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No graded diagnoses in this period.</p>
      )}
      {myo.length > 0 && (
        <p>
          Myopia change per year (spherical equivalent):{' '}
          {myo.map(([e, v]) => (
            <span key={e} className={v! <= -0.5 ? 'error' : ''} style={{ marginRight: '1rem' }}>
              {e} {v! > 0 ? '+' : ''}
              {v!.toFixed(2)} D/yr
            </span>
          ))}
          <span className="muted small"> (−0.50 D a year or faster is fast progression)</span>
        </p>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- HIS-06 treatment timeline */

function Treatment({ visits }: { visits: History['visits'] }) {
  const rows = [...visits].reverse().filter((v) => v.medicines.length || v.procedures.length);
  if (!rows.length) return <p className="card muted">No medicines or procedures in this period.</p>;
  return (
    <div className="card">
      <table className="data">
        <thead>
          <tr>
            <th>Date</th>
            <th>Medicines</th>
            <th>Procedures</th>
            <th>Diagnoses</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id}>
              <td>{short(v.date)}</td>
              <td>
                {v.medicines.map((m, i) => (
                  <div key={i}>
                    {m.eye && <span className={`eye-badge small ${m.eye}`}>{m.eye}</span>} {m.text}
                  </div>
                ))}
              </td>
              <td>{v.procedures.join('; ')}</td>
              <td className="muted">{v.diagnoses.join('; ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
