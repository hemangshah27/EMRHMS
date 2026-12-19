import { RulesCard } from '../clinical/RulesCard';
import { PackagesCard } from '../clinical/Money';
import { useRules } from '../lists';
import { VitalsSettingsCard } from '../clinical/Vitals';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PRINT_WORD_FIELDS, SECTION, printWord, type LetterheadSettings, type PrintWordOverrides, type SessionUser } from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';
import type { PrintWordsReply } from '../clinical/Prints';

type Service = { code: string; label: string; module: string; rate: number | null; active: boolean; upcoming?: { rate: number | null; active: boolean; fromDate: string; by: string | null } | null };

export function SettingsPage({ me }: { me: SessionUser }) {
  const editable = canEdit(me, SECTION.settings);
  const lh = useQuery({ queryKey: ['letterhead'], queryFn: () => api<{ letterhead: Partial<LetterheadSettings> }>('/api/settings/letterhead') });
  const rates = useQuery({ queryKey: ['rates'], queryFn: () => api<{ services: Service[] }>('/api/settings/rates') });
  const [f, setF] = useState<Record<string, string>>({});
  const [r, setR] = useState<Service[]>([]);
  const [msg, setMsg] = useState('');
  const rules = useRules();
  const dated = rules.on('RUL-081', true);
  const [fromDate, setFromDate] = useState('');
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
      const res = await api<{ changed: number }>('/api/settings/rates', { method: 'PUT', body: { rates: r.map((s) => ({ code: s.code, rate: s.rate, active: s.active })), fromDate: dated && fromDate ? fromDate : null } });
      setMsg(`Price list saved (${res.changed} changed${dated && fromDate && fromDate > new Date().toLocaleDateString('en-CA') ? `, from ${fromDate}` : ''}).`);
      void rates.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div>
      {msg && <p className="banner">{msg}</p>}
      <RulesCard editable={editable} />
      <VitalsSettingsCard editable={editable} />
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
        <p className="muted">Services come from the masters (BL-01) of the modules switched on. A blank rate is typed on each bill. Bills already made keep the rate they were made with.</p>
        {dated && editable && (
          <label className="inline">
            New rates start on <input type="date" min={new Date().toLocaleDateString('en-CA')} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />{' '}
            <span className="muted small">(blank = today; a later date waits until that day, RUL-081)</span>
          </label>
        )}
        <table className="data small">
          <thead>
            <tr>
              <th>Code</th>
              <th>Service</th>
              <th>Module</th>
              <th>Rate ₹</th>
              <th>In use</th>
              {dated && <th>Next rate</th>}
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
                {dated && <td className="muted small">{s.upcoming ? `₹ ${s.upcoming.rate ?? '—'} from ${s.upcoming.fromDate}${s.upcoming.active ? '' : ' (not in use)'}` : ''}</td>}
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
      <PackagesCard editable={editable} services={r} />
      <PrintWordsCard editable={editable || canEdit(me, SECTION.diagnosisRx)} />
      <ClosedDaysCard editable={editable || canEdit(me, SECTION.queue)} />
      <EmailCard editable={editable} />
    </div>
  );
}

/**
 * Print words (Hindi / Gujarati): the words printed for the patient. Drafts are shown faint; type a
 * correction to replace a draft, or leave it blank to keep the draft (English when there is none).
 */
function PrintWordsCard({ editable }: { editable: boolean }) {
  const [field, setField] = useState('RX-02');
  const words = useQuery({ queryKey: ['print-words'], queryFn: () => api<PrintWordsReply>('/api/settings/print-words') });
  const opts = useQuery({ queryKey: ['print-word-opts', field], queryFn: () => api<{ options: { code: string; label: string }[] }>(`/api/lists/options?field=${field}&limit=200`) });
  const [edit, setEdit] = useState<PrintWordOverrides>({});
  const [msg, setMsg] = useState('');
  const own = (code: string, l: 'hi' | 'gu') => edit[code]?.[l] ?? words.data?.words[code]?.[l] ?? '';
  const draft = (code: string, label: string, l: 'hi' | 'gu') => printWord(code, label, l, words.data?.drafts, field);
  const save = async () => {
    setMsg('');
    try {
      const r = await api<{ words: PrintWordOverrides }>('/api/settings/print-words', { method: 'PUT', body: { words: edit } });
      words.refetch();
      setEdit({});
      setMsg(`Saved (${Object.keys(r.words).length} corrected words in all).`);
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card">
      <h2>Print words (Hindi / Gujarati)</h2>
      <p className="muted small">
        Medicine doses, instructions and advice print in the patient's language. Faint words are drafts that need a check by a native speaker: type the right words to replace them. Words left blank and
        without a draft print in English.
      </p>
      <select value={field} onChange={(e) => (setField(e.target.value), setEdit({}))}>
        {PRINT_WORD_FIELDS.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
      <table className="data small">
        <thead>
          <tr>
            <th>English</th>
            <th>हिन्दी</th>
            <th>ગુજરાતી</th>
          </tr>
        </thead>
        <tbody>
          {opts.data?.options.map((o) => (
            <tr key={o.code}>
              <td>
                {o.label} <span className="code">{o.code}</span>
              </td>
              {(['hi', 'gu'] as const).map((l) => {
                const d = draft(o.code, o.label, l);
                return (
                  <td key={l}>
                    <input
                      disabled={!editable}
                      value={own(o.code, l)}
                      placeholder={d !== o.label ? d : ''}
                      onChange={(e) => setEdit({ ...edit, [o.code]: { ...(edit[o.code] ?? words.data?.words[o.code] ?? {}), [l]: e.target.value } })}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <div className="row">
          <button className="primary" disabled={!Object.keys(edit).length} onClick={save}>
            {t('save')}
          </button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      )}
    </div>
  );
}

type EmailAccount = { host: string; port: number; secure: boolean; user: string; from: string; fromName?: string; hasPassword?: boolean };

/**
 * Settings > Email (follow-up box, RUL-113): the clinic mail account the software sends visit papers from.
 * Gmail: smtp.gmail.com, port 465, TLS on, and an app password (Google account > Security > App passwords).
 * The password is kept on the clinic server and never shown again.
 */
function EmailCard({ editable }: { editable: boolean }) {
  const rules = useRules();
  const q = useQuery({ queryKey: ['email-settings'], queryFn: () => api<{ email: EmailAccount | null }>('/api/settings/email') });
  const [f, setF] = useState<EmailAccount & { password: string }>({ host: '', port: 465, secure: true, user: '', from: '', fromName: '', password: '' });
  const [test, setTest] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (q.data?.email) setF((x) => ({ ...x, ...q.data!.email!, password: '' }));
  }, [q.data]);
  const save = async () => {
    setMsg('');
    try {
      await api('/api/settings/email', { method: 'PUT', body: { host: f.host, port: Number(f.port), secure: f.secure, user: f.user, password: f.password || undefined, from: f.from, fromName: f.fromName || undefined } });
      setMsg('Saved.');
      void q.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const sendTest = async () => {
    setMsg('Sending a test email…');
    try {
      await api('/api/settings/email/test', { body: { to: test } });
      setMsg(`Test email sent to ${test}.`);
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card">
      <h2>Email (clinic mail account)</h2>
      <p className="muted small">
        {rules.on('RUL-113', false)
          ? 'Visit papers are emailed from this account (RUL-113 on). Needs internet on the clinic server.'
          : 'Now: the PDF is saved and the mail app opens (RUL-113 off). Fill this in and switch RUL-113 on to send from the software.'}{' '}
        Gmail: smtp.gmail.com, port 465, TLS on, and an app password.
      </p>
      <div className="form-grid">
        <label>
          Mail server
          <input value={f.host} disabled={!editable} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="smtp.gmail.com" />
        </label>
        <label>
          Port
          <input className="num" value={f.port} disabled={!editable} onChange={(e) => setF({ ...f, port: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
        </label>
        <label className="tick">
          <input type="checkbox" checked={f.secure} disabled={!editable} onChange={(e) => setF({ ...f, secure: e.target.checked })} /> TLS from the start (port 465)
        </label>
        <label>
          User name
          <input value={f.user} disabled={!editable} onChange={(e) => setF({ ...f, user: e.target.value })} autoComplete="off" />
        </label>
        <label>
          Password {q.data?.email?.hasPassword && <span className="muted small">(saved; leave empty to keep)</span>}
          <input type="password" value={f.password} disabled={!editable} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        </label>
        <label>
          From address
          <input type="email" value={f.from} disabled={!editable} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label>
          From name
          <input value={f.fromName ?? ''} disabled={!editable} onChange={(e) => setF({ ...f, fromName: e.target.value })} placeholder="Clinic name" />
        </label>
      </div>
      {editable && (
        <div className="row wrap">
          <button className="primary" onClick={() => void save()}>
            Save
          </button>
          <input type="email" placeholder="send a test to…" value={test} onChange={(e) => setTest(e.target.value)} />
          <button onClick={() => void sendTest()} disabled={!test}>
            Send test
          </button>
        </div>
      )}
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}

type Closed = { weekly: number[]; dates: { date: string; note?: string | null }[] };
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Settings > Closed days (RUL-117): weekly off days and holidays; a follow-up date on one moves to the next open day (or the day before). */
function ClosedDaysCard({ editable }: { editable: boolean }) {
  const q = useQuery({ queryKey: ['closed-days'], queryFn: () => api<{ closed: Closed }>('/api/settings/closed-days') });
  const [c, setC] = useState<Closed>({ weekly: [], dates: [] });
  const [d, setD] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (q.data) setC(q.data.closed);
  }, [q.data]);
  const save = async (next: Closed) => {
    setC(next);
    setMsg('');
    try {
      await api('/api/settings/closed-days', { method: 'PUT', body: next });
      setMsg('Saved.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const today = new Date().toLocaleDateString('en-CA');
  return (
    <div className="card">
      <h2>Closed days</h2>
      <p className="muted small">A follow-up that falls on a closed day moves to the next open day (Settings &gt; Rules RUL-117; off: the day before).</p>
      <div className="row wrap">
        <span>Weekly off:</span>
        {WEEK.map((w, i) => (
          <label key={w} className="tick">
            <input type="checkbox" disabled={!editable} checked={c.weekly.includes(i)} onChange={(e) => void save({ ...c, weekly: e.target.checked ? [...c.weekly, i] : c.weekly.filter((x) => x !== i) })} /> {w}
          </label>
        ))}
      </div>
      {editable && (
        <div className="row wrap">
          <input type="date" value={d} min={today} onChange={(e) => setD(e.target.value)} />
          <input placeholder="Holiday / reason" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={!d} onClick={() => (void save({ ...c, dates: [...c.dates.filter((x) => x.date !== d), { date: d, note: note || null }] }), setD(''), setNote(''))}>
            Add closed day
          </button>
        </div>
      )}
      <div className="row wrap">
        {c.dates
          .filter((x) => x.date >= today)
          .map((x) => (
            <span key={x.date} className="chip">
              {new Date(`${x.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
              {x.note && ` · ${x.note}`}
              {editable && (
                <button className="link" onClick={() => void save({ ...c, dates: c.dates.filter((y) => y.date !== x.date) })} title="Remove">
                  ✕
                </button>
              )}
            </span>
          ))}
      </div>
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
