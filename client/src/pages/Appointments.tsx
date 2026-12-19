import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect } from 'react';
import type { Patient } from './Patients';
import { APPOINTMENT_STATUS, SECTION, VISIT_STATUS, WEEKDAY_SHORT, sitsOn, type SessionUser, type Sitting } from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCoreLists, useRules } from '../lists';
import { PatientFinder } from '../clinical/PatientFinder';
import { openFollowUpMessage } from '../keys';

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
  const [f, setF] = useState({ time: nextSlot(), minutes: '10', name: '', mobile: '', patientId: '', patientLabel: '', doctorId: '', reason: '', note: '' });
  // F1 from a patient: the booking form opens with that patient filled in
  const [sp] = useSearchParams();
  const forPatient = sp.get('patient');
  const pre = useQuery({ queryKey: ['patient', forPatient], enabled: !!forPatient, queryFn: () => api<{ patient: Patient }>(`/api/patients/${forPatient}`) });
  useEffect(() => {
    const pt = pre.data?.patient;
    if (pt) setF((x) => ({ ...x, patientId: pt.id, patientLabel: `${pt.name} (${pt.patientNo})`, mobile: pt.mobile ?? '' }));
  }, [pre.data?.patient.id]);
  if (lists.data) seedLabels([...lists.data.appointmentStatuses, ...lists.data.visitReasons]);
  const editable = canEdit(me, SECTION.queue);

  const day = useDaySchedule(date);
  const [outside, setOutside] = useState('');
  const book = async (e?: React.FormEvent, anyway = false) => {
    e?.preventDefault();
    setMsg('');
    setOutside('');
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
          ...(anyway ? { outside: true } : {}),
        },
      });
      setF({ ...f, name: '', mobile: '', patientId: '', patientLabel: '', note: '' });
      void list.refetch();
      void day.refetch();
    } catch (e) {
      const text = errorText(e);
      // RUL-133: outside the doctor's sitting asks once
      if (/OUTSIDE_SITTING/.test(text)) setOutside(text.replace(/^.*OUTSIDE_SITTING:\s*/, '').replace(/^./, (c) => c.toUpperCase()));
      else setMsg(text);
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
      <div>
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
      <DayPlanner date={date} onPickTime={editable ? (time) => setF((x) => ({ ...x, time })) : undefined} />
      <SittingsMonth date={date} onPick={setDate} />
      </div>
      {editable && (
        <form className="card" onSubmit={book} data-enter-next>
          <h3>{t('book')}</h3>
          <span className="field-label">Registered patient (type, then ↓ and Enter)</span>
          {f.patientId ? (
            <div className="row">
              <span className="picked">{f.patientLabel}</span>
              <button type="button" className="link" onClick={() => setF({ ...f, patientId: '', patientLabel: '', mobile: '' })}>
                change
              </button>
            </div>
          ) : (
            <PatientFinder placeholder={t('searchPatient')} onPick={(p) => setF({ ...f, patientId: p.id, patientLabel: `${p.name} (${p.patientNo})`, mobile: p.mobile ?? '' })} />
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
                {(lists.data?.appointmentLengths ?? []).map((m) => (
                  <option key={m.code} value={m.value}>
                    {m.value}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <DoctorPick
            day={day.data}
            value={f.doctorId || (lists.data?.doctors.length === 1 ? lists.data.doctors[0]!.id : '')}
            time={f.time}
            onChange={(doctorId, time) => setF({ ...f, doctorId, ...(time ? { time } : {}) })}
            onTime={(time) => setF({ ...f, time })}
          />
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
          {outside && (
            <div className="banner warn">
              {outside}
              <div className="row">
                <button type="button" onClick={() => void book(undefined, true)}>
                  Book anyway
                </button>
                <button type="button" className="link" onClick={() => setOutside('')}>
                  Change the time
                </button>
              </div>
            </div>
          )}
          <button className="primary">{t('book')}</button>
        </form>
      )}
      <FollowUpCalendar />
    </div>
  );
}

type FuItem = {
  key: string;
  visitId: string;
  visitDate: string;
  step: number;
  stepLabel: string | null;
  optional: boolean;
  date: string;
  precision: 'day' | 'week' | 'month';
  words: string;
  time: string | null;
  note: string | null;
  state: 'came' | 'booked' | 'missed' | 'due';
  reminded: boolean;
  patient: { id: string; name: string; patientNo: string; mobile: string | null; email: string | null };
};
const FU_STATE: Record<FuItem['state'], string> = { came: 'Came', booked: 'Booked', missed: 'Missed', due: 'Due' };

/**
 * Follow-up calendar (RUL-115): every follow-up fixed in the follow-up box, by month, years ahead too, with the
 * contact and a WhatsApp / email button. Came = a visit on or after 7 days before the date.
 */
export function FollowUpCalendar() {
  const rules = useRules();
  const nav = useNavigate();
  const [month, setMonth] = useState(localDate().slice(0, 7));
  const [list, setList] = useState<'month' | 'remind' | 'missed'>('month');
  const on = rules.on('RUL-115', true);
  const q = useQuery({ queryKey: ['follow-ups', list, month], enabled: on, queryFn: () => api<{ month: string; remindDays: number; items: FuItem[] }>(`/api/follow-ups?list=${list}&month=${month}`) });
  if (!on) return null;
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y!, m! - 1 + n, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const items = q.data?.items ?? [];
  const count = (st: FuItem['state']) => items.filter((i) => i.state === st).length;
  const title = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  return (
    <div className="card fu-cal">
      <div className="row between wrap">
        <h3>Follow-ups · {list === 'month' ? title : list === 'remind' ? `remind now (next ${q.data?.remindDays ?? 2} days)` : 'missed (last 60 days)'}</h3>
        <span className="seg">
          <button className={list === 'month' ? 'on' : ''} onClick={() => setList('month')}>Month</button>
          <button className={list === 'remind' ? 'on' : ''} onClick={() => setList('remind')} title="Due in the next days (Settings > Rules RUL-118): send a WhatsApp reminder">Remind</button>
          <button className={list === 'missed' ? 'on' : ''} onClick={() => setList('missed')}>Missed</button>
        </span>
        {list === 'month' && <div className="row">
          <button onClick={() => shift(-1)} title="Month before">◀</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button onClick={() => shift(1)} title="Next month">▶</button>
          <button onClick={() => shift(12)} title="Same month next year">+1 year</button>
        </div>}
      </div>
      <p className="muted small">
        {items.length} follow-ups · {count('due')} due · {count('booked')} booked · {count('came')} came · {count('missed')} missed
      </p>
      {items.length > 0 && (
        <table className="data small">
          <thead>
            <tr>
              <th>Date</th>
              <th>Patient</th>
              <th>Mobile / email</th>
              <th>Note</th>
              <th>From visit</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.key}>
                <td>
                  {i.precision === 'day' ? new Date(`${i.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : <span className="tag">{i.words.replace(/^in (the )?/, '')}</span>}
                  {i.time && ` ${i.time}`}
                  {i.stepLabel && <div className="muted small">after-surgery step: {i.stepLabel}{i.optional ? ' (if required)' : ''}</div>}
                </td>
                <td>
                  <a href={`/patients/${i.patient.id}`} onClick={(e) => (e.preventDefault(), nav(`/patients/${i.patient.id}`))}>
                    {i.patient.name}
                  </a>{' '}
                  <span className="code">{i.patient.patientNo}</span>
                </td>
                <td>
                  {i.patient.mobile ?? '—'}
                  {i.patient.email && <> · {i.patient.email}</>}
                </td>
                <td>{i.note}</td>
                <td>
                  <a href={`/visits/${i.visitId}`} onClick={(e) => (e.preventDefault(), nav(`/visits/${i.visitId}`))}>
                    {i.visitDate}
                  </a>
                </td>
                <td>
                  <span className={`tag fu-${i.state}`}>{FU_STATE[i.state]}</span>
                  {i.reminded && <span className="muted small"> · reminded</span>}
                </td>
                <td className="row">
                  {i.patient.mobile && (
                    <button
                      className="small"
                      onClick={() => void openFollowUpMessage(i.patient.id, i.visitId, i.step).then((m) => (m?.waNumber ? api(`/api/visits/${i.visitId}/sends`, { body: { channel: 'whatsapp', to: m.waNumber, sections: [] } }).then(() => q.refetch()) : null))}
                      title="WhatsApp reminder with the date"
                    >
                      WhatsApp
                    </button>
                  )}
                  {i.patient.email && (
                    <a className="button small" href={`mailto:${encodeURIComponent(i.patient.email)}?subject=${encodeURIComponent('Your follow-up visit')}&body=${encodeURIComponent(`Namaste ${i.patient.name}, your follow-up visit is due ${i.words}${i.time ? ` at ${i.time}` : ''}. ${i.note ?? ''}`)}`}>
                      Email
                    </a>
                  )}
                  {i.state !== 'came' && (
                    <button className="small" onClick={() => nav(`/appointments?patient=${i.patient.id}`)} title="Book this patient">
                      Book
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** The next free 5-minute time from now (10:00 before opening hours or after closing). */
function nextSlot(): string {
  const d = new Date();
  const m = Math.ceil((d.getHours() * 60 + d.getMinutes() + 1) / 5) * 5;
  if (m < 7 * 60 || m >= 22 * 60) return '10:00';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Appointment times every 5 minutes, 7 am to 10 pm (plus the saved time if it is off the grid). */
function timeSlots(current: string): string[] {
  const out: string[] = [];
  for (let m = 7 * 60; m < 22 * 60; m += 5) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  if (current && !out.includes(current)) out.push(current);
  return out.sort();
}

type Plan = {
  date: string;
  appointments: { id: string; startAt: string; minutes: number; status: string; reason: string | null; doctorId: string | null; patientId: string | null; name: string; patientNo: string | null }[];
  visits: { id: string; queueNo: number; status: string; doctorId: string | null; patientId: string; appointmentId: string | null; createdAt: string; name: string; patientNo: string }[];
};

/**
 * Doctor's day planner (RUL-071): hour by hour, the booked patients, the walk-ins who arrived that hour and
 * the free minutes left for booking. Click a free hour to book in it.
 */
export function DayPlanner({ date, onPickTime }: { date: string; onPickTime?: (hhmm: string) => void }) {
  const rules = useRules();
  const lists = useCoreLists();
  const nav = useNavigate();
  const doctors = lists.data?.doctors ?? [];
  const [doctorId, setDoctorId] = useState('');
  const doc = doctorId || (doctors.length === 1 ? doctors[0]!.id : '');
  const on = rules.on('RUL-071', true);
  const plan = useQuery({
    queryKey: ['planner', date, doc],
    enabled: on,
    refetchInterval: 60_000,
    queryFn: () => api<Plan>(`/api/planner?date=${date}${doc ? `&doctorId=${doc}` : ''}`),
  });
  if (!on) return null;
  const hourOf = (iso: string) => new Date(iso).getHours();
  const appts = (plan.data?.appointments ?? []).filter((a) => a.status !== APPOINTMENT_STATUS.cancelled);
  const walkIns = (plan.data?.visits ?? []).filter((v) => !v.appointmentId && v.status !== VISIT_STATUS.cancelled);
  const used = [...appts.map((a) => hourOf(a.startAt)), ...walkIns.map((v) => hourOf(v.createdAt))];
  const first = Math.min(9, ...used);
  const last = Math.max(19, ...used);
  const now = new Date();
  const today = date === localDate();
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const fmt = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="card planner">
      <div className="row between wrap">
        <h3>Day planner</h3>
        {doctors.length > 1 && (
          <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} title="Doctor">
            <option value="">All doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        <span className="muted small">
          {appts.length} booked · {walkIns.length} walk-in · {(plan.data?.visits ?? []).filter((v) => v.status === VISIT_STATUS.completed).length} done
        </span>
      </div>
      <table className="data small plan-grid">
        <tbody>
          {hours.map((h) => {
            const a = appts.filter((x) => hourOf(x.startAt) === h);
            const w = walkIns.filter((x) => hourOf(x.createdAt) === h);
            const past = today && h < now.getHours();
            const cur = today && h === now.getHours();
            // in the current hour only the minutes still ahead can be booked
            const free = Math.max(0, (cur ? 60 - now.getMinutes() : 60) - a.reduce((s, x) => s + x.minutes, 0));
            return (
              <tr key={h} className={`${past ? 'past' : ''} ${cur ? 'now' : ''}`}>
                <td className="plan-hour">{String(h).padStart(2, '0')}:00</td>
                <td>
                  {a.map((x) => (
                    <span key={x.id} className={`plan-chip appt ${x.status === APPOINTMENT_STATUS.waiting ? 'arrived' : ''} ${x.status === APPOINTMENT_STATUS.noShow ? 'noshow' : ''}`} onClick={() => x.patientId && nav(`/patients/${x.patientId}`)} title={`${fmt(x.startAt)} · ${x.minutes} min${x.reason ? ` · ${labelOf(x.reason)}` : ''} · ${labelOf(x.status)}`}>
                      {fmt(x.startAt)} {x.name}
                    </span>
                  ))}
                  {w.map((x) => (
                    <span key={x.id} className={`plan-chip walkin ${x.status === VISIT_STATUS.completed ? 'done' : ''}`} onClick={() => nav(`/visits/${x.id}`)} title={`Walk-in #${x.queueNo} · ${labelOf(x.status)}`}>
                      #{x.queueNo} {x.name}
                    </span>
                  ))}
                </td>
                <td className="plan-free">
                  {free > 0 && !past ? (
                    onPickTime ? (
                      <button className="link small" onClick={() => onPickTime(`${String(h).padStart(2, '0')}:${String(Math.min(55, Math.ceil((60 - free) / 5) * 5)).padStart(2, '0')}`)} title="Book in this hour">
                        {free} min free
                      </button>
                    ) : (
                      <span className="muted">{free} min free</span>
                    )
                  ) : (
                    <span className="muted">{past ? '' : 'full'}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">Blue: booked · green: arrived · grey: walk-in. Click a free hour to book in it.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- doctor sittings (Z1 Timings) on R3 */

type DayDoc = {
  date: string;
  doctorId: string;
  doctorName: string;
  kind: string;
  from: string;
  to: string;
  session: string | null;
  slotMinutes: number;
  maxPatients: number | null;
  booked: number;
  full: boolean;
  slots: { time: string; free: boolean }[];
};
type DaySchedule = { date: string; sittings: DayDoc[]; scheduled: string[]; branchHours: { from: string; to: string; session: string | null }[] };

function useDaySchedule(date: string) {
  return useQuery({ queryKey: ['schedule-day', date], queryFn: () => api<DaySchedule>(`/api/schedule/day?date=${date}`) });
}

/**
 * Doctor for a booking (RUL-132): doctors sitting on the day first, with their times and how full they are; the
 * others under "Not sitting this day". The picked doctor's free slots show as buttons (RUL-135).
 */
function DoctorPick({ day, value, time, onChange, onTime }: { day?: DaySchedule; value: string; time: string; onChange: (doctorId: string, time?: string) => void; onTime: (t: string) => void }) {
  const lists = useCoreLists();
  const rules = useRules();
  const doctors = lists.data?.doctors ?? [];
  const sitting = day?.sittings ?? [];
  const sittingIds = new Set(sitting.map((s) => s.doctorId));
  const byRule = rules.on('RUL-132', true) && sitting.length > 0;
  const mine = sitting.filter((s) => s.doctorId === value);
  const firstFree = (id: string) => sitting.filter((s) => s.doctorId === id).flatMap((s) => s.slots).find((x) => x.free)?.time;
  const label = (s: DayDoc) => `${s.from} to ${s.to}${s.maxPatients ? ` · ${s.booked}/${s.maxPatients}` : ''}${s.full ? ' · full' : ''}`;
  return (
    <>
      <label>
        {t('doctor')}
        <select value={value} onChange={(e) => onChange(e.target.value, firstFree(e.target.value))}>
          <option value="" />
          {byRule ? (
            <>
              <optgroup label="Sitting this day">
                {doctors
                  .filter((d) => sittingIds.has(d.id))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({sitting.filter((s) => s.doctorId === d.id).map(label).join(', ')})
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Not sitting this day">
                {doctors
                  .filter((d) => !sittingIds.has(d.id))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {day?.scheduled.includes(d.id) ? '' : ' (no timings set)'}
                    </option>
                  ))}
              </optgroup>
            </>
          ) : (
            doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))
          )}
        </select>
      </label>
      {mine.map((s) => (
        <div key={s.from}>
          <div className="sit-line">
            Sits {s.from} to {s.to}
            {s.session ? ` (${s.session})` : ''} · {s.slotMinutes} min slots{s.maxPatients ? ` · ${s.booked} of ${s.maxPatients} booked` : ` · ${s.booked} booked`}
          </div>
          {rules.on('RUL-135', true) && (
            <div className="slot-chips">
              {s.slots.map((x) => (
                <button key={x.time} type="button" className={`${x.free ? '' : 'taken'} ${x.time === time ? 'picked' : ''}`} disabled={!x.free} onClick={() => onTime(x.time)} title={x.free ? 'Free: book at this time' : 'Taken'}>
                  {x.time}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {value && day && mine.length === 0 && day.scheduled.includes(value) && <div className="muted small">This doctor does not sit on this day.</div>}
    </>
  );
}

type MonthDay = { date: string; doctorId: string; doctorName: string; kind: string; from: string; to: string };

/** Month calendar of who sits when (RUL-134); visiting doctors in amber. Click a day to book on it. */
function SittingsMonth({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const rules = useRules();
  const on = rules.on('RUL-134', true);
  const first = `${date.slice(0, 8)}01`;
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  const last = `${date.slice(0, 8)}${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const q = useQuery({
    queryKey: ['schedule-month', first],
    enabled: on,
    queryFn: () => api<{ days: MonthDay[]; branchHours: Sitting[] }>(`/api/schedule?from=${first}&to=${last}`),
  });
  if (!on || !q.data || (q.data.days.length === 0 && q.data.branchHours.length === 0)) return null;
  const lead = new Date(y, m - 1, 1).getDay();
  const n = new Date(y, m, 0).getDate();
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: n }, (_, i) => `${date.slice(0, 8)}${String(i + 1).padStart(2, '0')}`)];
  const today = localDate();
  const hours = q.data.branchHours;
  const shift = (k: number) => {
    const d = new Date(y, m - 1 + k, 1);
    onPick(localDate(d));
  };
  return (
    <div className="card">
      <div className="row between">
        <h3>Doctor sittings</h3>
        <span className="row">
          <button className="link" onClick={() => shift(-1)}>
            ←
          </button>
          <strong>{new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</strong>
          <button className="link" onClick={() => shift(1)}>
            →
          </button>
        </span>
      </div>
      <div className="month-grid">
        {WEEKDAY_SHORT.map((w) => (
          <span key={w} className="mh">
            {w}
          </span>
        ))}
        {cells.map((c, i) => {
          if (!c) return <span key={i} className="md other" />;
          const docs = q.data!.days.filter((d) => d.date === c);
          const closed = hours.length > 0 && !hours.some((h) => sitsOn(h, c));
          return (
            <span key={c} className={`md ${closed ? 'closed' : ''} ${c === date ? 'sel' : ''} ${c === today ? 'today' : ''}`} onClick={() => onPick(c)} title={docs.map((d) => `${d.doctorName} ${d.from} to ${d.to}`).join('\n')}>
              <span className="dn">{Number(c.slice(8))}</span>
              {closed && docs.length === 0 && <span className="muted"> closed</span>}
              {docs.map((d) => (
                <span key={d.doctorId + d.from} className={`doc ${d.kind === 'DRK-03' ? 'visiting' : ''}`}>
                  {d.doctorName.replace(/^(Dr|Prof\. Dr|Vd)\s+/, '')} {d.from}
                </span>
              ))}
            </span>
          );
        })}
      </div>
      <p className="muted small">Amber: visiting doctor. Grey: branch closed. Timings are set in Z1 Organisation setup, step 6.</p>
    </div>
  );
}
