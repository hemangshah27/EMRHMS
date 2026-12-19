import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { openFollowUpMessage, say } from '../keys';
import { blobToBase64, buildVisitPdf, saveBlob, type Paper } from './visitPdf';
import { addDays, followUpWords, isClosed, openDay, patternDate, type ClosedDays } from '@avc/shared';

/**
 * Follow-up box (user request, 17 Dec 2026). One key (F9 by default) or the Follow-up button, and Complete when
 * RUL-108 is on: next visit date (quick buttons = the ADV-04 intervals, or type a date years ahead), time, note,
 * book it as an appointment, WhatsApp, and the visit papers as one PDF by email with a tick per paper.
 * Government rule: always give a follow-up date (RUL-109 stops a visit closing without one).
 */

export type FollowUpInfo = {
  visit: { id: string; visitDate: string; status: string; doctorId: string | null };
  patient: { id: string; name: string; email: string | null; mobile: string | null };
  followUp: {
    code: string | null;
    date: string | null;
    time: string | null;
    note: string | null;
    precision: Precision;
    pattern: string | null;
    schedule: string | null;
    plan: PlanStep[];
    words: string | null;
    by: string | null;
    at: string;
    appointment: { id: string; startAt: string; status: string } | null;
  } | null;
  suggested: { code: string } | null;
  hints: { diagnosis: string; followUp: string }[];
  options: { code: string; label: string; date: string | null; precision: Precision }[];
  schedules: { code: string; name: string; steps: string[]; optional: string[] }[];
  closed: ClosedDays;
  sections: { code: string; key: string; title: string; module: string; ticked: boolean }[];
  papers: { bills: string[]; estimate: boolean };
  sends: { channel: string; to: string | null; sections: string | null; how: string; error: string | null; at: string; by: string | null }[];
  rules: { box: boolean; onComplete: boolean; must: boolean; time: boolean; book: boolean; email: boolean; clinicMail: boolean; rough: boolean; closedNext: boolean };
};
type Precision = 'day' | 'week' | 'month';
type PlanStep = { code: string; label: string; date: string; precision: Precision; optional: boolean };

export function useFollowUp(visitId: string | undefined) {
  return useQuery({ queryKey: ['follow-up', visitId], queryFn: () => api<FollowUpInfo>(`/api/visits/${visitId}/follow-up`), enabled: !!visitId });
}

const NO_DATE = new Set(['ADV-04-001', 'ADV-04-010']);
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** One line for the visit header: the follow-up, or a red "not fixed". */
export function FollowUpChip({ info, onOpen }: { info?: FollowUpInfo; onOpen: () => void }) {
  if (!info?.rules.box) return null;
  const f = info.followUp;
  const label = info.options.find((o) => o.code === f?.code)?.label;
  return (
    <button className={`fu-chip ${f ? 'set' : 'unset'}`} onClick={onOpen} title="Follow-up box (F9)">
      {f ? <>Follow-up: {label && f.precision !== 'day' ? `after ${label}, ` : ''}{f.date ? (f.precision === 'day' ? `${day(f.date)}${f.time ? ` ${f.time}` : ''}` : f.words) : label}{f.plan.length ? ` +${f.plan.length}` : ''}</> : 'Follow-up not fixed'}
    </button>
  );
}

export function FollowUpBox({ info, eyeClinic, closing, onClose, onSaved }: { info: FollowUpInfo; eyeClinic: boolean; closing?: boolean; onClose: () => void; onSaved: (closeVisit: boolean) => void }) {
  const qc = useQueryClient();
  const f = info.followUp;
  const opt = (c: string | null) => info.options.find((o) => o.code === c);
  const [code, setCode] = useState<string | null>(f ? f.code : (info.suggested?.code ?? null));
  // exact = a fixed day; otherwise a rough week or month ("after 15 days", "after 1 month"), RUL-116
  const [exact, setExact] = useState(f ? f.precision === 'day' && !f.pattern : !info.rules.rough);
  const [date, setDate] = useState(f?.date ?? opt(info.suggested?.code ?? null)?.date ?? '');
  const [pattern, setPattern] = useState(f?.pattern ?? '');
  const [time, setTime] = useState(f?.time ?? '');
  const [note, setNote] = useState(f?.note ?? '');
  const [book, setBook] = useState(!!f?.appointment && f.appointment.status === 'APS-01');
  const [schedule, setSchedule] = useState(f?.schedule ?? '');
  const sc = info.schedules.find((x) => x.code === schedule);
  const [planTicks, setPlanTicks] = useState<Set<string>>(new Set(f?.plan.map((p) => p.code) ?? sc?.steps ?? []));
  const [email, setEmail] = useState(info.patient.email ?? '');
  const avail = (key: string) => (key === 'bills' ? info.papers.bills.length > 0 : key === 'estimate' ? info.papers.estimate : key === 'glasses' ? eyeClinic : key === 'discharge' || key === 'ipd-bill' ? false : true);
  const sections = info.sections.filter((s) => avail(s.key));
  const [ticks, setTicks] = useState<Set<string>>(new Set(sections.filter((s) => s.ticked).map((s) => s.code)));
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  // Esc closes from anywhere on the screen
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const noDate = !!code && NO_DATE.has(code);
  const o = opt(code);
  // what will be saved: the same working-out as the server, shown before saving
  const preview = (() => {
    if (noDate) return null;
    let d = exact && date ? date : (o?.date ?? (date || null));
    if (!d) return null;
    let precision: Precision = exact || !info.rules.rough ? 'day' : (o?.precision ?? 'day');
    if (pattern) {
      d = patternDate(pattern, d, addDays(info.visit.visitDate, 1));
      precision = 'day';
      if (!d) return null;
    }
    const moved = precision === 'day' && isClosed(d, info.closed) ? openDay(d, info.closed, info.rules.closedNext ? 1 : -1) : null;
    return { date: moved ?? d, precision, moved: moved ? d : null };
  })();
  const load = useQuery({
    queryKey: ['fu-day', preview?.precision === 'day' ? preview.date : null],
    enabled: preview?.precision === 'day',
    queryFn: () => api<{ appointments: number; followUps: number; closed: boolean; closedNote: string | null }>(`/api/follow-ups/day?date=${preview!.date}`),
  });
  const pick = (c: string, d: string | null) => {
    setCode(c);
    setDate(d ?? '');
    if (!d) setBook(false);
  };
  const pickSchedule = (c: string) => {
    setSchedule(c);
    const x = info.schedules.find((y) => y.code === c);
    if (!x) return;
    setPlanTicks(new Set(x.steps));
    const firstStep = opt(x.steps[0] ?? null);
    if (firstStep) pick(firstStep.code, firstStep.date);
  };
  const save = async (andClose: boolean) => {
    setMsg('');
    if (!code && !date) return setMsg('Say the follow-up: after how long (15 days, 1 month ...), a date, or None / SOS.');
    try {
      const day = preview?.precision === 'day';
      await api(`/api/visits/${info.visit.id}/follow-up`, {
        method: 'PUT',
        body: {
          code,
          date: !noDate && (exact || !code) && !pattern ? date || null : null,
          precision: preview?.precision ?? null,
          pattern: pattern || null,
          time: day ? time || null : null,
          note: note || null,
          book: book && day,
          email: email.trim(),
          schedule: schedule || null,
          plan: schedule ? [...planTicks] : undefined,
        },
      });
      await qc.invalidateQueries({ queryKey: ['follow-up', info.visit.id] });
      void qc.invalidateQueries({ queryKey: ['history'] });
      void qc.invalidateQueries({ queryKey: ['follow-ups'] });
      onSaved(andClose);
      return true;
    } catch (e) {
      setMsg(errorText(e));
      return false;
    }
  };

  const papers = (): Paper[] =>
    sections
      .filter((s) => ticks.has(s.code))
      .flatMap((s): Paper[] => {
        const v = info.visit.id;
        if (s.key === 'case-paper') return [{ title: s.title, url: `/print/visit/${v}` }];
        if (s.key === 'rx') return [{ title: s.title, url: eyeClinic ? `/print/eye-rx/${v}?size=A4` : `/print/rx/${v}?size=A4` }];
        if (s.key === 'glasses') return [{ title: s.title, url: `/print/glasses/${v}` }];
        if (s.key === 'estimate') return [{ title: s.title, url: `/print/estimate/${v}` }];
        if (s.key === 'bills') return info.papers.bills.map((b, i) => ({ title: `${s.title} ${i + 1}`, url: `/print/bill/${b}?size=A4` }));
        return [];
      });
  const fileName = () => `${info.patient.name.replace(/[^\w .-]/g, '').trim() || 'Patient'} ${info.visit.visitDate}.pdf`;
  const makePdf = async () => {
    const list = papers();
    if (!list.length) throw new Error('Tick at least one paper to send');
    return buildVisitPdf(list, setBusy);
  };

  const whatsapp = async () => {
    if (!(await save(false))) return;
    const m = await openFollowUpMessage(info.patient.id, info.visit.id).catch(() => null);
    if (m?.waNumber) await api(`/api/visits/${info.visit.id}/sends`, { body: { channel: 'whatsapp', to: m.waNumber, sections: [] } }).catch(() => {});
    void qc.invalidateQueries({ queryKey: ['follow-up', info.visit.id] });
  };
  const sendEmail = async () => {
    setMsg('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg("Type the patient's email address.");
    if (!(await save(false))) return;
    try {
      const pdf = await makePdf();
      const codes = [...ticks].filter((c) => sections.some((s) => s.code === c));
      if (info.rules.clinicMail) {
        setBusy('Sending…');
        await api(`/api/visits/${info.visit.id}/email`, { body: { to: email.trim(), sections: codes, fileName: fileName(), pdf: await blobToBase64(pdf) } });
        say(`Emailed to ${email.trim()}.`);
      } else {
        // mail app: save the PDF, open a new email; staff attach the saved file and press Send
        saveBlob(pdf, fileName());
        const t = await api<{ subject: string; text: string }>(`/api/visits/${info.visit.id}/email-text`);
        window.location.href = `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(`${t.text}\n\n(Attach: ${fileName()})`)}`;
        await api(`/api/visits/${info.visit.id}/sends`, { body: { channel: 'email', to: email.trim(), sections: codes } });
        say(`PDF saved as "${fileName()}". Attach it in the new email and press Send.`);
      }
      void qc.invalidateQueries({ queryKey: ['follow-up', info.visit.id] });
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy('');
    }
  };
  const savePdf = async () => {
    setMsg('');
    if (!(await save(false))) return;
    try {
      saveBlob(await makePdf(), fileName());
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy('');
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.ctrlKey) (e.preventDefault(), void save(true));
  };
  return (
    <div className="cmd-back" onMouseDown={onClose}>
      <div className="cmd fu-box" role="dialog" aria-label="Follow-up" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="row between">
          <h3>
            Follow-up · {info.patient.name} <span className="muted small">visit {info.visit.visitDate}</span>
          </h3>
          <button className="small" onClick={onClose} title="Esc">
            ✕
          </button>
        </div>
        {info.hints.length > 0 && (
          <p className="fu-hint small">
            Usual follow-up: {info.hints.map((h) => `${h.diagnosis}: ${h.followUp}`).join(' · ')}
          </p>
        )}
        {info.schedules.length > 0 && (
          <div className="row wrap fu-sched">
            <label>
              Schedule
              <select value={schedule} onChange={(e) => (e.target.value ? pickSchedule(e.target.value) : setSchedule(''))}>
                <option value="">— one follow-up —</option>
                {info.schedules.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            {sc &&
              [...sc.steps, ...sc.optional].map((c) => {
                const so = opt(c);
                if (!so) return null;
                const isFirst = c === code;
                return (
                  <label key={c} className={`tick chip ${sc.optional.includes(c) ? 'opt' : ''}`} title={so.date ? followUpWords(so.date, info.rules.rough ? so.precision : 'day') : ''}>
                    <input type="checkbox" checked={isFirst || planTicks.has(c)} disabled={isFirst} onChange={(e) => setPlanTicks((t) => (e.target.checked ? new Set(t).add(c) : new Set([...t].filter((x) => x !== c))))} />
                    {so.label}
                    {sc.optional.includes(c) ? ' (if required)' : ''}
                  </label>
                );
              })}
          </div>
        )}
        <div className="fu-quick">
          <span className="muted small">After:</span>
          {info.options.map((x, i) => (
            <button key={x.code} ref={i === 0 ? first : undefined} className={`chip ${code === x.code ? 'on' : ''}`} onClick={() => pick(x.code, x.date)} title={x.date ? followUpWords(x.date, info.rules.rough && !exact ? x.precision : 'day') : 'No date'}>
              {x.label}
            </button>
          ))}
        </div>
        {!noDate && (
          <div className="row wrap fu-when">
            {info.rules.rough && (
              <span className="seg">
                <button className={!exact ? 'on' : ''} onClick={() => setExact(false)} disabled={!code} title="The week or month is enough; the patient fixes a day later">
                  Rough (week / month)
                </button>
                <button className={exact ? 'on' : ''} onClick={() => (setExact(true), !date && o?.date && setDate(o.date))}>
                  Exact date
                </button>
              </span>
            )}
            {(exact || !code) && !pattern && (
              <label>
                Date
                <input type="date" value={date} min={info.visit.visitDate} onChange={(e) => (setDate(e.target.value), setExact(true), o?.date !== e.target.value && setCode(code && !o ? code : code))} />
              </label>
            )}
            <label title="e.g. the 2nd Saturday of that month (fixed clinic days, visiting doctor)">
              Or on the
              <select value={pattern ? pattern.split(':')[0] : ''} onChange={(e) => setPattern(e.target.value ? `${e.target.value}:${pattern ? pattern.split(':')[1] : '6'}` : '')}>
                <option value="">—</option>
                <option value="1">1st</option>
                <option value="2">2nd</option>
                <option value="3">3rd</option>
                <option value="4">4th</option>
                <option value="-1">Last</option>
              </select>
              <select value={pattern ? pattern.split(':')[1] : ''} disabled={!pattern} onChange={(e) => setPattern(`${pattern.split(':')[0]}:${e.target.value}`)}>
                {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((w, i) => (
                  <option key={w} value={String(i)}>
                    {w}
                  </option>
                ))}
              </select>
            </label>
            {info.rules.time && preview?.precision === 'day' && (
              <label>
                Time
                <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} />
              </label>
            )}
            {info.rules.book && preview?.precision === 'day' && (
              <label className="tick">
                <input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} /> Book appointment{!time && book ? ' (10:00)' : ''}
              </label>
            )}
          </div>
        )}
        <p className="fu-preview">
          {noDate ? (
            <>{o?.label}: no date</>
          ) : preview ? (
            <>
              <b>{o && preview.precision !== 'day' ? `After ${o.label}: ` : ''}{followUpWords(preview.date, preview.precision).replace(/^./, (c) => c.toUpperCase())}</b>
              {preview.precision === 'day' && ` (${day(preview.date).split(',')[0]})`}
              {preview.moved && <span className="muted"> · moved from {day(preview.moved)} (closed)</span>}
              {load.data && <span className="muted"> · {load.data.appointments} booked, {load.data.followUps} follow-ups that day</span>}
              {preview.precision !== 'day' && <span className="muted"> · shows on that {preview.precision} of the follow-up calendar</span>}
            </>
          ) : (
            <span className="muted">Pick after how long, or a date.</span>
          )}
        </p>
        <label className="block">
          Note for the patient{code === 'ADV-04-001' && info.rules.must ? ' (why no follow-up is needed)' : ''}
          <textarea rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. come fasting; bring old glasses; review with reports" />
        </label>
        {f && (
          <p className="muted small">
            Saved by {f.by ?? '—'} {new Date(f.at).toLocaleString('en-IN')}
            {f.appointment && ` · appointment ${new Date(f.appointment.startAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`}
          </p>
        )}
        <div className="row wrap">
          <button className="primary" onClick={() => void save(true)} title="Ctrl + Enter">
            {closing ? 'Save and complete the visit' : 'Save'}
          </button>
          <button onClick={() => void whatsapp()}>Save + WhatsApp</button>
        </div>

        {info.rules.email && (
          <fieldset className="fu-send">
            <legend>Visit papers by email (one PDF)</legend>
            <div className="fu-ticks">
              {sections.map((s) => (
                <label key={s.code} className="tick">
                  <input type="checkbox" checked={ticks.has(s.code)} onChange={(e) => setTicks((t) => (e.target.checked ? new Set(t).add(s.code) : new Set([...t].filter((x) => x !== s.code))))} />{' '}
                  {s.title}
                </label>
              ))}
            </div>
            <div className="row wrap">
              <input type="email" placeholder="patient@email.com" value={email} onChange={(e) => setEmail(e.target.value)} className="fu-email" />
              <button onClick={() => void sendEmail()} disabled={!!busy}>
                {info.rules.clinicMail ? 'Email PDF' : 'Save PDF + open mail app'}
              </button>
              <button onClick={() => void savePdf()} disabled={!!busy} title="Save the PDF on this PC (to attach in WhatsApp or anywhere)">
                Save PDF only
              </button>
            </div>
          </fieldset>
        )}
        {busy && <p className="muted">{busy}</p>}
        {msg && <p className="error">{msg}</p>}
        {info.sends.length > 0 && (
          <div className="fu-sent small muted">
            Sent:{' '}
            {info.sends.slice(0, 5).map((s, i) => (
              <span key={i} className={s.how === 'failed' ? 'error' : ''}>
                {i > 0 && ' · '}
                {s.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} {s.to ?? ''} {new Date(s.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                {s.how === 'manual' ? ' (from this PC)' : s.how === 'failed' ? ` (not sent: ${s.error})` : ''}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
