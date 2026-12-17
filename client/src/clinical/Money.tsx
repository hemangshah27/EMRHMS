import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { paiseToRupees } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { useRules } from '../lists';
import { AddSelect } from './AddSelect';

/**
 * Money (PR C, Dec 2026): dues on patient screens (RUL-086), packages (RUL-082), approval PIN (RUL-083),
 * day close-out (RUL-085), revenue (RPT-38) and close-out (RPT-39) reports.
 */

const rs = (p: number) => `₹ ${paiseToRupees(p)}`;

function csvCell(v: unknown) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv(name: string, rows: unknown[][]) {
  const blob = new Blob(['\ufeff' + rows.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------- dues (RUL-086)
export type Dues = { on: boolean; paise: number; bills: { id: string; billNo: string; billDate: string; duePaise: number }[] };

export function useDues(patientId: string | null | undefined, exceptBillId?: string) {
  return useQuery({
    queryKey: ['dues', patientId, exceptBillId ?? ''],
    enabled: !!patientId,
    queryFn: () => api<Dues>(`/api/patients/${patientId}/dues${exceptBillId ? `?except=${exceptBillId}` : ''}`),
  });
}

/** "Dues ₹ 700: bill AVC/26/000012 (₹ 300), …" with links to each unpaid bill. */
export function DuesLine({ patientId, exceptBillId, label = 'Unpaid bills' }: { patientId: string; exceptBillId?: string; label?: string }) {
  const d = useDues(patientId, exceptBillId);
  if (!d.data?.on || d.data.paise <= 0) return null;
  return (
    <div className="dues-line" role="status">
      <strong>
        ₹ {label}: {rs(d.data.paise)}
      </strong>{' '}
      {d.data.bills.map((b, i) => (
        <span key={b.id}>
          {i > 0 && ', '}
          <Link to={`/billing/${b.id}`}>
            {b.billNo}
          </Link>{' '}
          <span className="muted small">
            ({b.billDate}, {rs(b.duePaise)})
          </span>
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- packages (RUL-082)
export type Pkg = { id: string; name: string; active: boolean; items: { code: string; label: string; qty: number; rate: number }[]; totalPaise: number };

export function usePackages(all = false) {
  return useQuery({ queryKey: ['packages', all], queryFn: () => api<{ on: boolean; packages: Pkg[] }>(`/api/packages${all ? '?all=1' : ''}`) });
}

type Service = { code: string; label: string; rate: number | null; active: boolean };

/** Settings: make and change packages and schemes. */
export function PackagesCard({ editable, services }: { editable: boolean; services: Service[] }) {
  const pk = usePackages(true);
  const qc = useQueryClient();
  const [edit, setEdit] = useState<{ id?: string; name: string; active: boolean; items: { code: string; label: string; qty: number; rate: string }[] } | null>(null);
  const [msg, setMsg] = useState('');
  if (!pk.data?.on) return null;
  const save = async () => {
    if (!edit) return;
    try {
      const body = { name: edit.name, active: edit.active, items: edit.items.map((i) => ({ code: i.code, qty: i.qty, rate: Number(i.rate || 0) })) };
      if (edit.id) await api(`/api/packages/${edit.id}`, { method: 'PUT', body });
      else await api('/api/packages', { body });
      setEdit(null);
      setMsg('Package saved.');
      void qc.invalidateQueries({ queryKey: ['packages'] });
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const total = edit ? edit.items.reduce((n, i) => n + i.qty * Math.round(Number(i.rate || 0) * 100), 0) : 0;
  return (
    <div className="card">
      <div className="row between">
        <h2>Packages and schemes</h2>
        {editable && !edit && (
          <button onClick={() => setEdit({ name: '', active: true, items: [] })}>+ New package</button>
        )}
      </div>
      <p className="muted small">A named set of services at set rates, e.g. "Cataract surgery package" or a camp scheme. On a new bill, pick the package and its lines come in one go.</p>
      {msg && <p className="muted">{msg}</p>}
      {edit && (
        <div className="pkg-edit">
          <div className="row wrap">
            <label>
              Name
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Cataract surgery package" />
            </label>
            <label className="check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use
            </label>
          </div>
          <AddSelect
            placeholder="+ Add a service…"
            options={services.filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.label}${s.rate != null ? ` (₹ ${s.rate})` : ''}` }))}
            onAdd={(code) => {
              const s = services.find((x) => x.code === code);
              if (s) setEdit({ ...edit, items: [...edit.items, { code, label: s.label, qty: 1, rate: s.rate != null ? String(s.rate) : '' }] });
            }}
          />
          <table className="data small">
            <tbody>
              {edit.items.map((i, n) => (
                <tr key={n}>
                  <td>{i.label}</td>
                  <td>
                    <input className="num" type="number" min={1} value={i.qty} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === n ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)) })} />
                  </td>
                  <td>
                    ₹ <input className="num" inputMode="decimal" value={i.rate} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === n ? { ...x, rate: e.target.value } : x)) })} />
                  </td>
                  <td>
                    <button className="link" onClick={() => setEdit({ ...edit, items: edit.items.filter((_, j) => j !== n) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Package price <strong>{rs(total)}</strong>
          </p>
          <div className="row">
            <button className="primary" onClick={save} disabled={edit.name.trim().length < 2 || !edit.items.length}>
              Save package
            </button>
            <button onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <table className="data small">
        <tbody>
          {pk.data.packages.map((p) => (
            <tr key={p.id} className={p.active ? '' : 'muted'}>
              <td>
                <strong>{p.name}</strong>
                <div className="muted small">{p.items.map((i) => `${i.label}${i.qty > 1 ? ` × ${i.qty}` : ''} ₹ ${i.rate}`).join(' · ')}</div>
              </td>
              <td>{rs(p.totalPaise)}</td>
              <td>{p.active ? 'In use' : 'Not in use'}</td>
              <td>
                {editable && (
                  <button className="link" onClick={() => setEdit({ id: p.id, name: p.name, active: p.active, items: p.items.map((i) => ({ ...i, rate: String(i.rate) })) })}>
                    change
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pk.data.packages.length === 0 && !edit && <p className="muted small">No packages yet.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- approval PIN (RUL-083)
export function useApprovePin() {
  return useQuery({ queryKey: ['approve-pin'], queryFn: () => api<{ on: boolean; limit: number; mayApprove: boolean; hasPin: boolean }>('/api/me/approve-pin') });
}

/** My function keys page: a user with Settings edit access sets the PIN used to approve big discounts. */
export function ApprovePinCard() {
  const p = useApprovePin();
  const qc = useQueryClient();
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  if (!p.data?.on || !p.data.mayApprove) return null;
  const save = async () => {
    try {
      await api('/api/me/approve-pin', { method: 'PUT', body: { pin } });
      setPin('');
      setMsg('PIN saved.');
      void qc.invalidateQueries({ queryKey: ['approve-pin'] });
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const remove = async () => {
    await api('/api/me/approve-pin', { method: 'DELETE' });
    setMsg('PIN removed.');
    void qc.invalidateQueries({ queryKey: ['approve-pin'] });
  };
  return (
    <div className="card">
      <h2>My discount approval PIN</h2>
      <p className="muted small">
        A discount above {p.data.limit}% of the bill needs an approver's PIN (Settings &gt; Rules RUL-083, RUL-084). {p.data.hasPin ? 'Your PIN is set.' : 'You have no PIN yet.'}
      </p>
      <div className="row">
        <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} placeholder="4 to 8 digits" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        <button className="primary" disabled={pin.length < 4} onClick={save}>
          {p.data.hasPin ? 'Change PIN' : 'Set PIN'}
        </button>
        {p.data.hasPin && (
          <button className="link" onClick={remove}>
            remove
          </button>
        )}
      </div>
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- day close-out (RUL-085)
type Close = { id: string; closeDate: string; expected: Record<string, number>; counted: Record<string, number>; differencePaise: number; note: string | null; byName: string; at: string };
type CloseReply = { on: boolean; date: string; expected: { method: string; label: string; count: number; paise: number }[]; methods: { code: string; label: string }[]; closes: Close[] };

/** Billing screen: count the cash and check UPI and card against the receipts of the day. */
export function CloseDay({ editable }: { editable: boolean }) {
  const today = new Date().toLocaleDateString('en-CA');
  const [date, setDate] = useState(today);
  const c = useQuery({ queryKey: ['close', date], queryFn: () => api<CloseReply>(`/api/close?date=${date}`) });
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    setCounted({});
    setNote('');
    setMsg('');
  }, [date]);
  if (!c.data?.on) return null;
  const exp = new Map(c.data.expected.map((e) => [e.method, e]));
  const methods = c.data.methods.filter((m) => exp.has(m.code) || ['BL-02-001'].includes(m.code) || counted[m.code]);
  const paiseOf = (v: string | undefined) => Math.round(Number(v || 0) * 100);
  const diff = methods.reduce((n, m) => n + (counted[m.code] !== undefined ? paiseOf(counted[m.code]) : 0) - (exp.get(m.code)?.paise ?? 0), 0);
  const allTyped = methods.every((m) => counted[m.code] !== undefined && counted[m.code] !== '');
  const last = c.data.closes[0];
  const save = async () => {
    try {
      await api('/api/close', { body: { date, counted: Object.fromEntries(methods.map((m) => [m.code, Number(counted[m.code] || 0)])), note: note || null } });
      setMsg('Day closed.');
      void c.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card close-day">
      <div className="row between wrap">
        <h2>Close the day</h2>
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </div>
      {last && (
        <p className={last.differencePaise === 0 ? 'ok' : 'error'}>
          Closed by {last.byName}, {fmtDate(last.at)}: {last.differencePaise === 0 ? 'matched the receipts' : `difference ${rs(last.differencePaise)}`}
          {last.note ? ` · ${last.note}` : ''}
        </p>
      )}
      <table className="data small">
        <thead>
          <tr>
            <th>Payment</th>
            <th>Receipts</th>
            <th>Counted / checked ₹</th>
            <th>Difference</th>
          </tr>
        </thead>
        <tbody>
          {methods.map((m) => {
            const e = exp.get(m.code);
            const typed = counted[m.code];
            const d = typed !== undefined && typed !== '' ? paiseOf(typed) - (e?.paise ?? 0) : null;
            return (
              <tr key={m.code}>
                <td>{m.label}</td>
                <td>
                  {rs(e?.paise ?? 0)} <span className="muted small">({e?.count ?? 0})</span>
                </td>
                <td>
                  <input className="num" inputMode="decimal" disabled={!editable} value={typed ?? ''} onChange={(ev) => setCounted({ ...counted, [m.code]: ev.target.value })} placeholder={m.code === 'BL-02-001' ? 'cash in drawer' : 'as in the app / machine'} />
                </td>
                <td className={d == null ? '' : d === 0 ? 'ok' : 'error'}>{d == null ? '' : d === 0 ? '✓' : rs(d)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editable && (
        <>
          {allTyped && diff !== 0 && (
            <label>
              Note on the difference *
              <input className="wide" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. change given from the drawer, UPI not yet shown" />
            </label>
          )}
          <div className="row">
            <button className="primary" disabled={!allTyped || (diff !== 0 && !note.trim())} onClick={save}>
              {last ? 'Close again' : 'Close the day'}
            </button>
            {allTyped && <span className={diff === 0 ? 'ok' : 'error'}>{diff === 0 ? 'Matches the receipts' : `Total difference ${rs(diff)}`}</span>}
          </div>
        </>
      )}
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- reports
const iso = (d: Date) => d.toLocaleDateString('en-CA');
function useRange() {
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(iso(now));
  const inputs = (
    <>
      <label className="inline">
        From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label className="inline">
        to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
    </>
  );
  return { from, to, inputs };
}

type Revenue = {
  totals: { bills: number; subtotalPaise: number; discountPaise: number; totalPaise: number; paidPaise: number; duePaise: number };
  byService: { code: string; label: string; qty: number; paise: number }[];
  byPatient: { patientId: string; name: string; patientNo: string; bills: number; billedPaise: number; paidPaise: number }[];
};

/** RPT-38: revenue by service and by patient. */
export function RevenueReport() {
  const { from, to, inputs } = useRange();
  const r = useQuery({ queryKey: ['report-revenue', from, to], queryFn: () => api<Revenue>(`/api/reports/revenue?from=${from}&to=${to}`) });
  const d = r.data;
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Revenue</h2>
        <div className="row wrap">
          {inputs}
          <button
            disabled={!d}
            onClick={() =>
              downloadCsv(`revenue-${from}-to-${to}.csv`, [
                ['By service', '', '', ''],
                ['Code', 'Service', 'Qty', 'Amount (Rs)'],
                ...(d?.byService ?? []).map((s) => [s.code, s.label, s.qty, paiseToRupees(s.paise)]),
                [],
                ['By patient', '', '', '', ''],
                ['Patient no', 'Name', 'Bills', 'Billed (Rs)', 'Paid (Rs)'],
                ...(d?.byPatient ?? []).map((p) => [p.patientNo, p.name, p.bills, paiseToRupees(p.billedPaise), paiseToRupees(p.paidPaise)]),
              ])
            }
          >
            Export (Excel / CSV)
          </button>
        </div>
      </div>
      {d && (
        <p>
          {d.totals.bills} bills · services {rs(d.totals.subtotalPaise)} · discount {rs(d.totals.discountPaise)} · <strong>billed {rs(d.totals.totalPaise)}</strong> · paid {rs(d.totals.paidPaise)} · due {rs(d.totals.duePaise)}
        </p>
      )}
      <div className="grid">
        <table className="data small">
          <thead>
            <tr>
              <th>Service</th>
              <th>Qty</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {d?.byService.map((s) => (
              <tr key={s.code}>
                <td>{s.label}</td>
                <td>{s.qty}</td>
                <td>{rs(s.paise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="data small">
          <thead>
            <tr>
              <th>Patient</th>
              <th>Bills</th>
              <th>Billed</th>
              <th>Paid</th>
            </tr>
          </thead>
          <tbody>
            {d?.byPatient.slice(0, 20).map((p) => (
              <tr key={p.patientId}>
                <td>
                  <Link to={`/patients/${p.patientId}`}>{p.name}</Link> <span className="code">{p.patientNo}</span>
                </td>
                <td>{p.bills}</td>
                <td>{rs(p.billedPaise)}</td>
                <td>{rs(p.paidPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** RPT-39: day close-out history. */
export function CloseReport() {
  const rules = useRules();
  const { from, to, inputs } = useRange();
  const r = useQuery({ queryKey: ['report-close', from, to], queryFn: () => api<{ closes: Close[] }>(`/api/reports/close?from=${from}&to=${to}`) });
  if (!rules.on('RUL-085', true)) return null;
  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Day close-out</h2>
        <div className="row wrap">{inputs}</div>
      </div>
      <table className="data small">
        <thead>
          <tr>
            <th>Day</th>
            <th>Receipts</th>
            <th>Counted</th>
            <th>Difference</th>
            <th>Note</th>
            <th>By</th>
          </tr>
        </thead>
        <tbody>
          {r.data?.closes.map((c) => {
            const sum = (o: Record<string, number>) => Object.values(o).reduce((n, v) => n + v, 0);
            return (
              <tr key={c.id}>
                <td>{c.closeDate}</td>
                <td>{rs(sum(c.expected))}</td>
                <td>{rs(sum(c.counted))}</td>
                <td className={c.differencePaise === 0 ? 'ok' : 'error'}>{c.differencePaise === 0 ? '✓' : rs(c.differencePaise)}</td>
                <td>{c.note}</td>
                <td className="muted">
                  {c.byName}, {fmtDate(c.at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {r.data?.closes.length === 0 && <p className="muted small">No days closed in this period.</p>}
    </div>
  );
}
