import { openFollowUpMessage, say, useKeyAction, useSelectPatient } from '../keys';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useStartArea } from '../clinical/Timeline';
import { BILL_STATUS, DISCOUNT, SECTION, paiseToRupees, type SessionUser } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCoreLists, useRules } from '../lists';
import type { Patient } from './Patients';
import { useVisitCharges } from '../clinical/Charges';
import { CancelBox } from '../clinical/CancelBox';
import { PatientFinder } from '../clinical/PatientFinder';
import { AddSelect } from '../clinical/AddSelect';
import { AlertBanner, NotesLine } from '../clinical/FrontDesk';
import { CloseDay, DuesLine, useApprovePin, usePackages } from '../clinical/Money';

type Service = { code: string; label: string; module: string; rate: number | null; active: boolean };
export type BillDetail = {
  bill: {
    id: string;
    billNo: string;
    /** SRV services, MED medicines given at the desk (RUL-105) */
    kind?: string;
    billDate: string;
    subtotalPaise: number;
    discountPaise: number;
    discountType: string | null;
    discountValue: string | null;
    discountReason: string | null;
    totalPaise: number;
    paidPaise: number;
    status: string;
    payerType: string | null;
    cancelReason: string | null;
    visitId?: string | null;
    createdAt: string;
  };
  items: { id: string; code: string; description: string; qty: number; ratePaise: number; amountPaise: number }[];
  payments: { id: string; receiptNo: string; method: string; amountPaise: number; reference: string | null; receivedAt: string }[];
  patient: Patient;
  createdByName: string | null;
};

const rs = (p: number) => `₹ ${paiseToRupees(p)}`;

export function BillsPage({ me }: { me: SessionUser }) {
  const nav = useNavigate();
  const lists = useCoreLists();
  const [date, setDate] = useState('');
  const bills = useQuery({
    queryKey: ['bills', date],
    queryFn: () => api<{ bills: { bill: BillDetail['bill']; patientNo: string; patientName: string }[] }>(`/api/bills${date ? `?date=${date}` : ''}`),
  });
  if (lists.data) seedLabels([...lists.data.billStatuses]);
  const live = bills.data?.bills.filter((b) => b.bill.status !== BILL_STATUS.cancelled) ?? [];
  return (
    <div className="split wide-left">
    <div className="card">
      <div className="row between">
        <h2>{t('billing')}</h2>
        <div className="row">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {canEdit(me, SECTION.billing) && (
            <button className="primary" onClick={() => nav('/billing/new')}>
              {t('newBill')}…
            </button>
          )}
        </div>
      </div>
      <p className="muted">
        {live.length} bills · {t('total')} {rs(live.reduce((n, b) => n + b.bill.totalPaise, 0))} · {t('paid')} {rs(live.reduce((n, b) => n + b.bill.paidPaise, 0))}
      </p>
      <table className="data">
        <thead>
          <tr>
            <th>Bill</th>
            <th>{t('name')}</th>
            <th>{t('total')}</th>
            <th>{t('paid')}</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {bills.data?.bills.map((b) => (
            <tr key={b.bill.id} className="click" onClick={() => nav(`/billing/${b.bill.id}`)}>
              <td className="code">{b.bill.billNo}</td>
              <td>
                {b.patientName} <span className="code">{b.patientNo}</span>
              </td>
              <td>{rs(b.bill.totalPaise)}</td>
              <td>{rs(b.bill.paidPaise)}</td>
              <td>{labelOf(b.bill.status)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <CloseDay editable={canEdit(me, SECTION.billing)} />
    </div>
  );
}

type Line = { code: string; label: string; qty: number; rate: string };

export function NewBillPage() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const patientId = sp.get('patient') ?? '';
  const visitId = sp.get('visit');
  const lists = useCoreLists();
  const p = useQuery({ queryKey: ['patient', patientId], enabled: !!patientId, queryFn: () => api<{ patient: Patient }>(`/api/patients/${patientId}`) });
  const services = useQuery({ queryKey: ['rates'], queryFn: () => api<{ services: Service[] }>('/api/settings/rates') });
  const [lines, setLines] = useState<Line[]>([]);
  const [discType, setDiscType] = useState<string>(DISCOUNT.none);
  const [discValue, setDiscValue] = useState('');
  const [discReason, setDiscReason] = useState('');
  const [pin, setPin] = useState('');
  const [packageId, setPackageId] = useState<string | null>(null);
  const packages = usePackages();
  const approve = useApprovePin();
  const [payNow, setPayNow] = useState(true);
  const rules = useRules();
  // RUL-010: "Receive payment now" ticked at start or not
  useEffect(() => {
    if (rules.data) setPayNow(rules.on('RUL-010', true));
  }, [rules.data]);
  const [method, setMethod] = useState('BL-02-001');
  const [amount, setAmount] = useState<string | null>(null);
  const [ref, setRef] = useState('');
  const [err, setErr] = useState('');
  // procedures the optometrist or doctor marked on this visit come onto the bill by themselves
  const charges = useVisitCharges(visitId);
  useStartArea(visitId, 'ARE-07');
  const pending = charges.data?.charges.filter((c) => !c.billed) ?? [];
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (prefilled || !charges.data || !services.data) return;
    setPrefilled(true);
    if (!pending.length) return;
    setLines((now) => [
      ...now,
      ...pending.map((c) => {
        const svc = services.data!.services.find((x) => x.code === c.code);
        const rate = c.rate ?? svc?.rate ?? null;
        return { code: c.code, label: c.label, qty: c.qty, rate: rate != null ? String(rate) : '' };
      }),
    ]);
  }, [charges.data, services.data, prefilled]);

  const subtotal = lines.reduce((n, l) => n + l.qty * Math.round(Number(l.rate || 0) * 100), 0);
  const dv = Number(discValue || 0);
  const discount = discType === DISCOUNT.percent ? Math.round((subtotal * dv) / 100) : discType === DISCOUNT.fixed ? Math.round(dv * 100) : 0;
  const total = Math.max(0, subtotal - discount);
  const discountNeedsReason = discount > 0 && !discReason.trim() && rules.on('RUL-009', true);
  // RUL-083 / RUL-084: above the limit the discount needs an approver's PIN
  const needsPin = !!approve.data?.on && subtotal > 0 && (discount * 100) / subtotal > (approve.data?.limit ?? 10);
  const payAmount = amount ?? (total / 100).toFixed(2);

  useSelectPatient(p.data ? { patientId, name: p.data.patient.name, visitId } : null);
  useKeyAction('bill-add', () => document.querySelector<HTMLSelectElement>('select.add-select')?.focus(), !!patientId);
  useKeyAction('paid-save-message', () => save({ paidInFull: true, message: true }), !!patientId);

  const add = (code: string) => {
    const s = services.data?.services.find((x) => x.code === code);
    if (s) setLines([...lines, { code, label: s.label, qty: 1, rate: s.rate != null ? String(s.rate) : '' }]);
  };
  /** F5 (paid · save · message): the whole amount is taken as paid, the bill saved, then the follow-up message opens. */
  const save = async (opts: { paidInFull?: boolean; message?: boolean } = {}) => {
    setErr('');
    if (!lines.length) {
      setErr('Add a service first.');
      return;
    }
    const payment = opts.paidInFull
      ? total > 0 ? { method, amount: total / 100, reference: ref || null } : null
      : payNow && Number(payAmount) > 0 ? { method, amount: Number(payAmount), reference: ref || null } : null;
    try {
      const r = await api<BillDetail>('/api/bills', {
        body: {
          patientId,
          visitId,
          items: lines.map((l) => ({ code: l.code, qty: l.qty, rate: Number(l.rate || 0) })),
          discount: discType !== DISCOUNT.none && dv > 0 ? { type: discType, value: dv, reason: discReason || null, approvalPin: needsPin && pin ? pin : null } : null,
          packageId,
          payment,
        },
      });
      if (opts.message) await openFollowUpMessage(patientId, visitId).catch(() => say('Bill saved. The message could not be made.'));
      else if (opts.paidInFull) say('Bill saved and marked paid.');
      nav(`/billing/${r.bill.id}`);
    } catch (e) {
      setErr(errorText(e));
    }
  };

  if (!patientId)
    return (
      <div className="card">
        <h2>{t('newBill')}</h2>
        <p className="muted">Find the patient (type, then ↓ and Enter). From the queue or a patient page the bill opens for that patient straight away.</p>
        <PatientFinder autoFocus onPick={(pt) => nav(`/billing/new?patient=${pt.id}`, { replace: true })} />
      </div>
    );
  return (
    <div className="card">
      <h2>
        {t('newBill')}: {p.data?.patient.name} <span className="code">{p.data?.patient.patientNo}</span>
      </h2>
      {p.data && <AlertBanner allergies={p.data.patient.allergies} riskNote={p.data.patient.riskNote} compact />}
      {patientId && <NotesLine patientId={patientId} canEdit />}
      {patientId && <DuesLine patientId={patientId} label="Earlier unpaid bills" />}
      {pending.length > 0 && (
        <p className="banner small">
          Added from the visit: {pending.map((c) => `${c.label}${c.qty > 1 ? ` × ${c.qty}` : ''} (marked by ${c.by})`).join(', ')}.
        </p>
      )}
      <div className="row">
        <AddSelect
          placeholder="+ Add a service…"
          options={(services.data?.services ?? []).filter((s) => s.active).map((s) => ({ value: s.code, label: `${s.label} ${s.rate != null ? `(₹ ${s.rate})` : ''}` }))}
          onAdd={add}
        />
        {packages.data?.on && packages.data.packages.length > 0 && (
          <AddSelect
            placeholder="+ Add a package…"
            options={packages.data.packages.map((pk) => ({ value: pk.id, label: `${pk.name} (${rs(pk.totalPaise)})` }))}
            onAdd={(id) => {
              const pk = packages.data!.packages.find((x) => x.id === id);
              if (!pk) return;
              setPackageId(pk.id);
              setLines([...lines, ...pk.items.map((i) => ({ code: i.code, label: i.label, qty: i.qty, rate: String(i.rate) }))]);
            }}
          />
        )}
        {packageId && <span className="muted small">Package: {packages.data?.packages.find((x) => x.id === packageId)?.name}</span>}
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Service</th>
            <th>Qty</th>
            <th>Rate ₹</th>
            <th>Amount</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{l.label}</td>
              <td>
                <input className="num" type="number" min={1} value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)))} />
              </td>
              <td>
                <input className="num" inputMode="decimal" value={l.rate} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} />
              </td>
              <td>{rs(l.qty * Math.round(Number(l.rate || 0) * 100))}</td>
              <td>
                <button className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row wrap">
        <label>
          Discount
          <select value={discType} onChange={(e) => setDiscType(e.target.value)}>
            {lists.data?.discountTypes.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {discType !== DISCOUNT.none && (
          <>
            <label>
              {discType === DISCOUNT.percent ? '%' : '₹'}
              <input className="num" inputMode="decimal" value={discValue} onChange={(e) => setDiscValue(e.target.value)} />
            </label>
            <label>
              Reason
              <input value={discReason} onChange={(e) => setDiscReason(e.target.value)} />
            </label>
            {needsPin && (
              <label title={`A discount above ${approve.data?.limit}% needs the PIN of an approver (RUL-083)`}>
                Approver's PIN
                <input className="num" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              </label>
            )}
          </>
        )}
      </div>
      <p>
        Subtotal {rs(subtotal)} {discount > 0 && <>· discount {rs(discount)}</>} · <strong>{t('total')} {rs(total)}</strong>
      </p>
      <div className="row wrap">
        <label className="check">
          <input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} /> {t('receive')} now
        </label>
        {payNow && (
          <>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {lists.data?.paymentMethods.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
            <input className="num" inputMode="decimal" value={payAmount} onChange={(e) => setAmount(e.target.value)} />
            <input placeholder="Reference (UPI / cheque no.)" value={ref} onChange={(e) => setRef(e.target.value)} />
          </>
        )}
      </div>
      {err && <p className="error">{err}</p>}
      {discountNeedsReason && <p className="error small">Give a reason for the discount (rule RUL-009).</p>}
      {needsPin && pin.length < 4 && <p className="error small">Discount above {approve.data?.limit}%: an approver types their PIN (rule RUL-083).</p>}
      <button className="primary" disabled={!lines.length || discountNeedsReason || (needsPin && pin.length < 4)} onClick={() => save()}>
        {t('save')} {t('bill').toLowerCase()}
      </button>
    </div>
  );
}

export function BillDetailPage({ me }: { me: SessionUser }) {
  const { id } = useParams();
  const lists = useCoreLists();
  const d = useQuery({ queryKey: ['bill', id], queryFn: () => api<BillDetail>(`/api/bills/${id}`) });
  const [method, setMethod] = useState('BL-02-001');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [msg, setMsg] = useState('');
  const [cancelling, setCancelling] = useState(false);
  if (lists.data) seedLabels([...lists.data.billStatuses, ...lists.data.paymentMethods, ...lists.data.discountTypes]);
  useSelectPatient(d.data ? { patientId: d.data.patient.id, name: d.data.patient.name, billId: d.data.bill.id, visitId: d.data.bill.visitId ?? null } : null);
  useKeyAction('print', () => void window.open(`/print/bill/${id}`, '_blank'), !!d.data);
  useKeyAction(
    'paid-save-message',
    async () => {
      const bd = d.data!;
      const owed = bd.bill.totalPaise - bd.bill.paidPaise;
      if (owed > 0 && bd.bill.status !== BILL_STATUS.cancelled && canEdit(me, SECTION.billing)) {
        await api(`/api/bills/${bd.bill.id}/payments`, { body: { method, amount: owed / 100, reference: ref || null } });
        void d.refetch();
      }
      await openFollowUpMessage(bd.patient.id, bd.bill.visitId ?? null);
    },
    !!d.data,
  );
  if (!d.data) return <div className="muted">…</div>;
  const { bill: b, items, payments, patient } = d.data;
  const due = b.totalPaise - b.paidPaise;
  const editable = canEdit(me, SECTION.billing) && b.status !== BILL_STATUS.cancelled;

  const pay = async () => {
    try {
      await api(`/api/bills/${b.id}/payments`, { body: { method, amount: Number(amount || due / 100), reference: ref || null } });
      setAmount('');
      setRef('');
      void d.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const cancel = async (reason: string) => {
    try {
      await api(`/api/bills/${b.id}/cancel`, { body: { reason } });
      setCancelling(false);
      void d.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div className="card">
      <div className="row between">
        <h2>
          {t('bill')} <span className="code">{b.billNo}</span> · {labelOf(b.status)}
        </h2>
        <div className="row">
          <button onClick={() => window.open(`/print/bill/${b.id}`, '_blank')}>{t('print')}</button>
          {editable && (
            <button className="link" onClick={() => setCancelling(true)}>
              {t('cancel')} {t('bill').toLowerCase()}
            </button>
          )}
        </div>
      </div>
      {cancelling && (
        <CancelBox title="Why is this bill cancelled? It keeps its number and stays on record." reasons={lists.data?.billCancelReasons ?? []} onConfirm={cancel} onClose={() => setCancelling(false)} />
      )}
      <p>
        {patient.name} <span className="code">{patient.patientNo}</span> · {b.billDate} · by {d.data.createdByName}
      </p>
      <NotesLine patientId={patient.id} canEdit />
      <DuesLine patientId={patient.id} exceptBillId={b.id} label="Other unpaid bills" />
      {b.cancelReason && <p className="error">Cancelled: {b.cancelReason}</p>}
      <table className="data">
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td>{i.description}</td>
              <td>
                {i.qty} × {rs(i.ratePaise)}
              </td>
              <td className="right">{rs(i.amountPaise)}</td>
            </tr>
          ))}
          {b.discountPaise > 0 && (
            <tr>
              <td>
                Discount {b.discountType === DISCOUNT.percent ? `${b.discountValue}%` : ''} {b.discountReason}
              </td>
              <td />
              <td className="right">− {rs(b.discountPaise)}</td>
            </tr>
          )}
          <tr>
            <td>
              <strong>{t('total')}</strong>
            </td>
            <td />
            <td className="right">
              <strong>{rs(b.totalPaise)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      <h3>{t('payment')}</h3>
      <table className="data small">
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td className="code">{p.receiptNo}</td>
              <td>{fmtDate(p.receivedAt)}</td>
              <td>{labelOf(p.method)}</td>
              <td>{p.reference}</td>
              <td className="right">{rs(p.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {t('paid')} {rs(b.paidPaise)} · <strong className={due > 0 ? 'error' : 'ok'}>{t('due')} {rs(due)}</strong>
      </p>
      {editable && due > 0 && (
        <div className="row wrap">
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {lists.data?.paymentMethods.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
          <input className="num" inputMode="decimal" placeholder={(due / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input placeholder="Reference" value={ref} onChange={(e) => setRef(e.target.value)} />
          <button className="primary" onClick={pay}>
            {t('receive')}
          </button>
        </div>
      )}
      {msg && <p className="error">{msg}</p>}
    </div>
  );
}
