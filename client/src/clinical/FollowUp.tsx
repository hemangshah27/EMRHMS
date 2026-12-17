import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { openFollowUpMessage, say } from '../keys';
import { blobToBase64, buildVisitPdf, saveBlob, type Paper } from './visitPdf';

/**
 * Follow-up box (user request, 17 Dec 2026). One key (F9 by default) or the Follow-up button, and Complete when
 * RUL-108 is on: next visit date (quick buttons = the ADV-04 intervals, or type a date years ahead), time, note,
 * book it as an appointment, WhatsApp, and the visit papers as one PDF by email with a tick per paper.
 * Government rule: always give a follow-up date (RUL-109 stops a visit closing without one).
 */

export type FollowUpInfo = {
  visit: { id: string; visitDate: string; status: string; doctorId: string | null };
  patient: { id: string; name: string; email: string | null; mobile: string | null };
  followUp: { code: string | null; date: string | null; time: string | null; note: string | null; by: string | null; at: string; appointment: { id: string; startAt: string; status: string } | null } | null;
  suggested: { code: string; date: string | null } | null;
  options: { code: string; label: string; date: string | null }[];
  sections: { code: string; key: string; title: string; module: string; ticked: boolean }[];
  papers: { bills: string[]; estimate: boolean };
  sends: { channel: string; to: string | null; sections: string | null; how: string; error: string | null; at: string; by: string | null }[];
  rules: { box: boolean; onComplete: boolean; must: boolean; time: boolean; book: boolean; email: boolean; clinicMail: boolean };
};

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
      {f ? <>Follow-up: {f.date ? `${day(f.date)}${f.time ? ` ${f.time}` : ''}` : label}</> : 'Follow-up not fixed'}
    </button>
  );
}

export function FollowUpBox({ info, eyeClinic, closing, onClose, onSaved }: { info: FollowUpInfo; eyeClinic: boolean; closing?: boolean; onClose: () => void; onSaved: (closeVisit: boolean) => void }) {
  const qc = useQueryClient();
  const f = info.followUp;
  const start = f ?? (info.suggested ? { code: info.suggested.code, date: info.suggested.date, time: null, note: null } : null);
  const [code, setCode] = useState<string | null>(start?.code ?? null);
  const [date, setDate] = useState(start?.date ?? '');
  const [time, setTime] = useState(start?.time ?? '');
  const [note, setNote] = useState(start?.note ?? '');
  const [book, setBook] = useState(!!f?.appointment && f.appointment.status === 'APS-01');
  const [email, setEmail] = useState(info.patient.email ?? '');
  const avail = (key: string) => (key === 'bills' ? info.papers.bills.length > 0 : key === 'estimate' ? info.papers.estimate : key === 'glasses' ? eyeClinic : key === 'discharge' || key === 'ipd-bill' ? false : true);
  const sections = info.sections.filter((s) => avail(s.key));
  const [ticks, setTicks] = useState<Set<string>>(new Set(sections.filter((s) => s.ticked).map((s) => s.code)));
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);

  const pick = (c: string, d: string | null) => {
    setCode(c);
    setDate(d ?? '');
    if (!d) setBook(false);
  };
  const noDate = !!code && NO_DATE.has(code);
  const save = async (andClose: boolean) => {
    setMsg('');
    if (!code && !date) return setMsg('Pick a follow-up: a quick button, a date, or None / SOS.');
    try {
      await api(`/api/visits/${info.visit.id}/follow-up`, {
        method: 'PUT',
        body: { code: date && code && info.options.find((o) => o.code === code)?.date !== date ? null : code, date: noDate ? null : date || null, time: time || null, note: note || null, book: book && !noDate && !!date, email: email.trim() },
      });
      await qc.invalidateQueries({ queryKey: ['follow-up', info.visit.id] });
      void qc.invalidateQueries({ queryKey: ['history'] });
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
    if (e.key === 'Escape') (e.stopPropagation(), onClose());
    if (e.key === 'Enter' && e.ctrlKey) (e.preventDefault(), void save(!!closing));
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
        <div className="fu-quick">
          {info.options.map((o, i) => (
            <button key={o.code} ref={i === 0 ? first : undefined} className={`chip ${code === o.code && (o.date ?? '') === date ? 'on' : ''}`} onClick={() => pick(o.code, o.date)} title={o.date ? day(o.date) : 'No date'}>
              {o.label}
            </button>
          ))}
        </div>
        <div className="row wrap fu-when">
          <label>
            Date
            <input type="date" value={noDate ? '' : date} min={info.visit.visitDate} disabled={noDate} onChange={(e) => (setDate(e.target.value), setCode(null))} />
          </label>
          {info.rules.time && (
            <label>
              Time
              <input type="time" value={time} disabled={noDate || !date} step={300} onChange={(e) => setTime(e.target.value)} />
            </label>
          )}
          {date && !noDate && <span className="muted">{day(date)}</span>}
          {info.rules.book && (
            <label className="tick">
              <input type="checkbox" checked={book} disabled={noDate || !date} onChange={(e) => setBook(e.target.checked)} /> Book appointment{!time && book ? ' (10:00)' : ''}
            </label>
          )}
        </div>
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
          <button className="primary" onClick={() => void save(!!closing)} title="Ctrl + Enter">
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
