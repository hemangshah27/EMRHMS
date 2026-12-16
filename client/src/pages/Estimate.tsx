import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { PRINT_LANGS, printHeading, printWord, type PrintLang } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { labelOf, useLabels } from '../lists';
import { usePrintWords } from '../clinical/Prints';
import type { VisitDetail } from './Visit';
import { AutoPrint, Footer, Letterhead, PageSize, PatientLine, useLetterhead, usePrintLang } from './Print';
import { LangSwitch } from '../clinical/Prints';

type Line = { code?: string | null; label: string; qty: number; rate: number };
type Estimate = { lang: PrintLang; surgery?: string | null; eye?: 'RE' | 'LE' | 'BE' | null; validDays: number; note?: string | null; lines: Line[]; total: number; by?: string; at?: string };
type Service = { code: string; label: string; rate: number | null; active: boolean };

const rupees = (n: number) => `₹ ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Surgery advised in the visit (SX-01 with its eye), for the estimate heading. */
function surgeryOf(d: VisitDetail | undefined): { text: string; eye: 'RE' | 'LE' | 'BE' | null } {
  const sx = d?.observations.find((o) => o.fieldCode === 'SX-01');
  if (!sx) return { text: '', eye: null };
  return { text: sx.valueCode ? labelOf(sx.valueCode) : sx.valueText ?? '', eye: (sx.eye as 'RE' | 'LE' | 'BE' | null) ?? null };
}

/**
 * Surgery estimate (user request 16 Dec 2026): the proposed surgery and its estimated costs from the
 * clinic's price list, editable, printed in the patient's language. The last estimate is kept with
 * the visit so it can be printed again.
 */
export function EstimatePage() {
  const { id } = useParams();
  const d = useQuery({ queryKey: ['visit', id], queryFn: () => api<VisitDetail>(`/api/visits/${id}`) });
  useLabels(d.data?.observations.map((o) => o.valueCode) ?? []);
  const saved = useQuery({ queryKey: ['estimate', id], queryFn: () => api<{ estimate: Estimate | null }>(`/api/visits/${id}/estimate`) });
  const services = useQuery({ queryKey: ['rates'], queryFn: () => api<{ services: Service[] }>('/api/settings/rates') });
  const [e, setE] = useState<Estimate | null>(null);
  const [err, setErr] = useState('');
  const sxCode = d.data?.observations.find((o) => o.fieldCode === 'SX-01')?.valueCode ?? null;
  const sxLabel = labelOf(sxCode);
  useEffect(() => {
    if (e || !saved.data || !d.data) return;
    // wait for the surgery's words, so the estimate does not start with a bare code
    if (!saved.data.estimate && sxCode && sxLabel === sxCode) return;
    const sx = surgeryOf(d.data);
    setE(
      saved.data.estimate ?? {
        lang: (d.data.patient.printLanguage as PrintLang) ?? 'en',
        surgery: sx.text,
        eye: sx.eye,
        validDays: 30,
        note: '',
        lines: [],
        total: 0,
      },
    );
  }, [saved.data, d.data, e, sxCode, sxLabel]);
  if (!e || !d.data) return <div className="muted">…</div>;
  const total = e.lines.reduce((n, l) => n + l.qty * l.rate, 0);
  const set = (patch: Partial<Estimate>) => setE({ ...e, ...patch });
  const setLine = (i: number, patch: Partial<Line>) => set({ lines: e.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const add = (code: string) => {
    const s = services.data?.services.find((x) => x.code === code);
    if (s) set({ lines: [...e.lines, { code: s.code, label: s.label, qty: 1, rate: s.rate ?? 0 }] });
  };
  const saveAndPrint = async () => {
    setErr('');
    try {
      await api(`/api/visits/${id}/estimate`, { method: 'PUT', body: { ...e, lines: e.lines.filter((l) => l.label.trim()) } });
      window.open(`/print/estimate/${id}?lang=${e.lang}`, '_blank');
    } catch (x) {
      setErr(errorText(x));
    }
  };
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>
          Surgery estimate: <Link to={`/visits/${id}`}>{d.data.patient.name}</Link>
        </h2>
        {saved.data?.estimate?.at && (
          <span className="muted small">
            Last saved by {saved.data.estimate.by}, {fmtDate(saved.data.estimate.at)}
          </span>
        )}
      </div>
      <div className="row wrap">
        <label>
          Proposed surgery
          <input value={e.surgery ?? ''} onChange={(x) => set({ surgery: x.target.value })} placeholder="e.g. Phaco with foldable IOL" style={{ minWidth: 320 }} />
        </label>
        <label>
          Eye
          <select value={e.eye ?? ''} onChange={(x) => set({ eye: (x.target.value || null) as Estimate['eye'] })}>
            <option value="" />
            <option>RE</option>
            <option>LE</option>
            <option>BE</option>
          </select>
        </label>
        <label>
          Valid for (days)
          <input className="num" inputMode="numeric" value={e.validDays} onChange={(x) => set({ validDays: Math.max(1, Number(x.target.value) || 1) })} />
        </label>
        <label>
          Print in
          <select value={e.lang} onChange={(x) => set({ lang: x.target.value as PrintLang })}>
            {PRINT_LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Rate (₹)</th>
            <th>Amount</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {e.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <input value={l.label} onChange={(x) => setLine(i, { label: x.target.value })} style={{ minWidth: 280 }} />
              </td>
              <td>
                <input className="num" inputMode="numeric" value={l.qty} onChange={(x) => setLine(i, { qty: Math.max(1, Number(x.target.value) || 1) })} />
              </td>
              <td>
                <input className="num" inputMode="decimal" value={l.rate} onChange={(x) => setLine(i, { rate: Math.max(0, Number(x.target.value) || 0) })} />
              </td>
              <td>{rupees(l.qty * l.rate)}</td>
              <td>
                <button className="link" tabIndex={-1} onClick={() => set({ lines: e.lines.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={3}>
              <select value="" onChange={(x) => x.target.value && add(x.target.value)}>
                <option value="">+ Add from the price list…</option>
                {services.data?.services
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.label}
                      {s.rate != null ? ` (₹ ${s.rate})` : ''}
                    </option>
                  ))}
              </select>{' '}
              <button className="small" onClick={() => set({ lines: [...e.lines, { code: null, label: '', qty: 1, rate: 0 }] })}>
                + Own line (e.g. lens)
              </button>
            </td>
            <td colSpan={2}>
              <b>Total {rupees(total)}</b>
            </td>
          </tr>
        </tbody>
      </table>
      <label>
        Note on the print
        <textarea value={e.note ?? ''} onChange={(x) => set({ note: x.target.value })} placeholder="e.g. Lens options: Indian / imported; package includes medicines for 1 month" />
      </label>
      <div className="row">
        <button className="primary" disabled={!e.lines.length} onClick={saveAndPrint}>
          Save and print
        </button>
        {err && <span className="error">{err}</span>}
      </div>
    </div>
  );
}

/** The estimate as printed for the patient. */
export function PrintEstimatePage() {
  const { id } = useParams();
  const lh = useLetterhead();
  const words = usePrintWords();
  const d = useQuery({ queryKey: ['visit', id], queryFn: () => api<VisitDetail>(`/api/visits/${id}`) });
  const est = useQuery({ queryKey: ['estimate', id], queryFn: () => api<{ estimate: Estimate | null }>(`/api/visits/${id}/estimate`) });
  const [lang, setLang] = usePrintLang(est.data?.estimate?.lang ?? d.data?.patient.printLanguage);
  const ready = Boolean(lh.data && d.data && est.data && words.data);
  if (!ready) return <div className="muted">…</div>;
  const e = est.data!.estimate;
  const { visit, patient } = d.data!;
  const h = (t: string) => printHeading(t, lang, words.data?.words);
  const valid = new Date(`${visit.visitDate}T00:00:00`);
  if (e) valid.setDate(valid.getDate() + e.validDays);
  return (
    <div className="paper A4">
      <PageSize size="A4" />
      <AutoPrint ready={ready && !!e} log={{ visitId: visit.id, what: 'estimate', lang }} tools={<LangSwitch value={lang} onChange={setLang} />} />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <h3 className="ptitle">{h('Surgery estimate')}</h3>
      <PatientLine p={patient} extra={`${h('Date')} ${visit.visitDate}`} />
      {!e ? (
        <p className="error">No estimate saved for this visit yet.</p>
      ) : (
        <>
          {e.surgery && (
            <div className="pline">
              <span className="pl">{h('Proposed surgery')}:</span> <b>{e.surgery}</b>
              {e.eye && <> · {h(e.eye)}</>}
            </div>
          )}
          <table className="ptable">
            <thead>
              <tr>
                <th>#</th>
                <th>{h('Item')}</th>
                <th>{h('Qty')}</th>
                <th>{h('Rate')}</th>
                <th>{h('Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{l.code ? printWord(l.code, l.label, lang, words.data?.words) : l.label}</td>
                  <td>{l.qty}</td>
                  <td>{rupees(l.rate)}</td>
                  <td>{rupees(l.qty * l.rate)}</td>
                </tr>
              ))}
              <tr>
                <td />
                <td colSpan={3}>
                  <b>{h('Estimated total')}</b>
                </td>
                <td>
                  <b>{rupees(e.total)}</b>
                </td>
              </tr>
            </tbody>
          </table>
          {e.note && <div className="pline">{e.note}</div>}
          <div className="pline small">{h('This is an estimate; the final bill may differ with the lens chosen, tests and stay.')}</div>
          <div className="pline small">
            {h('Valid till')}: {valid.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </div>
        </>
      )}
      <Footer lh={lh.data?.letterhead} sign signWord={h('Signature')} />
    </div>
  );
}
