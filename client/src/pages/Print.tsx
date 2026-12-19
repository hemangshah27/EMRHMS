import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { EYE_SECTIONS, isRepeat, paiseToRupees, printHeading, printWord, translateDose, type FieldUse, type LetterheadSettings, type PrintLang, type PrintWordOverrides, type SectionLayout } from '@avc/shared';
import { api, fmtDate } from '../api';
import { seedLabels, useCasePaperLists, useCoreLists, useLabels, useRules } from '../lists';
import type { BillDetail } from './Billing';
import { ageSex, type Patient } from './Patients';
import type { Obs, VisitDetail } from './Visit';
import { EyeExamPrint } from './PrintEye';
import { LangSwitch, logPrint, usePrintWords } from '../clinical/Prints';
import { medicinePrintRows, useMedicineCards, useMedicineSetup } from '../clinical/Medicines';
import { useQueryClient } from '@tanstack/react-query';
import { useTrail } from '../PrintTrail';

/**
 * Print pages: A4 case paper, A4/A5 prescription, A4/A5 bill with receipts. They open in a new
 * tab without the menu bar and call the browser's print dialog once everything has loaded.
 */

export function useLetterhead() {
  return useQuery({ queryKey: ['letterhead'], queryFn: () => api<{ letterhead: LetterheadSettings }>('/api/settings/letterhead') });
}

export function PageSize({ size }: { size: 'A4' | 'A5' }) {
  return <style>{`@page { size: ${size}; margin: ${size === 'A5' ? '8mm' : '12mm'}; } body { background: #fff; }`}</style>;
}

export function AutoPrint({ ready, log, auto = true, tools }: { ready: boolean; log?: { visitId: string; what: string; lang: string }; auto?: boolean; tools?: ReactNode }) {
  // ?embed=1 shows the page inside the side-by-side history view without printing
  const embed = new URLSearchParams(window.location.search).has('embed');
  // ?pdf=<key>: the follow-up box makes the visit PDF; the page draws itself as a picture and hands it back
  const pdf = new URLSearchParams(window.location.search).get('pdf');
  useEffect(() => {
    if (!ready || !pdf) return;
    const t = setTimeout(async () => {
      const el = (document.querySelector('.paper') as HTMLElement | null) ?? document.body;
      try {
        const { toJpeg } = await import('html-to-image');
        const url = await toJpeg(el, { quality: 0.85, pixelRatio: 2, backgroundColor: '#ffffff', width: el.scrollWidth, height: el.scrollHeight, filter: (n) => !(n instanceof HTMLElement && n.classList.contains('print-tools')) });
        window.parent.postMessage({ type: 'avc-pdf-page', key: pdf, url, w: el.scrollWidth, h: el.scrollHeight }, window.location.origin);
      } catch (e) {
        window.parent.postMessage({ type: 'avc-pdf-page', key: pdf, error: e instanceof Error ? e.message : 'Could not draw the page' }, window.location.origin);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [ready, pdf]);
  useEffect(() => {
    if (!ready || embed || pdf || !auto) return;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [ready, embed, pdf, auto]);
  // each print is recorded, so the visit screen can mark it as printed
  useEffect(() => {
    if (!log || embed || pdf) return;
    const after = () => logPrint(log.visitId, log.what, log.lang);
    window.addEventListener('afterprint', after);
    return () => window.removeEventListener('afterprint', after);
  }, [log?.visitId, log?.what, log?.lang, embed, pdf]);
  if (embed) return <style>{'body { zoom: 0.75; } .print-tools { display: none; }'}</style>;
  if (pdf) return <style>{'.print-tools { display: none; } .paper { margin: 0 !important; }'}</style>;
  return (
    <div className="print-tools">
      {tools}
      <button className="primary" onClick={() => window.print()}>
        Print
      </button>
      <button onClick={() => window.close()}>Close</button>
    </div>
  );
}

/** Print language: ?lang=, else the patient's own print language. Changeable on the page. */
export function usePrintLang(patientLang: string | undefined): [PrintLang, (l: PrintLang) => void] {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('lang');
  const lang = (q === 'hi' || q === 'gu' || q === 'en' ? q : patientLang === 'hi' || patientLang === 'gu' ? patientLang : 'en') as PrintLang;
  return [lang, (l) => (sp.set('lang', l), setSp(sp, { replace: true }))];
}

/** Option words in the print language (clinic corrections first). */
export function langLabel(label: (c: string | null) => string, lang: PrintLang, words?: PrintWordOverrides) {
  return (c: string | null) => (c ? printWord(c, label(c), lang, words, c.split('-').slice(0, 2).join('-')) : '');
}

/** "Dr" before a name unless it already has a title (Dr, Prof. Dr, Vd ...). */
const withTitle = (name: string) => (/^(dr|prof|vd|vaidya|mr|ms|mrs|optom)\b/i.test(name) ? name : `Dr ${name}`);

/** The treating doctor's own name, qualification and reg. no. (Z1 Doctors, RUL-139) over the letterhead doctor. */
function useDoctorLetterhead(lh?: LetterheadSettings): LetterheadSettings | undefined {
  const trail = useTrail().data;
  const d = trail?.doctorOnPrints ? trail.doctor : null;
  if (!lh || !d?.profile) return lh;
  return { ...lh, doctorName: d.name, doctorQualification: d.qualification ?? lh.doctorQualification, doctorRegNo: d.registrationNo ?? lh.doctorRegNo };
}

export function Letterhead({ lh: base, showDoctor }: { lh?: LetterheadSettings; showDoctor?: boolean }) {
  const lh = useDoctorLetterhead(base);
  if (!lh) return null;
  return (
    <header className="lh">
      <div>
        <div className="lh-name">{lh.clinicName}</div>
        {lh.tagline && <div className="lh-tag">{lh.tagline}</div>}
        {lh.address && <div>{lh.address}</div>}
        <div>
          {[lh.phone && `Ph ${lh.phone}`, lh.email, lh.registrationNo && `Reg. ${lh.registrationNo}`, lh.gstin && `GSTIN ${lh.gstin}`].filter(Boolean).join(' · ')}
        </div>
      </div>
      {showDoctor && lh.doctorName && (
        <div className="lh-doc">
          <div className="lh-name small">{withTitle(lh.doctorName)}</div>
          {lh.doctorQualification && <div>{lh.doctorQualification}</div>}
          {lh.doctorRegNo && <div>Reg. No. {lh.doctorRegNo}</div>}
        </div>
      )}
    </header>
  );
}

export function PatientLine({ p, extra }: { p: Patient; extra?: string }) {
  return (
    <div className="pt-line">
      <span>
        <b>{p.name}</b> {p.nameLocal && <>({p.nameLocal})</>} · {ageSex(p)}
      </span>
      <span>ID {p.patientNo}</span>
      {p.mobile && <span>Mob {p.mobile}</span>}
      {extra && <span>{extra}</span>}
    </div>
  );
}

/** The follow-up from the follow-up box (RUL-107), on the case paper and prescriptions. */
export function FollowUpPrint({ visitId }: { visitId: string }) {
  const q = useQuery({
    queryKey: ['follow-up', visitId],
    queryFn: () => api<{ followUp: { code: string | null; date: string | null; time: string | null; note: string | null; precision: 'day' | 'week' | 'month'; words: string | null; plan: { label: string; date: string; precision: 'day' | 'week' | 'month'; optional: boolean }[] } | null; options: { code: string; label: string }[] }>(`/api/visits/${visitId}/follow-up`),
  });
  const f = q.data?.followUp;
  if (!f) return null;
  const label = q.data!.options.find((o) => o.code === f.code)?.label;
  const when = f.date ? `${label && f.precision !== 'day' ? `after ${label}, ` : ''}${f.words}${f.time ? ` at ${f.time}` : ''}` : label;
  return (
    <section className="psec pfollow">
      <b>Next visit:</b> {when}
      {f.plan.length > 0 && <> · then {f.plan.map((x) => `${x.label}${x.optional ? ' (if required)' : ''}`).join(', ')}</>}
      {f.note && <div>{f.note}</div>}
    </section>
  );
}

export function Footer({ lh: base, sign, signWord = 'Signature' }: { lh?: LetterheadSettings; sign?: boolean; signWord?: string }) {
  const lh = useDoctorLetterhead(base);
  return (
    <footer className="pfoot">
      {sign && (
        <div className="sign">
          <div>{signWord}</div>
          {lh?.doctorName && <div>{withTitle(lh.doctorName)}</div>}
        </div>
      )}
      {lh?.footer && <div className="muted small">{lh.footer}</div>}
    </footer>
  );
}

/** Words for one field's saved values in one entry. */
function valueText(use: FieldUse, rows: Obs[], label: (c: string | null) => string): string {
  // grades (M3) are saved under the scale's own field (GR-01, GR-39 ...)
  const mine = rows.filter((o) => (use.kind === 'grade' ? /^GR-\d{2}$/.test(o.fieldCode) : o.fieldCode === use.field));
  if (!mine.length) return '';
  if (use.kind === 'grade') return mine.map((o) => label(o.valueCode)).join(', ');
  const eye = mine[0]?.eye ? ` (${mine[0].eye})` : '';
  switch (use.kind) {
    case 'number-per-option': {
      // vitals: a reading starts with its time and where it was taken (VIS-09-025 / -026); picks print their words
      const when = mine.filter((o) => o.valueCode === 'VIS-09-025' || o.valueCode === 'VIS-09-026').map((o) => o.valueText ?? '').filter(Boolean).join(', ');
      const rest = mine.filter((o) => o.valueCode !== 'VIS-09-025' && o.valueCode !== 'VIS-09-026');
      const body = rest.map((o) => `${label(o.valueCode).replace(/\s*\([^)]*\)\s*$/, '')} ${o.valueNum ?? o.valueText ?? ''}${o.valueNum != null && o.unit ? ` ${o.unit}` : ''}`).join(', ');
      return when ? `${when}: ${body}` : body;
    }
    case 'text-per-option':
      return mine.map((o) => `${label(o.valueCode)}: ${o.valueText ?? ''}`).join('; ');
    case 'number-unit':
      return `${mine[0]?.valueNum ?? ''} ${label(mine[0]?.valueCode ?? null)}`.trim();
    default:
      return mine.map((o) => (o.valueCode ? label(o.valueCode) : o.valueText ?? '')).join(', ') + eye;
  }
}

export function SectionPrint({ layout, obs, fieldNames, label, lang = 'en', words }: { layout: SectionLayout; obs: Obs[]; fieldNames: Record<string, string>; label: (c: string | null) => string; lang?: PrintLang; words?: PrintWordOverrides }) {
  const h = (t: string) => printHeading(t, lang, words);
  const L = langLabel(label, lang, words);
  const byEntry = new Map<string, Obs[]>();
  for (const o of obs) byEntry.set(o.entryId, [...(byEntry.get(o.entryId) ?? []), o]);
  const entries = [...byEntry.values()].sort((a, b) => a[0]!.position - b[0]!.position);
  return (
    <section className="psec">
      <h4>{h(layout.title)}</h4>
      {layout.items.map((item, n) => {
        if (isRepeat(item) && item.display === 'medicines') return <MedicinesPrint key={n} obs={obs} lang={lang} words={words} label={L} h={h} />;
        if (isRepeat(item)) {
          const fields = new Set(item.parts.map((p) => p.field));
          const rows = entries.filter((e) => e.some((o) => fields.has(o.fieldCode)));
          if (!rows.length) return null;
          return (
            <table key={n} className="ptable">
              <thead>
                <tr>
                  <th>#</th>
                  {item.parts.map((p) => (
                    <th key={p.field}>{h(p.label ?? fieldNames[p.field] ?? p.field)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    {item.parts.map((p) => (
                      <td key={p.field}>{valueText(p, r, L)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        const text = valueText(item, obs.filter((o) => !layout.items.some((x) => isRepeat(x) && x.parts.some((p) => p.field === o.fieldCode))), L);
        if (!text) return null;
        return (
          <div key={n} className="pline">
            <span className="pl">{h(item.label ?? fieldNames[item.field] ?? item.field)}:</span> {text}
          </div>
        );
      })}
    </section>
  );
}

/** Medicines on a print: name with its contents (RUL-104), how to use it in the patient's language, notes. */
function MedicinesPrint({ obs, lang, words, label, h }: { obs: Obs[]; lang: PrintLang; words?: PrintWordOverrides; label: (c: string | null) => string; h: (t: string) => string }) {
  const cards = useMedicineCards(obs.filter((o) => o.fieldCode === 'RX-01').map((o) => o.valueCode));
  const setup = useMedicineSetup();
  const showContents = useRules().on('RUL-104', true);
  const byCode = Object.fromEntries((cards.data?.medicines ?? []).map((c) => [c.code, c]));
  const rows = medicinePrintRows(obs, byCode, new Map((setup.data?.contents ?? []).map((c) => [c.code, c])));
  if (!rows.length) return null;
  return (
    <table className="ptable">
      <thead>
        <tr>
          <th>#</th>
          <th>{h('Medicine')}</th>
          <th>{h('How to use')}</th>
          <th>{h('Note')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{i + 1}</td>
            <td>
              <b>{r.name}</b>
              {showContents && r.contents && <div className="small">{r.contents}</div>}
            </td>
            <td>{lang === 'en' ? r.sentence : (translateDose(r.sentence, lang) ?? r.sentence)}</td>
            <td>{r.notes.map((c) => label(c)).join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function useVisitPrint(id: string | undefined) {
  const lists = useCasePaperLists();
  const core = useCoreLists();
  const lh = useLetterhead();
  const d = useQuery({ queryKey: ['visit', id], queryFn: () => api<VisitDetail>(`/api/visits/${id}`) });
  if (lists.data) seedLabels(lists.data.options);
  if (core.data) seedLabels(core.data.visitReasons);
  const label = useLabels(d.data?.observations.map((o) => o.valueCode) ?? []);
  const fieldNames = Object.fromEntries((lists.data?.fields ?? []).map((f) => [f.fieldCode, f.field]));
  const words = usePrintWords();
  const [lang, setLang] = usePrintLang(d.data?.patient.printLanguage);
  return { lists, lh, d, label, fieldNames, words: words.data?.words, lang, setLang, ready: Boolean(lists.data && lh.data && d.data && words.data) };
}

/**
 * Full case paper. Tick boxes on top (not printed) choose the sections; which ones start ticked is
 * a clinic setting per section ("Keep these ticks as default"). Language for the patient's words.
 */
export function PrintVisitPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { lists, lh, d, label, fieldNames, words, lang, setLang, ready } = useVisitPrint(id);
  const defaults = useQuery({ queryKey: ['case-print'], queryFn: () => api<{ sections: Record<string, boolean>; defaults?: Record<string, boolean> }>('/api/settings/case-print') });
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');
  if (!ready || !defaults.data) return <div className="muted">…</div>;
  const { visit, patient, observations, sections } = d.data!;
  const present = [
    ...lists.data!.layout.map((s) => ({ key: s.key, title: s.title })),
    ...EYE_SECTIONS.map((s) => ({ key: s.key, title: s.title })),
  ].filter((s) => observations.some((o) => o.section === s.key));
  const on = (k: string) => pick[k] ?? defaults.data!.sections[k] ?? defaults.data!.defaults?.[k] ?? true;
  const keepDefault = async () => {
    const next = { ...defaults.data!.sections, ...Object.fromEntries(present.map((s) => [s.key, on(s.key)])) };
    try {
      await api('/api/settings/case-print', { method: 'PUT', body: { sections: next } });
      qc.setQueryData(['case-print'], { ...defaults.data, sections: next });
      setMsg('Saved as the default ticks');
    } catch {
      setMsg('Only the doctor or admin can change the default');
    }
  };
  const eyeOn = new Set(EYE_SECTIONS.map((s) => s.key).filter(on));
  const h = (t: string) => printHeading(t, lang, words);
  return (
    <div className="paper A4">
      <PageSize size="A4" />
      <AutoPrint
        ready={ready}
        auto={false}
        log={{ visitId: visit.id, what: 'case', lang }}
        tools={
          <div className="print-pick">
            <b className="small">Print these:</b>
            {present.map((s) => (
              <label key={s.key}>
                <input type="checkbox" checked={on(s.key)} onChange={(e) => setPick({ ...pick, [s.key]: e.target.checked })} /> {s.title}
              </label>
            ))}
            <button className="small" onClick={keepDefault} title="Make these ticks the starting choice for every case print">
              Keep these ticks as default
            </button>
            <LangSwitch value={lang} onChange={setLang} />
            {msg && <span className="muted small">{msg}</span>}
          </div>
        }
      />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <h3 className="ptitle">{h('Case paper')}</h3>
      <PatientLine p={patient} extra={`Visit ${visit.visitDate} · #${visit.queueNo}${d.data!.doctorName ? ` · ${/^dr\b/i.test(d.data!.doctorName) ? '' : 'Dr '}${d.data!.doctorName}` : ''}`} />
      <PrintAlerts p={patient} allergyWord={h('Allergies')} />
      {lists.data!.layout.map((s) => {
        const obs = observations.filter((o) => o.section === s.key);
        const eyeBlock = s.key === 'HX' ? <EyeExamPrint key="eye" observations={observations} sections={sections} only={eyeOn} /> : null;
        if (!obs.length || !on(s.key)) return eyeBlock;
        const meta = sections.find((x) => x.section === s.key);
        return (
          <div key={s.key}>
            <SectionPrint layout={s} obs={obs} fieldNames={fieldNames} label={label} lang={lang} words={words} />
            {meta && <div className="pby">By {meta.performedByName}, {fmtDate(meta.performedAt)}</div>}
            {eyeBlock}
          </div>
        );
      })}
      <FollowUpPrint visitId={visit.id} />
      <Footer lh={lh.data?.letterhead} sign signWord={printHeading('Signature', lang, words)} />
    </div>
  );
}

/** One section of the visit, printed on its own (the Print button on each section). */
export function PrintSectionPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const key = sp.get('key') ?? '';
  const { lists, lh, d, label, fieldNames, words, lang, setLang, ready } = useVisitPrint(id);
  if (!ready) return <div className="muted">…</div>;
  const { visit, patient, observations, sections } = d.data!;
  const layout = lists.data!.layout.find((s) => s.key === key);
  const obs = observations.filter((o) => o.section === key);
  const meta = sections.find((x) => x.section === key);
  const size = sp.get('size') === 'A4' ? 'A4' : 'A5';
  return (
    <div className={`paper ${size}`}>
      <PageSize size={size} />
      <AutoPrint ready={ready} log={{ visitId: visit.id, what: key, lang }} tools={<LangSwitch value={lang} onChange={setLang} />} />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <PatientLine p={patient} extra={`${printHeading('Date', lang, words)} ${visit.visitDate}`} />
      {!obs.length && <p className="muted">Nothing saved in this section yet.</p>}
      {layout ? (
        obs.length > 0 && <SectionPrint layout={layout} obs={obs} fieldNames={fieldNames} label={label} lang={lang} words={words} />
      ) : (
        <EyeExamPrint observations={observations} sections={sections} only={new Set([key])} />
      )}
      {layout && meta && <div className="pby">By {meta.performedByName}, {fmtDate(meta.performedAt)}</div>}
      <Footer lh={lh.data?.letterhead} sign signWord={printHeading('Signature', lang, words)} />
    </div>
  );
}

/** Prescription: diagnosis, medicines, advice. A5 by default, A4 with ?size=A4. */
export function PrintRxPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const size = sp.get('size') === 'A4' ? 'A4' : 'A5';
  const { lists, lh, d, label, fieldNames, words, lang, setLang, ready } = useVisitPrint(id);
  if (!ready) return <div className="muted">…</div>;
  const { visit, patient, observations } = d.data!;
  const keys = ['DX', 'RX', 'ADV'];
  return (
    <div className={`paper ${size}`}>
      <PageSize size={size} />
      <AutoPrint ready={ready} log={{ visitId: visit.id, what: 'rx', lang }} tools={<LangSwitch value={lang} onChange={setLang} />} />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <PatientLine p={patient} extra={`${printHeading('Date', lang, words)} ${visit.visitDate}`} />
      <PrintAlerts p={patient} allergyWord={printHeading('Allergies', lang, words)} />
      <div className="rx">℞</div>
      {lists.data!.layout
        .filter((s) => keys.includes(s.key))
        .map((s) => {
          const obs = observations.filter((o) => o.section === s.key);
          return obs.length ? <SectionPrint key={s.key} layout={s} obs={obs} fieldNames={fieldNames} label={label} lang={lang} words={words} /> : null;
        })}
      <FollowUpPrint visitId={visit.id} />
      <Footer lh={lh.data?.letterhead} sign signWord={printHeading('Signature', lang, words)} />
    </div>
  );
}

export function PrintBillPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const size = sp.get('size') === 'A5' ? 'A5' : 'A4';
  const lh = useLetterhead();
  const core = useCoreLists();
  const d = useQuery({ queryKey: ['bill', id], queryFn: () => api<BillDetail>(`/api/bills/${id}`) });
  const label = useLabels([...(d.data?.payments.map((p) => p.method) ?? []), d.data?.bill.status]);
  if (core.data) seedLabels([...core.data.paymentMethods, ...core.data.billStatuses]);
  const fu = useQuery({ queryKey: ['bill-fu', id], queryFn: () => api<{ ok: boolean; visitId: string | null; reason?: string | null }>(`/api/bills/${id}/follow-up-check`) });
  const ready = Boolean(lh.data && d.data && fu.data);
  if (!ready) return <div className="muted">…</div>;
  if (!fu.data!.ok)
    return (
      <div className="card fu-block">
        <h3>The bill waits for the follow-up</h3>
        <p>{fu.data!.reason}</p>
        <p className="muted">A bill (paid in part or in full) prints once its visit has a follow-up: a date, or None / SOS. Settings &gt; Rules RUL-114.</p>
        <div className="row">
          <a className="button primary" href={`/visits/${fu.data!.visitId}?fu=1`}>
            Fix the follow-up (F9)
          </a>
          <button onClick={() => void fu.refetch()}>Check again</button>
          <button onClick={() => window.close()}>Close</button>
        </div>
      </div>
    );
  const { bill, items, payments, patient } = d.data!;
  const rs = (p: number) => `₹ ${paiseToRupees(p)}`;
  return (
    <div className={`paper ${size}`}>
      <PageSize size={size} />
      <AutoPrint ready={ready} />
      <Letterhead lh={lh.data?.letterhead} />
      <h3 className="ptitle">{bill.kind === 'MED' ? 'Medicine bill' : 'Bill'}{bill.cancelReason ? ' (CANCELLED)' : ''}</h3>
      <PatientLine p={patient} extra={`Bill ${bill.billNo} · ${bill.billDate}`} />
      <table className="ptable">
        <thead>
          <tr>
            <th>#</th>
            <th>Service</th>
            <th className="right">Qty</th>
            <th className="right">Rate</th>
            <th className="right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={it.id}>
              <td>{i + 1}</td>
              <td>{it.description}</td>
              <td className="right">{it.qty}</td>
              <td className="right">{rs(it.ratePaise)}</td>
              <td className="right">{rs(it.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4} className="right">
              Subtotal
            </td>
            <td className="right">{rs(bill.subtotalPaise)}</td>
          </tr>
          {bill.discountPaise > 0 && (
            <tr>
              <td colSpan={4} className="right">
                Discount{bill.discountReason ? ` (${bill.discountReason})` : ''}
              </td>
              <td className="right">− {rs(bill.discountPaise)}</td>
            </tr>
          )}
          <tr>
            <td colSpan={4} className="right">
              <b>Total</b>
            </td>
            <td className="right">
              <b>{rs(bill.totalPaise)}</b>
            </td>
          </tr>
          <tr>
            <td colSpan={4} className="right">
              Paid
            </td>
            <td className="right">{rs(bill.paidPaise)}</td>
          </tr>
          {bill.totalPaise - bill.paidPaise > 0 && !bill.cancelReason && (
            <tr>
              <td colSpan={4} className="right">
                Balance due
              </td>
              <td className="right">{rs(bill.totalPaise - bill.paidPaise)}</td>
            </tr>
          )}
        </tfoot>
      </table>
      {payments.length > 0 && (
        <>
          <h4>Receipts</h4>
          <table className="ptable">
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.receiptNo}</td>
                  <td>{fmtDate(p.receivedAt)}</td>
                  <td>
                    {label(p.method)}
                    {p.reference ? ` · ${p.reference}` : ''}
                  </td>
                  <td className="right">{rs(p.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {d.data!.createdByName && <div className="pby">Billed by {d.data!.createdByName}</div>}
      <Footer lh={lh.data?.letterhead} />
    </div>
  );
}

/** Allergies, and the high-risk note when the red banner is on (RUL-038), boxed in red at the top of a print. */
export function PrintAlerts({ p, allergyWord }: { p: { allergies: string | null; riskNote?: string | null }; allergyWord: string }) {
  const banner = useRules().on('RUL-038', true);
  const risk = banner ? p.riskNote : null;
  if (!p.allergies && !risk) return null;
  return (
    <div className={`pline error ${banner ? 'palert' : ''}`}>
      {p.allergies && (
        <>
          {allergyWord}: {p.allergies}
        </>
      )}
      {p.allergies && risk && ' · '}
      {risk && <>High risk: {risk}</>}
    </div>
  );
}
