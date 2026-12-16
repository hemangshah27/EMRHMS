import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { paiseToRupees } from '@avc/shared';
import { api } from '../api';
import { t } from '../i18n';

type Day = {
  date: string;
  visits: number;
  newPatients: number;
  bills: number;
  billedPaise: number;
  duePaise: number;
  collected: { method: string; label: string; count: number; paise: number }[];
};

export function ReportsPage() {
  return (
    <>
      <DaySummary />
      <OccupationReport />
    </>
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
