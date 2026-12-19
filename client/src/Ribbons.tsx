import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { BILL_STATUS, VISIT_STATUS, ageFrom } from '@avc/shared';
import { api, errorText } from './api';
import { labelOf, useAreas, useRules } from './lists';
import { codeOf, screenOf } from './screens';
import { closePatientTab, groupOf, notePatientTab, setDisplay, tabHue, usePatientTabs } from './theme';
import { useHistory } from './clinical/hooks';

/**
 * The thin ribbons under the top ribbon (Z8 My display, 18 Dec 2026):
 *  - SubRibbon: the sub-pages of the part that is open (front desk, clinical, billing, admin ...), in the page
 *    colour, plus "on this page" jumps to the headings of long screens such as Settings.
 *  - PatientRibbon: on every patient screen (patient page, case paper, history, estimate, bill) a fixed band
 *    with who the patient is, so it stays in view while the page scrolls.
 */

type Link = { to: string; label: string; show: boolean };
type Item = { to: string; label: string; end?: boolean };

type Pt = {
  id: string;
  patientNo: string;
  oldId: string | null;
  name: string;
  nameLocal: string | null;
  sex: string;
  dob: string | null;
  mobile: string | null;
  city: string | null;
  bloodGroup: string | null;
  payerType: string | null;
  allergies: string | null;
  riskNote: string | null;
};
type PtDetail = { patient: Pt; visits?: { id: string; visitDate: string; status: string }[]; bills?: { totalPaise: number; paidPaise: number; status: string }[] };

/** Which patient (and visit) the open screen is about, from the address. */
export function usePatientContext(): { patientId: string | null; visitId: string | null } {
  const { pathname } = useLocation();
  const pm = /^\/patients\/([^/]+)/.exec(pathname);
  const vm = /^\/visits\/([^/]+)/.exec(pathname);
  const bm = /^\/billing\/([^/]+)/.exec(pathname);
  const visitId = vm?.[1] ?? null;
  const billId = bm?.[1] && bm[1] !== 'new' ? bm[1] : null;
  const visit = useQuery({
    queryKey: ['visit', visitId],
    enabled: !!visitId,
    queryFn: () => api<{ patient: { id: string } }>(`/api/visits/${visitId}`),
  });
  const bill = useQuery({
    queryKey: ['bill', billId],
    enabled: !!billId,
    queryFn: () => api<{ patient: { id: string }; bill: { visitId?: string | null } }>(`/api/bills/${billId}`),
  });
  if (pm?.[1] && pm[1] !== 'new') return { patientId: pm[1], visitId: null };
  if (visitId) return { patientId: visit.data?.patient.id ?? null, visitId };
  if (billId) return { patientId: bill.data?.patient.id ?? null, visitId: bill.data?.bill.visitId ?? null };
  return { patientId: null, visitId: null };
}

function itemsFor(code: string, links: Link[], patientId: string | null, visitId: string | null): Item[] {
  const can = (to: string) => links.some((l) => l.to === to && l.show);
  const pt: Item[] = patientId
    ? [
        { to: `/patients/${patientId}`, label: 'Patient page', end: true },
        { to: `/patients/${patientId}/history`, label: 'History and trends' },
      ]
    : [];
  const visit: Item[] = visitId
    ? [
        { to: `/visits/${visitId}`, label: 'Case paper', end: true },
        { to: `/visits/${visitId}/estimate`, label: 'Surgery estimate' },
      ]
    : [];
  const mine: Item[] = [
    { to: '/keys', label: 'My function keys' },
    { to: '/display', label: 'My display and colours' },
  ];
  switch (groupOf(code).id) {
    case 'desk':
      return [
        ...(can('/queue') ? [{ to: '/queue', label: 'Queue' }] : []),
        ...(can('/patients') ? [{ to: '/patients', label: 'Patients and new patient', end: true }] : []),
        ...(can('/appointments') ? [{ to: '/appointments', label: 'Appointments' }] : []),
        ...pt,
      ];
    case 'clinic':
      return [...(can('/queue') ? [{ to: '/queue', label: 'Queue' }] : []), ...pt.slice(0, 1), ...visit, ...pt.slice(1)];
    case 'billing':
      return [
        { to: '/billing', label: 'Bills', end: true },
        { to: patientId ? `/billing/new?patient=${patientId}${visitId ? `&visit=${visitId}` : ''}` : '/billing/new', label: 'New bill' },
        ...pt.slice(0, 1),
        ...(visitId ? visit.slice(0, 1) : []),
      ];
    case 'reports':
      return [{ to: '/reports', label: 'Reports' }];
    case 'admin':
      return [
        ...[
          { to: '/settings', label: 'Settings' },
          { to: '/users', label: 'Users and access' },
          { to: '/masters', label: 'Masters' },
          { to: '/activity', label: 'Activity log' },
          { to: '/backups', label: 'Backups' },
        ].filter((i) => can(i.to)),
        ...mine,
      ];
    default:
      return [{ to: '/', label: 'Home', end: true }, ...mine];
  }
}

/** Headings of the open screen, for "on this page" jumps (long screens only). */
function usePageHeadings(path: string, on: boolean): { el: HTMLElement; text: string }[] {
  const [list, setList] = useState<{ el: HTMLElement; text: string }[]>([]);
  useEffect(() => {
    if (!on) {
      setList([]);
      return;
    }
    const main = document.querySelector('main');
    if (!main) return;
    let timer = 0;
    const scan = () => {
      const found = [...main.querySelectorAll<HTMLElement>('.card > h2, .card > .row > h2, .card > h3:first-child')]
        .filter((h) => !h.closest('.dropdown, .tool-pop, .hdr-dropdown') && h.offsetParent !== null)
        .map((el) => ({ el, text: (el.textContent ?? '').trim().slice(0, 40) }))
        .filter((h) => h.text);
      setList((old) => (old.length === found.length && old.every((o, i) => o.el === found[i]?.el && o.text === found[i]?.text) ? old : found));
    };
    const obs = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(scan, 250);
    });
    obs.observe(main, { childList: true, subtree: true });
    scan();
    return () => {
      obs.disconnect();
      window.clearTimeout(timer);
    };
  }, [path, on]);
  return list.length >= 3 ? list : [];
}

export function SubRibbon({ links }: { links: Link[] }) {
  const { pathname, search } = useLocation();
  const screen = screenOf(pathname);
  const code = screen?.code ?? 'H1';
  const g = groupOf(code);
  const { patientId, visitId } = usePatientContext();
  const items = itemsFor(code, links, patientId, visitId);
  const jumps = usePageHeadings(pathname, ['admin', 'reports', 'home'].includes(g.id));
  return (
    <nav className="sub-ribbon" aria-label={`${g.name}: pages`}>
      <span className="sub-group">{g.name}</span>
      {items.map((i) => (
        <NavLink
          key={i.to}
          to={i.to}
          end={i.end}
          className={({ isActive }) => (isActive && (!i.to.includes('?') || `${pathname}${search}` === i.to) ? 'active' : '')}
        >
          {codeOf(i.to.split('?')[0] ?? '') && <span className="sub-code">{codeOf(i.to.split('?')[0] ?? '')}</span>} {i.label}
        </NavLink>
      ))}
      {jumps.length > 0 && (
        <>
          <span className="sub-sep" aria-hidden />
          <span className="sub-on-page">On this page:</span>
          {jumps.map((j, n) => (
            <button key={n} className="sub-jump" onClick={() => j.el.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              {j.text}
            </button>
          ))}
        </>
      )}
      {screen && (
        <span className="sub-here" title="Screen code from the naming guide">
          {screen.code} · {screen.name}
        </span>
      )}
    </nav>
  );
}

export function PatientRibbon({ patientId, tags, postOpDays }: { patientId: string; tags: boolean; postOpDays: number }) {
  const d = useQuery({ queryKey: ['patient', patientId], queryFn: () => api<PtDetail>(`/api/patients/${patientId}`) });
  const h = useHistory(tags ? patientId : undefined);
  const p = d.data?.patient;
  const loc = useLocation();
  useEffect(() => {
    if (p) notePatientTab({ patientId: p.id, name: p.name, path: `${loc.pathname}${loc.search}` });
  }, [p?.id, p?.name, loc.pathname, loc.search]);
  if (!p) return <div className="pt-ribbon loading muted">Loading patient…</div>;
  const visits = (d.data?.visits ?? []).filter((v) => v.status !== VISIT_STATUS.cancelled && v.status !== VISIT_STATUS.noShow);
  const last = visits.map((v) => v.visitDate).sort().at(-1);
  const due = (d.data?.bills ?? []).filter((b) => b.status !== BILL_STATUS.cancelled).reduce((s, b) => s + Math.max(0, b.totalPaise - b.paidPaise), 0);
  const st = h.data?.status;
  const sx = st?.lastSurgery;
  const daysSince = sx ? Math.floor((Date.now() - new Date(`${sx.date}T00:00:00`).getTime()) / 86_400_000) : null;
  const postOp = sx && daysSince != null && daysSince >= 0 && daysSince <= postOpDays ? sx : null;
  return (
    <div className="pt-ribbon" aria-label="Patient">
      <div className="pt-who">
        <NavLink to={`/patients/${p.id}`} className="pt-name" end>
          {p.name}
        </NavLink>
        {p.nameLocal && <span className="pt-local">{p.nameLocal}</span>}
        <div className="pt-id">
          ID <b>{p.patientNo}</b>
          {p.oldId && <> · old {p.oldId}</>}
        </div>
      </div>
      <div className="pt-facts">
        <span className="pt-age">
          <i>Age / sex</i> {p.dob ? `${ageFrom(p.dob)} y` : '?'} / {p.sex}
        </span>
        <span>
          <i>Mobile</i> {p.mobile ?? '—'}
        </span>
        {p.city && (
          <span>
            <i>City</i> {p.city}
          </span>
        )}
        {p.bloodGroup && (
          <span>
            <i>Blood</i> {p.bloodGroup}
          </span>
        )}
        {p.payerType && (
          <span>
            <i>Payer</i> {labelOf(p.payerType)}
          </span>
        )}
        <span>
          <i>Visits</i> {visits.length}
          {last && <> · last {new Date(last).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</>}
        </span>
        {!tags && due > 0 && (
          <span className="pt-due">
            <i>Due</i> ₹ {(due / 100).toLocaleString('en-IN')}
          </span>
        )}
      </div>
      {tags ? (
        <div className="pt-tags" aria-label="Status">
          {p.allergies && (
            <span className="pt-tag allergy" title={`Allergy: ${p.allergies}`}>
              ⚠ Allergy: {p.allergies}
            </span>
          )}
          {p.riskNote && (
            <span className="pt-tag risk" title={`High risk: ${p.riskNote}`}>
              ▲ High risk: {p.riskNote}
            </span>
          )}
          {st?.diabetic && (
            <span className="pt-tag diabetic" title={`From the record: ${st.diabetic}`}>
              ◆ Diabetic
            </span>
          )}
          {due > 0 && (
            <span className="pt-tag dues" title="Bills not fully paid">
              ₹ Dues {(due / 100).toLocaleString('en-IN')}
            </span>
          )}
          {postOp && (
            <span className="pt-tag postop" title={`${postOp.what} on ${postOp.date}`}>
              ✚ Post-op day {daysSince}: {postOp.what}
            </span>
          )}
        </div>
      ) : (
        (p.allergies || p.riskNote) && (
          <div className="pt-alert" role="alert">
            ⚠ {p.allergies && <>Allergy: {p.allergies}</>}
            {p.allergies && p.riskNote && ' · '}
            {p.riskNote && <>High risk: {p.riskNote}</>}
          </div>
        )
      )}
    </div>
  );
}

/** Open patients as tabs under the ribbons (RUL-151): click to go back where you were; drafts keep unsaved work. */
export function PatientTabs({ current }: { current: string | null }) {
  const tabs = usePatientTabs();
  const nav = useNavigate();
  if (tabs.length < 2 && !(tabs.length === 1 && tabs[0]!.patientId !== current)) return null;
  return (
    <div className="pt-tabs" role="tablist" aria-label="Open patients">
      {tabs.map((t) => (
        <span key={t.patientId} role="tab" aria-selected={t.patientId === current} className={`pt-tab ${t.patientId === current ? 'on' : ''}`} style={{ ['--tab-hue' as string]: String(tabHue(t.patientId)) }}>
          <button className="pt-tab-go" onClick={() => nav(t.path)} title={`Back to ${t.name}`}>
            {t.name}
          </button>
          <button className="pt-tab-x" onClick={() => closePatientTab(t.patientId)} title="Close this tab (nothing is lost)" aria-label={`Close ${t.name}`}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

type QRow = {
  visit: { id: string; queueNo: number; status: string; doctorId: string | null; createdAt: string; reason: string | null; reasons?: string | null; priority?: string | null; priorityNote?: string | null; notPresentAt?: string | null; notPresentCount?: number };
  patient: { id: string; name: string; sex: string; dob: string | null };
  doctorName: string | null;
  timeline?: { area: string | null; areaSince: string | null; waitingSince: string | null; done: string[] };
};

const PRIORITY: Record<string, { mark: string; name: string; rank: number }> = {
  emergency: { mark: '🚨', name: 'Emergency', rank: 0 },
  postop: { mark: '✚', name: 'Post-op', rank: 1 },
  senior: { mark: '👴', name: 'Senior citizen', rank: 2 },
  child: { mark: '🧒', name: 'Child', rank: 3 },
  other: { mark: '▲', name: 'Other reason', rank: 4 },
};

const isWaiting = (r: QRow) => r.visit.status === VISIT_STATUS.waiting || r.visit.status === VISIT_STATUS.engaged;

/** The order of the box: with the doctor, then priority marks, then by number; not present last; seen at the end. */
export function queueOrder(rows: QRow[]): QRow[] {
  const rank = (r: QRow) => [r.visit.status === VISIT_STATUS.engaged ? 0 : 1, r.visit.notPresentAt ? 1 : 0, PRIORITY[r.visit.priority ?? '']?.rank ?? 9, r.visit.queueNo];
  const cmp = (a: QRow, b: QRow) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return 0;
  };
  return [...rows.filter(isWaiting).sort(cmp), ...rows.filter((r) => !isWaiting(r)).sort((a, b) => a.visit.queueNo - b.visit.queueNo)];
}

/** Read the token aloud on this PC (the waiting-room screen joins when token screens are built). */
function announce(no: number, name: string, room: string) {
  try {
    const u = new SpeechSynthesisUtterance(`Token number ${no}. ${name}. Please come to ${room}.`);
    u.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch {
    /* no voice on this PC */
  }
}

/** Today's queue beside the patient screens (RUL-154 / RUL-155): seen dull, waiting bright. */
export function QueueBox({ me, open, mine, current, visitId }: { me: string; open: boolean; mine: boolean; current: string | null; visitId: string | null }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const rules = useRules();
  const areas = useAreas();
  const [msg, setMsg] = useState('');
  const [markFor, setMarkFor] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const q = useQuery({ queryKey: ['queue', ''], queryFn: () => api<{ visits: QRow[] }>('/api/queue'), refetchInterval: 20_000 });
  const all = (q.data?.visits ?? []).filter((r) => r.visit.status !== VISIT_STATUS.cancelled && r.visit.status !== VISIT_STATUS.booked);
  const rows = queueOrder(mine ? all.filter((r) => !r.visit.doctorId || r.visit.doctorId === me) : all);
  const left = rows.filter(isWaiting).length;
  const on = (c: string) => rules.on(c, true);
  const senior = rules.num('RUL-161', 60);
  const child = rules.num('RUL-162', 12);
  const amber = areas.data?.waitAmber ?? 20;
  const red = areas.data?.waitRed ?? 40;
  const areaName = (c: string) => areas.data?.areas.find((a) => a.code === c)?.name ?? c;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['queue'] });
  const run = async (f: () => Promise<unknown>) => {
    setMsg('');
    try {
      await f();
    } catch (e) {
      setMsg(errorText(e));
    }
    refresh();
  };

  /** Next (RUL-156): finish the patient with the doctor (open sections stay as drafts), call the next one and open them. */
  const next = async () => {
    setMsg('');
    const here = rows.find((r) => r.visit.id === visitId);
    try {
      if (here && here.visit.status === VISIT_STATUS.engaged) await api(`/api/visits/${here.visit.id}/status`, { body: { status: VISIT_STATUS.completed } });
      const n = queueOrder(rows.filter((r) => r.visit.id !== visitId)).find((r) => r.visit.status === VISIT_STATUS.waiting && !r.visit.notPresentAt);
      if (!n) {
        setMsg('No one else is waiting.');
        refresh();
        return;
      }
      await api(`/api/visits/${n.visit.id}/status`, { body: { status: VISIT_STATUS.engaged, doctorId: me } });
      if (on('RUL-160')) announce(n.visit.queueNo, n.patient.name, 'the doctor');
      refresh();
      nav(`/visits/${n.visit.id}`);
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  useEffect(() => {
    if (!on('RUL-156')) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault();
        void next();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open)
    return (
      <button className="queue-box folded" onClick={() => setDisplay({ queueBoxOpen: true })} title="Open the queue box">
        Queue <b>{left}</b>
      </button>
    );
  return (
    <aside className="queue-box" aria-label="Queue">
      <div className="qb-head">
        <b>
          Queue ({left} waiting / {rows.length})
        </b>
        <button className="link small" onClick={() => setDisplay({ queueBoxOpen: false })} title="Fold the box to the side">
          ⇥
        </button>
      </div>
      {on('RUL-156') && (
        <button className="qb-next" onClick={() => void next()} title="Finish this patient (unsaved boxes stay as drafts), call the next waiting patient and open their case paper · Ctrl + Alt + →">
          Next patient ▸ <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>→</kbd>
        </button>
      )}
      <label className="check small qb-mine">
        <input type="checkbox" checked={mine} onChange={(e) => setDisplay({ queueMine: e.target.checked })} /> Only my patients
      </label>
      {msg && <div className="error small">{msg}</div>}
      <ol className="qb-list">
        {rows.map((r) => {
          const v = r.visit;
          const seen = !isWaiting(r);
          const withDr = v.status === VISIT_STATUS.engaged;
          const age = r.patient.dob ? ageFrom(r.patient.dob) : null;
          const auto = age != null && age >= senior ? 'senior' : age != null && age < child ? 'child' : null;
          const pr = v.priority ? PRIORITY[v.priority] : null;
          const t = r.timeline;
          const waitFrom = t?.area ? null : (t?.waitingSince ?? v.createdAt);
          const waited = !seen && !withDr && waitFrom ? Math.max(0, Math.floor((now - new Date(waitFrom).getTime()) / 60000)) : null;
          const inArea = !seen && t?.area ? Math.max(0, Math.floor((now - new Date(t.areaSince ?? v.createdAt).getTime()) / 60000)) : null;
          const lastDone = t?.done?.at(-1);
          return (
            <li key={v.id} className={`qb-item ${seen ? 'seen' : 'waiting'} ${withDr ? 'now' : ''} ${r.patient.id === current ? 'here' : ''} ${v.notPresentAt ? 'away' : ''}`}>
              <button
                className="qb-row"
                onClick={() => nav(`/visits/${v.id}`)}
                title={`${r.patient.name}${r.doctorName ? ` · ${r.doctorName}` : ''}${seen ? ' · seen' : withDr ? ' · with the doctor' : ' · waiting'}${pr ? ` · ${pr.name}: ${v.priorityNote ?? ''}` : ''}`}
              >
                <span className="qb-no">{v.queueNo}</span>
                <span className="qb-name">
                  {pr && on('RUL-159') && <span className="qb-pr" title={`${pr.name}: ${v.priorityNote ?? ''}`}>{pr.mark}</span>}
                  {r.patient.name}
                </span>
                <span className="qb-age">
                  {age ?? '?'}/{r.patient.sex}
                </span>
              </button>
              {!seen && (
                <div className="qb-line">
                  {withDr && <span className="qb-tag dr">with doctor</span>}
                  {on('RUL-158') && t?.area && !withDr && (
                    <span className="qb-tag stage" title={`At ${areaName(t.area)} for ${inArea} min`}>
                      {areaName(t.area)} {inArea} min
                    </span>
                  )}
                  {on('RUL-158') && !t?.area && lastDone && !withDr && <span className="qb-tag back">back from {areaName(lastDone)}</span>}
                  {on('RUL-157') && waited != null && (
                    <span className={`qb-wait ${waited >= red ? 'red' : waited >= amber ? 'amber' : ''}`} title={`Waiting ${waited} min (amber after ${amber}, red after ${red}; Settings > Rules RUL-011 / RUL-012)`}>
                      {waited} min
                    </span>
                  )}
                  {v.notPresentAt && <span className="qb-tag away">not present{(v.notPresentCount ?? 0) > 1 ? ` ×${v.notPresentCount}` : ''}</span>}
                  {on('RUL-159') && !pr && auto && (
                    <button className="qb-mini" title={`${PRIORITY[auto]!.name} (${age} y): move up`} onClick={() => void run(() => api(`/api/visits/${v.id}/priority`, { body: { priority: auto, note: `${PRIORITY[auto]!.name}, ${age} y` } }))}>
                      {PRIORITY[auto]!.mark}↑
                    </button>
                  )}
                  <span className="qb-acts">
                    {on('RUL-159') && (
                      <button className="qb-mini" title={pr ? 'Change or clear the priority mark' : 'Move up with a priority mark'} onClick={() => setMarkFor(markFor === v.id ? null : v.id)}>
                        ▲
                      </button>
                    )}
                    {on('RUL-160') && !v.notPresentAt && (
                      <button
                        className="qb-mini call"
                        title="Call: read the token aloud and mark the patient as with the doctor"
                        onClick={() =>
                          void run(async () => {
                            announce(v.queueNo, r.patient.name, 'the doctor');
                            await api(`/api/visits/${v.id}/status`, { body: { status: VISIT_STATUS.engaged, doctorId: me } });
                          })
                        }
                      >
                        📢
                      </button>
                    )}
                    {on('RUL-160') &&
                      (v.notPresentAt ? (
                        <button className="qb-mini" title="Patient is here again: back in their place" onClick={() => void run(() => api(`/api/visits/${v.id}/presence`, { body: { present: true } }))}>
                          here
                        </button>
                      ) : (
                        <button className="qb-mini" title="Not present: move down the list, keep the number" onClick={() => void run(() => api(`/api/visits/${v.id}/presence`, { body: { present: false } }))}>
                          ✗
                        </button>
                      ))}
                  </span>
                </div>
              )}
              {markFor === v.id && <PriorityPick visitId={v.id} current={v.priority ?? null} onDone={() => { setMarkFor(null); refresh(); }} />}
            </li>
          );
        })}
        {!rows.length && <li className="muted small">No patients in the queue today.</li>}
      </ol>
    </aside>
  );
}

function PriorityPick({ visitId, current, onDone }: { visitId: string; current: string | null; onDone: () => void }) {
  const [pick, setPick] = useState<string>(current ?? 'emergency');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const save = async (priority: string | null) => {
    try {
      await api(`/api/visits/${visitId}/priority`, { body: { priority, note: priority ? note || PRIORITY[priority]!.name : null } });
      onDone();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <div className="qb-pick">
      <div className="chips">
        {Object.entries(PRIORITY).map(([k, p]) => (
          <button key={k} className={`qb-mini ${pick === k ? 'on' : ''}`} onClick={() => setPick(k)}>
            {p.mark} {p.name}
          </button>
        ))}
      </div>
      <input placeholder="Reason (kept in the activity log)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save(pick)} />
      <div className="row tight">
        <button className="small primary" onClick={() => void save(pick)}>
          Move up
        </button>
        {current && (
          <button className="small" onClick={() => void save(null)}>
            Clear mark
          </button>
        )}
      </div>
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

/** Small numbers on ribbon items (RUL-150): patients waiting; visits to bill + bills unpaid today. */
export function useBadges(on: boolean, canQueue: boolean, canBill: boolean): Record<string, number> {
  const q = useQuery({ queryKey: ['queue', ''], enabled: on && canQueue, queryFn: () => api<{ visits: QRow[] }>('/api/queue'), refetchInterval: 30_000 });
  const toBill = useQuery({ queryKey: ['charges-pending'], enabled: on && canBill, refetchInterval: 30_000, queryFn: () => api<{ pending: { visitId: string; n: number }[] }>('/api/charges/pending') });
  const bills = useQuery({ queryKey: ['bills', 'today-badge'], enabled: on && canBill, refetchInterval: 60_000, queryFn: () => api<{ bills: { bill: { status: string } }[] }>('/api/bills') });
  if (!on) return {};
  const waiting = (q.data?.visits ?? []).filter((r) => r.visit.status === VISIT_STATUS.waiting).length;
  const unpaid = (bills.data?.bills ?? []).filter((b) => b.bill.status === BILL_STATUS.pending).length;
  return { '/queue': waiting, '/billing': (toBill.data?.pending.length ?? 0) + unpaid };
}
