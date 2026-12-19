/**
 * M3 patient header strip (HDR-01..11) and visit history (HIS-01..07), built from the record:
 * nothing here is typed by hand. Active diagnoses with their latest grade, the latest value of
 * every trend parameter with its flag and change, pending items, alerts, the last visit, the
 * visit list, the points for the trend table and graphs, and the treatment timeline.
 */
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { DX_RULE_OUT, FOLLOW_UP_DAYS, followUpWindow, followUpWords, ageOn, latestFlags, visitPoints, VISIT_STATUS, type EyeSide, type Flag, type VisitPoints } from '@avc/shared';
import { HttpError } from '../http.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, bill, headerNote, observation, patient, visit } from '../db/schema.js';
import { factsOf } from './assist.js';
import { labelsOf, workupDefs } from './masters.js';

export interface ActiveDx {
  key: string;
  label: string;
  eye: string | null;
  icd: string | null;
  since: string;
  lastSeen: string;
  status: string | null;
  grade: { code: string; label: string; date: string } | null;
  gradeBefore: { label: string; date: string } | null;
}

export interface PatientHistory {
  asOf: string | null;
  diagnoses: ActiveDx[];
  flags: (Flag & { key: string; cleared: { note: string; by: string; at: string } | null })[];
  pending: string[];
  alerts: string[];
  lastVisit: { id: string; date: string; doctor: string | null; diagnoses: string[]; plan: string[] } | null;
  visits: {
    id: string;
    date: string;
    mode: string;
    reason: string | null;
    status: string;
    doctor: string | null;
    complaints: string[];
    diagnoses: string[];
    procedures: string[];
    medicines: { text: string; eye: string | null }[];
    billPaise: number | null;
  }[];
  points: VisitPoints[];
  labels: Record<string, string>;
  /** Status tags for the patient ribbon (RUL-142): diabetic (from history words or a diagnosis) and the last surgery done (SX-02). */
  status: { diabetic: string | null; lastSurgery: { date: string; what: string } | null };
}

const DIABETIC = /diabet|\bt[12]\s?dm\b|\bdm\b|\biddm\b|\bniddm\b|madhumeh|मधुमेह|ડાયાબિટ/i;

const SERO = /\bhiv\b|hbsag|\bhcv\b|hepatitis [bc]|sero.?positive|\brvd\b/i;
const ALERT = /anticoag|warfarin|acitrom|clopidogrel|aspirin|apixaban|rivaroxaban|dabigatran|blood thinner|tamsulosin|alfuzosin|one.?eyed|only (seeing )?eye|pacemaker/i;

export async function patientHistory(db: DbOrTx, patientId: string, orgId: string, opts: { asOfVisit?: string | null; showSero: boolean; today: string }): Promise<PatientHistory> {
  const [p] = await db.select().from(patient).where(and(eq(patient.id, patientId), eq(patient.organisationId, orgId)));
  if (!p) throw new HttpError(404, 'Patient not found');
  let visits = await db
    .select({ v: visit, doctor: appUser.displayName })
    .from(visit)
    .leftJoin(appUser, eq(appUser.id, visit.doctorId))
    .where(and(eq(visit.patientId, p.id), ne(visit.status, VISIT_STATUS.cancelled)))
    .orderBy(asc(visit.visitDate), asc(visit.createdAt));
  let asOf: string | null = null;
  if (opts.asOfVisit) {
    const i = visits.findIndex((x) => x.v.id === opts.asOfVisit);
    if (i >= 0) {
      visits = visits.slice(0, i + 1);
      asOf = visits[i]!.v.visitDate;
    }
  }
  const ids = visits.map((x) => x.v.id);
  const obs = ids.length ? await db.select().from(observation).where(and(inArray(observation.visitId, ids), isNull(observation.cancelledAt))).orderBy(asc(observation.position), asc(observation.performedAt)) : [];
  const labels = await labelsOf(db, [...obs.map((o) => o.valueCode ?? ''), ...visits.flatMap((x) => (x.v.reasons ?? x.v.reason ?? '').split(',')), ...visits.map((x) => x.v.mode)]);
  const lab = (c: string | null | undefined) => (c ? (labels.get(c) ?? c) : '');
  const items = new Map((await workupDefs(db)).flatMap((w) => w.items.map((i) => [i.code, i.text] as const)));
  const bills = ids.length ? await db.select({ visitId: bill.visitId, total: bill.totalPaise, status: bill.status }).from(bill).where(inArray(bill.visitId, ids)) : [];

  const points: VisitPoints[] = [];
  const diagnoses = new Map<string, ActiveDx>();
  const visitRows: PatientHistory['visits'] = [];
  let targetIop: Partial<Record<EyeSide, number>> = {};
  const factsByVisit = new Map<string, Awaited<ReturnType<typeof factsOf>>>();

  for (const { v, doctor } of visits) {
    const mine = obs.filter((o) => o.visitId === v.id);
    const f = await factsOf(db, v, p, mine, labels);
    factsByVisit.set(v.id, f);
    points.push({ visitId: v.id, date: v.visitDate, age: f.age, points: visitPoints(f, (c) => items.get(c) ?? c, lab) });
    for (const w of f.workupValues) if (/^Target IOP/i.test(items.get(w.item) ?? '') && w.num != null) targetIop = w.eye === 'RE' || w.eye === 'LE' ? { ...targetIop, [w.eye]: w.num } : { RE: w.num, LE: w.num };
    for (const d of f.diagnoses) {
      const key = `${d.label.toLowerCase()}|${d.eye ?? ''}`;
      const had = diagnoses.get(key);
      const g = d.grades[0];
      const grade = g ? { code: g.code, label: lab(g.code), date: v.visitDate } : null;
      diagnoses.set(key, {
        key,
        label: d.label,
        eye: d.eye,
        icd: d.icd ?? had?.icd ?? null,
        since: had?.since ?? v.visitDate,
        lastSeen: v.visitDate,
        status: d.status,
        grade: grade ?? had?.grade ?? null,
        gradeBefore: grade && had?.grade && had.grade.code !== grade.code ? { label: had.grade.label, date: had.grade.date } : (had?.gradeBefore ?? null),
      });
    }
    const words = (field: string) => mine.filter((o) => o.fieldCode === field).map((o) => (o.valueCode ? lab(o.valueCode) : (o.valueText ?? ''))).filter(Boolean);
    const b = bills.filter((x) => x.visitId === v.id && x.status !== 'BL-04-004');
    visitRows.push({
      id: v.id,
      date: v.visitDate,
      mode: lab(v.mode),
      reason: v.reasons ? v.reasons.split(',').map(lab).join(', ') : v.reason ? lab(v.reason) : null,
      status: lab(v.status),
      doctor,
      complaints: words('VIS-02'),
      diagnoses: f.diagnoses.filter((d) => d.status !== DX_RULE_OUT).map((d) => `${d.eye ? `${d.eye} ` : ''}${d.label}${d.grades[0] ? ` (${lab(d.grades[0].code)})` : ''}`),
      procedures: [...words('SX-01'), ...words('SX-02')],
      medicines: mine.filter((o) => o.fieldCode === 'RX-01').map((o) => ({ text: o.valueCode ? lab(o.valueCode) : (o.valueText ?? ''), eye: o.eye })),
      billPaise: b.length ? b.reduce((n, x) => n + x.total, 0) : null,
    });
  }

  const notes = await db.select().from(headerNote).where(eq(headerNote.patientId, p.id)).orderBy(asc(headerNote.clearedAt));
  const noteFor = (key: string) => {
    const n = [...notes].reverse().find((x) => x.itemKey === key);
    return n ? { note: n.note, by: n.clearedByName, at: n.clearedAt.toISOString() } : null;
  };

  const flags = latestFlags(points, targetIop).map((f) => {
    const key = `flag:${f.param}:${f.eye ?? ''}:${f.date}`;
    return { ...f, key, cleared: noteFor(key) };
  });

  const active = [...diagnoses.values()].filter((d) => d.status !== DX_RULE_OUT && !noteFor(`dx:${d.key}`));
  active.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));

  // pending items: tests ordered on the latest visit, follow-up due
  const pending: string[] = [];
  const last = visits[visits.length - 1];
  if (last) {
    const f = factsByVisit.get(last.v.id)!;
    const ordered = f.workupTicks.filter((t) => /-I\d+$/.test(t.item)).map((t) => items.get(t.item) ?? t.item);
    if (ordered.length) pending.push(`Tests ordered ${last.v.visitDate}: ${[...new Set(ordered)].join(', ')}`);
    const fu = f.followUp ? FOLLOW_UP_DAYS[f.followUp] : undefined;
    // the follow-up box (RUL-107) gives an exact date (and time): it wins over the ADV-04 interval
    const box = last.v.followUpDate;
    if (box) {
      const t = last.v.followUpTime;
      const pr = (last.v.followUpPrecision ?? 'day') as 'day' | 'week' | 'month';
      const end = followUpWindow(box, pr)[1];
      pending.push(`Follow-up ${pr === 'day' ? `on ${box}${t ? ` at ${t}` : ''}` : followUpWords(box, pr)}${!asOf && end < opts.today ? ' (overdue)' : ''}`);
    } else if (fu) {
      const due = new Date(Date.parse(last.v.visitDate) + fu * 86400000).toISOString().slice(0, 10);
      pending.push(`Follow-up ${lab(f.followUp)} from ${last.v.visitDate}: due ${due}${!asOf && due < opts.today ? ' (overdue)' : ''}`);
    }
    if (f.bag.some((b) => /1st incidence/i.test(b.text))) pending.push('First raised IOP: recheck with applanation (SA-64)');
  }

  // alerts
  const alerts: string[] = [];
  if (p.allergies) alerts.push(`Allergy: ${p.allergies}`);
  const histWords = [...new Set(obs.filter((o) => o.fieldCode.startsWith('HX-')).map((o) => (o.valueCode ? lab(o.valueCode) : (o.valueText ?? ''))))];
  for (const w of histWords) {
    if (ALERT.test(w)) alerts.push(w);
    if (opts.showSero && SERO.test(w)) alerts.push(`${w} (doctor only)`);
  }

  // last visit before the one being looked at
  const before = visits.length >= 2 ? visits[visits.length - 2] : null;
  let lastVisit: PatientHistory['lastVisit'] = null;
  if (before) {
    const row = visitRows.find((r) => r.id === before.v.id)!;
    lastVisit = { id: before.v.id, date: before.v.visitDate, doctor: before.doctor, diagnoses: row.diagnoses, plan: [...row.medicines.map((m) => `${m.eye ? `${m.eye} ` : ''}${m.text}`), ...row.procedures] };
  }

  // status tags: diabetic, last surgery done
  const diabetic = histWords.find((w) => DIABETIC.test(w)) ?? active.find((d) => DIABETIC.test(d.label))?.label ?? null;
  let lastSurgery: PatientHistory['status']['lastSurgery'] = null;
  for (const { v } of visits) {
    const done = obs.filter((o) => o.visitId === v.id && o.fieldCode === 'SX-02').map((o) => `${o.eye ? `${o.eye} ` : ''}${o.valueCode ? lab(o.valueCode) : (o.valueText ?? '')}`.trim());
    if (done.length) lastSurgery = { date: v.visitDate, what: done.join(', ') };
  }

  const usedLabels: Record<string, string> = {};
  for (const [k, v] of labels) usedLabels[k] = v;
  return { asOf, diagnoses: active, flags, pending, alerts, lastVisit, visits: visitRows.reverse(), points, labels: usedLabels, status: { diabetic, lastSurgery } };
}
