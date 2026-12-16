import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { APPOINTMENT_STATUS, SECTION, type SessionUser } from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCoreLists } from '../lists';
import type { Patient } from './Patients';

type Row = {
  appointment: { id: string; patientId: string | null; name: string | null; mobile: string | null; startAt: string; minutes: number; status: string; reason: string | null; note: string | null; visitId: string | null };
  patientNo: string | null;
  patientName: string | null;
  doctorName: string | null;
};

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function AppointmentsPage({ me }: { me: SessionUser }) {
  const nav = useNavigate();
  const lists = useCoreLists();
  const [date, setDate] = useState(localDate());
  const [msg, setMsg] = useState('');
  const list = useQuery({ queryKey: ['appointments', date], queryFn: () => api<{ appointments: Row[] }>(`/api/appointments?date=${date}`) });
  const [f, setF] = useState({ time: '10:00', minutes: '10', name: '', mobile: '', patientId: '', doctorId: '', reason: '', note: '' });
  const [pq, setPq] = useState('');
  const found = useQuery({ queryKey: ['patients', pq], enabled: pq.length >= 2, queryFn: () => api<{ patients: Patient[] }>(`/api/patients?q=${encodeURIComponent(pq)}&limit=8`) });
  if (lists.data) seedLabels([...lists.data.appointmentStatuses, ...lists.data.visitReasons]);
  const editable = canEdit(me, SECTION.queue);

  const book = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      await api('/api/appointments', {
        body: {
          patientId: f.patientId || null,
          name: f.patientId ? null : f.name,
          mobile: f.mobile || null,
          doctorId: f.doctorId || (lists.data?.doctors.length === 1 ? lists.data.doctors[0]!.id : null),
          reason: f.reason || null,
          note: f.note || null,
          minutes: Number(f.minutes),
          startAt: new Date(`${date}T${f.time}:00`).toISOString(),
        },
      });
      setF({ ...f, name: '', mobile: '', patientId: '', note: '' });
      setPq('');
      void list.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const act = async (url: string, body?: object) => {
    try {
      await api(url, { body: body ?? {} });
      void list.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div className="split wide-left">
      <div className="card">
        <div className="row between">
          <h2>{t('appointments')}</h2>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {msg && <p className="error">{msg}</p>}
        <table className="data">
          <tbody>
            {list.data?.appointments.map((r) => (
              <tr key={r.appointment.id}>
                <td className="big">{new Date(r.appointment.startAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
                <td>
                  <strong>{r.patientName ?? r.appointment.name}</strong> {r.patientNo && <span className="code">{r.patientNo}</span>}
                  <div className="muted">
                    {r.appointment.mobile} {labelOf(r.appointment.reason)} {r.appointment.note}
                  </div>
                </td>
                <td>{r.doctorName ?? ''}</td>
                <td>{labelOf(r.appointment.status)}</td>
                <td className="actions">
                  {editable && r.appointment.status === APPOINTMENT_STATUS.booked && (
                    <>
                      {r.appointment.patientId ? (
                        <button onClick={() => act(`/api/appointments/${r.appointment.id}/arrive`)}>{t('arrived')}</button>
                      ) : (
                        <button
                          onClick={() =>
                            nav(`/patients/new?${new URLSearchParams({ appointment: r.appointment.id, name: r.appointment.name ?? '', mobile: r.appointment.mobile ?? '' })}`)
                          }
                        >
                          {t('register')}
                        </button>
                      )}
                      <button onClick={() => act(`/api/appointments/${r.appointment.id}/status`, { status: APPOINTMENT_STATUS.noShow })}>No-show</button>
                      <button className="link" onClick={() => act(`/api/appointments/${r.appointment.id}/status`, { status: APPOINTMENT_STATUS.cancelled })}>
                        {t('cancel')}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.appointments.length === 0 && <p className="muted">No appointments on this day.</p>}
      </div>
      {editable && (
        <form className="card" onSubmit={book}>
          <h3>{t('book')}</h3>
          <label>
            Registered patient (search)
            <input value={pq} onChange={(e) => (setPq(e.target.value), setF({ ...f, patientId: '' }))} placeholder={t('searchPatient')} />
          </label>
          {pq.length >= 2 && !f.patientId && (
            <ul className="list">
              {found.data?.patients.map((p) => (
                <li key={p.id} onClick={() => (setF({ ...f, patientId: p.id, mobile: p.mobile ?? '' }), setPq(`${p.name} (${p.patientNo})`))}>
                  {p.name} <span className="code">{p.patientNo}</span>
                </li>
              ))}
            </ul>
          )}
          {!f.patientId && (
            <label>
              Or new caller's {t('name').toLowerCase()}
              <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </label>
          )}
          <label>
            {t('mobile')}
            <input value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} />
          </label>
          <div className="row">
            <label>
              {t('time')}
              <select value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} title="Point and turn the mouse wheel, or use the arrow keys">
                {timeSlots(f.time).map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Minutes
              <select value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })}>
                {[5, 10, 15, 20, 30].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            {t('doctor')}
            <select value={f.doctorId || (lists.data?.doctors.length === 1 ? lists.data.doctors[0]!.id : '')} onChange={(e) => setF({ ...f, doctorId: e.target.value })}>
              <option value="" />
              {lists.data?.doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('reason')}
            <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
              <option value="" />
              {lists.data?.visitReasons.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Note
            <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </label>
          <button className="primary">{t('book')}</button>
        </form>
      )}
    </div>
  );
}

/** Appointment times every 5 minutes, 7 am to 10 pm (plus the saved time if it is off the grid). */
function timeSlots(current: string): string[] {
  const out: string[] = [];
  for (let m = 7 * 60; m < 22 * 60; m += 5) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  if (current && !out.includes(current)) out.push(current);
  return out.sort();
}
