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
