import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SECTION, type LetterheadSettings, type SessionUser } from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';

type Service = { code: string; label: string; module: string; rate: number | null; active: boolean };

export function SettingsPage({ me }: { me: SessionUser }) {
  const editable = canEdit(me, SECTION.settings);
  const lh = useQuery({ queryKey: ['letterhead'], queryFn: () => api<{ letterhead: Partial<LetterheadSettings> }>('/api/settings/letterhead') });
  const rates = useQuery({ queryKey: ['rates'], queryFn: () => api<{ services: Service[] }>('/api/settings/rates') });
  const [f, setF] = useState<Record<string, string>>({});
  const [r, setR] = useState<Service[]>([]);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (lh.data) setF(Object.fromEntries(Object.entries(lh.data.letterhead).map(([k, v]) => [k, v ?? ''])));
  }, [lh.data]);
  useEffect(() => {
    if (rates.data) setR(rates.data.services);
  }, [rates.data]);

  const fields: [keyof LetterheadSettings, string][] = [
    ['clinicName', 'Clinic / hospital name'],
    ['tagline', 'Line under the name'],
    ['address', 'Address'],
    ['phone', 'Phone'],
    ['email', 'Email'],
    ['registrationNo', 'Registration no.'],
    ['gstin', 'GSTIN'],
    ['doctorName', 'Doctor name (on prescriptions)'],
    ['doctorQualification', 'Qualification'],
    ['doctorRegNo', 'Medical council reg. no.'],
    ['footer', 'Footer line'],
  ];
  const saveLh = async () => {
    try {
      const body = Object.fromEntries(fields.map(([k]) => [k, f[k]?.trim() || (k === 'clinicName' ? '' : null)]));
      await api('/api/settings/letterhead', { method: 'PUT', body });
      setMsg('Letterhead saved.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const saveRates = async () => {
    try {
      const res = await api<{ changed: number }>('/api/settings/rates', { method: 'PUT', body: { rates: r.map((s) => ({ code: s.code, rate: s.rate, active: s.active })) } });
      setMsg(`Price list saved (${res.changed} changed).`);
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div>
      {msg && <p className="banner">{msg}</p>}
      <div className="card">
        <h2>Letterhead for prints</h2>
        <div className="form-grid">
          {fields.map(([k, label]) => (
            <label key={k} className={k === 'address' || k === 'footer' ? 'span4' : 'span2'}>
              {label}
              <input disabled={!editable} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        {editable && (
          <button className="primary" onClick={saveLh}>
            {t('save')}
          </button>
        )}
      </div>
      <div className="card">
        <h2>Price list</h2>
        <p className="muted">Services come from the masters (BL-01) of the modules switched on. A blank rate is typed on each bill.</p>
        <table className="data small">
          <thead>
            <tr>
              <th>Code</th>
              <th>Service</th>
              <th>Module</th>
              <th>Rate ₹</th>
              <th>In use</th>
            </tr>
          </thead>
          <tbody>
            {r.map((s, i) => (
              <tr key={s.code}>
                <td className="code">{s.code}</td>
                <td>{s.label}</td>
                <td>{s.module}</td>
                <td>
                  <input
                    className="num"
                    disabled={!editable}
                    inputMode="decimal"
                    value={s.rate ?? ''}
                    onChange={(e) => setR(r.map((x, j) => (j === i ? { ...x, rate: e.target.value === '' ? null : Number(e.target.value) } : x)))}
                  />
                </td>
                <td>
                  <input type="checkbox" disabled={!editable} checked={s.active} onChange={(e) => setR(r.map((x, j) => (j === i ? { ...x, active: e.target.checked } : x)))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && (
          <button className="primary" onClick={saveRates}>
            {t('save')}
          </button>
        )}
      </div>
    </div>
  );
}
