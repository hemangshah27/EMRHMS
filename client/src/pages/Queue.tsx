import { setSelected, useSelected } from '../keys';
import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { SECTION, VISIT_STATUS, type SessionUser } from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit, canView } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCoreLists, useRules } from '../lists';
import { offerUndo } from '../clinical/SectionTools';
import { ageSex } from './Patients';
import { CancelBox } from '../clinical/CancelBox';
import { MobileCheck } from '../clinical/MobileCheck';
import { AreaSelect, ExpectedWait, WaitBadge, type Timeline } from '../clinical/Timeline';

type Row = {
  visit: { id: string; queueNo: number; status: string; reason: string | null; reasons?: string | null; mode: string; createdAt: string; calledAt: string | null; doctorId: string | null };
  patient: { id: string; patientNo: string; name: string; sex: string; dob: string | null; mobile: string | null; mobileVerifiedNumber?: string | null; allergies?: string | null; riskNote?: string | null };
  notes?: string[];
  duePaise?: number;
  doctorName: string | null;
  timeline?: Timeline;
};
const NO_TIMELINE: Timeline = { area: null, areaSince: null, waitingSince: null, done: [] };

const STATUS_CLASS: Record<string, string> = {
  [VISIT_STATUS.waiting]: 'st-wait',
  [VISIT_STATUS.engaged]: 'st-engaged',
  [VISIT_STATUS.completed]: 'st-done',
  [VISIT_STATUS.cancelled]: 'st-cancel',
};

export function QueuePage({ me }: { me: SessionUser }) {
  const nav = useNavigate();
  const lists = useCoreLists();
  const [date, setDate] = useState('');
  const [msg, setMsg] = useState('');
  // "Mine only" is remembered on this PC (a doctor's own room PC keeps it on)
  const [mine, setMineState] = useState(() => localStorage.getItem('avc.queueMine') === '1');
  const setMine = (on: boolean) => (localStorage.setItem('avc.queueMine', on ? '1' : '0'), setMineState(on));
  const [cancelId, setCancelId] = useState<string | null>(null);
  const sel = useSelected();
  const rules = useRules();
  const alertOn = rules.on('RUL-038', true);
  const q = useQuery({
    queryKey: ['queue', date],
    queryFn: () => api<{ date: string; visits: Row[] }>(`/api/queue${date ? `?date=${date}` : ''}`),
    refetchInterval: 20_000,
  });
  if (lists.data) seedLabels([...lists.data.visitReasons, ...lists.data.visitStatuses, ...lists.data.visitModes]);
  // visits with procedures marked by the optometrist / doctor and not yet billed
  const toBill = useQuery({ queryKey: ['charges-pending'], enabled: canView(me, SECTION.billing), refetchInterval: 20_000, queryFn: () => api<{ pending: { visitId: string; n: number }[] }>('/api/charges/pending') });
  const billCount = (visitId: string) => toBill.data?.pending.find((p) => p.visitId === visitId)?.n ?? 0;
  const status = async (id: string, s: string, reason?: string) => {
    try {
      const was = q.data?.visits.find((r) => r.visit.id === id)?.visit.status;
      await api(`/api/visits/${id}/status`, { body: { status: s, reason } });
      setCancelId(null);
      // RUL-018: a cancelled visit can be taken back for 10 seconds
      if (s === VISIT_STATUS.cancelled && was && rules.on('RUL-018', true))
        offerUndo('Visit cancelled.', async () => {
          await api(`/api/visits/${id}/status`, { body: { status: was } });
          void q.refetch();
        });
      void q.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const rows = (q.data?.visits ?? []).filter((r) => !mine || r.visit.doctorId === me.id || !r.visit.doctorId);
  const count = (s: string) => q.data?.visits.filter((r) => r.visit.status === s).length ?? 0;
  const mayCall = canEdit(me, SECTION.examination) || canEdit(me, SECTION.diagnosisRx) || canEdit(me, SECTION.queue);
  const mayMoveArea = [SECTION.queue, SECTION.registration, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.billing].some((x) => canEdit(me, x));
  // the live timeline shows for patients still in the clinic (a completed visit may still be at billing or the shop)
  const open = (r: Row) => r.visit.status === VISIT_STATUS.waiting || r.visit.status === VISIT_STATUS.engaged || (r.visit.status === VISIT_STATUS.completed && !!r.timeline?.area);
  const mayOpen = canView(me, SECTION.examination) || canView(me, SECTION.diagnosisRx);
  /** Enter on a row opens the case paper (or the patient page); ↑ ↓ move between rows. */
  const rowKeys = (e: React.KeyboardEvent<HTMLTableRowElement>, r: Row) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') nav(mayOpen ? `/visits/${r.visit.id}` : `/patients/${r.patient.id}`);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const rowsEls = Array.from(e.currentTarget.parentElement!.querySelectorAll<HTMLElement>('tr.qrow'));
      rowsEls[rowsEls.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };

  return (
    <div className="card">
      <div className="row between wrap">
        <h2>
          {t('queue')} · {q.data?.date}
        </h2>
        <div className="row">
          <span className="pill st-wait">
            {t('waiting')} {count(VISIT_STATUS.waiting)}
          </span>
          <span className="pill st-engaged">
            {t('withDoctor')} {count(VISIT_STATUS.engaged)}
          </span>
          <span className="pill st-done">
            {t('done')} {count(VISIT_STATUS.completed)}
          </span>
          <ExpectedWait />
          <label className="check">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mine only
          </label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      {msg && <p className="error">{msg}</p>}
      <p className="shortcuts">Tab to a patient · ↑ ↓ next patient · Enter opens the case paper · a click or Tab selects the patient for the F keys</p>
      <table className="data stack-on-phone">
        <thead>
          <tr>
            <th>#</th>
            <th>{t('name')}</th>
            <th>{t('reason')}</th>
            <th>{t('doctor')}</th>
            <th>Status</th>
            <th>Arrived</th>
            <th>Now at</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.visit.id}>
            <tr
              className={`qrow ${STATUS_CLASS[r.visit.status]} ${sel?.visitId === r.visit.id ? 'selected' : ''}`}
              tabIndex={0}
              onKeyDown={(e) => rowKeys(e, r)}
              onFocus={() => setSelected({ patientId: r.patient.id, name: r.patient.name, visitId: r.visit.id })}
              onClick={() => setSelected({ patientId: r.patient.id, name: r.patient.name, visitId: r.visit.id })}
            >
              <td className="big">{r.visit.queueNo}</td>
              <td className="who-cell">
                <strong>{r.patient.name}</strong> <span className="muted">{ageSex(r.patient)}</span>
                {alertOn && (r.patient.allergies || r.patient.riskNote) && (
                  <span className="q-mark alert" title={[r.patient.allergies && `Allergy: ${r.patient.allergies}`, r.patient.riskNote && `High risk: ${r.patient.riskNote}`].filter(Boolean).join(' · ')}>
                    ⚠
                  </span>
                )}
                {!!r.duePaise && (
                  <span className="q-mark due" title={`Unpaid bills: ₹ ${(r.duePaise / 100).toFixed(2)}`}>
                    ₹
                  </span>
                )}
                {!!r.notes?.length && (
                  <span className="q-mark note" title={r.notes.join('\n')}>
                    📝
                  </span>
                )}
                <div className="code">{r.patient.patientNo}</div>
                <MobileCheck compact patientId={r.patient.id} mobile={r.patient.mobile} verifiedNumber={r.patient.mobileVerifiedNumber} canEdit={canEdit(me, SECTION.registration)} />
              </td>
              <td>
                {r.visit.reasons ? r.visit.reasons.split(',').map(labelOf).join(', ') : labelOf(r.visit.reason)}
                <div className="muted">{labelOf(r.visit.mode)}</div>
              </td>
              <td data-label={t('doctor')}>{r.doctorName ?? '—'}</td>
              <td>
                {labelOf(r.visit.status)}
                {billCount(r.visit.id) > 0 && (
                  <div>
                    <span className="print-mark stale" title="Procedures marked by the optometrist or doctor, not billed yet">
                      ₹ {billCount(r.visit.id)} to bill
                    </span>
                  </div>
                )}
              </td>
              <td data-label="Arrived">{new Date(r.visit.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
              <td data-label="Now at">
                {open(r) ? (
                  <>
                    <AreaSelect visitId={r.visit.id} area={(r.timeline ?? NO_TIMELINE).area} canEdit={mayMoveArea} />
                    <div>
                      <WaitBadge arrived={r.visit.createdAt} timeline={r.timeline ?? NO_TIMELINE} active={!date || date === q.data?.date} />
                    </div>
                  </>
                ) : (
                  <span className="muted">{(r.timeline ?? NO_TIMELINE).done.length ? `${(r.timeline ?? NO_TIMELINE).done.length} areas` : ''}</span>
                )}
              </td>
              <td className="actions">
                {mayCall && r.visit.status === VISIT_STATUS.waiting && <button onClick={() => status(r.visit.id, VISIT_STATUS.engaged)}>{t('call')}</button>}
                {(canView(me, SECTION.examination) || canView(me, SECTION.diagnosisRx)) && <button onClick={() => nav(`/visits/${r.visit.id}`)}>{t('caseP')}</button>}
                {mayCall && r.visit.status === VISIT_STATUS.engaged && <button onClick={() => (rules.on('RUL-107', true) && rules.on('RUL-108', true) ? nav(`/visits/${r.visit.id}?fu=complete`) : status(r.visit.id, VISIT_STATUS.completed))} title="Opens the follow-up box first (RUL-108)">{t('complete')}</button>}
                {canEdit(me, SECTION.billing) && <button onClick={() => nav(`/billing/new?patient=${r.patient.id}&visit=${r.visit.id}`)}>{t('bill')}</button>}
                {canEdit(me, SECTION.queue) && r.visit.status === VISIT_STATUS.waiting && (
                  <button
                    className="link"
                    onClick={() => setCancelId(cancelId === r.visit.id ? null : r.visit.id)}
                  >
                    {t('cancel')}
                  </button>
                )}
              </td>
            </tr>
            {cancelId === r.visit.id && (
              <tr className="cancel-row">
                <td colSpan={8}>
                  <CancelBox
                    title={`Why is ${r.patient.name}'s visit cancelled?`}
                    reasons={lists.data?.visitCancelReasons ?? []}
                    onConfirm={(reason) => status(r.visit.id, VISIT_STATUS.cancelled, reason)}
                    onClose={() => setCancelId(null)}
                  />
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">Nobody in the queue yet. Register a patient or add one from their record.</p>}
    </div>
  );
}
