import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { expandSittings, nextSittingDates, weekdayOf, type Sitting } from '@avc/shared';
import type { DbOrTx } from '../db/index.js';
import { appUser, branch, doctorProfile, sitting } from '../db/schema.js';
import { getSetting } from '../routes/settings.js';
import { ruleValues } from '../routes/rules.js';

/**
 * Branch hours and doctor sittings (Z1 Timings) for appointments, the follow-up box and the month calendar.
 * The rules are in shared/src/schedule.ts; this file reads them from the database.
 */

type SittingRow = typeof sitting.$inferSelect;

export function toSitting(r: SittingRow): Sitting & { id: string } {
  return {
    id: r.id,
    branchId: r.branchId,
    doctorId: r.doctorId,
    pattern: r.pattern as Sitting['pattern'],
    weekdays: r.weekdays,
    weeks: r.weeks,
    monthDays: r.monthDays,
    dates: r.dates,
    from: r.fromTime,
    to: r.toTime,
    session: r.session,
    slotMinutes: r.slotMinutes,
    maxPatients: r.maxPatients,
    validFrom: r.validFrom,
    validTo: r.validTo,
    note: r.note,
  };
}

/** Closed days kept by the follow-up box (app_setting 'closed-days', core thread): weekly offs and dates. */
type ClosedDays = { weekly?: number[]; dates?: { date: string; note?: string | null }[] };
export async function closedDaySet(db: DbOrTx): Promise<(ymd: string) => boolean> {
  const c = (await getSetting<ClosedDays>(db, 'closed-days')) ?? {};
  const weekly = new Set(c.weekly ?? []);
  const dates = new Set((c.dates ?? []).map((d) => d.date));
  return (ymd) => weekly.has(weekdayOf(ymd)) || dates.has(ymd);
}

/** The main branch: the first one made. Branches without their own timings use its hours. */
export async function mainBranchId(db: DbOrTx, organisationId: string): Promise<string | null> {
  const [b] = await db.select({ id: branch.id }).from(branch).where(eq(branch.organisationId, organisationId)).orderBy(asc(branch.createdAt)).limit(1);
  return b?.id ?? null;
}

/** A branch's opening hours (its own, or the main branch's when it has none of its own). */
export async function branchHours(db: DbOrTx, organisationId: string, branchId: string): Promise<Sitting[]> {
  const [b] = await db.select().from(branch).where(eq(branch.id, branchId));
  const main = await mainBranchId(db, organisationId);
  const source = b?.ownTimings || !main ? branchId : main;
  const rows = await db
    .select()
    .from(sitting)
    .where(and(eq(sitting.branchId, source), isNull(sitting.doctorId)))
    .orderBy(asc(sitting.rowNo));
  return rows.map(toSitting);
}

export type DoctorDay = {
  date: string;
  doctorId: string;
  doctorName: string;
  /** DRK code: full-time, part-time, visiting ... */
  kind: string;
  specialty: string;
  branchId: string | null;
  from: string;
  to: string;
  session: string | null;
  slotMinutes: number;
  maxPatients: number | null;
  note: string | null;
};

/**
 * Each date a doctor (or every doctor) sits between from and to, with the times. A sitting with no branch counts
 * for every branch. Closed days are left out. For the follow-up box: doctorDays(db, { doctorId, from, to }).
 */
export async function doctorDays(
  db: DbOrTx,
  q: { doctorId?: string | null; branchId?: string | null; from: string; to: string; includeClosed?: boolean },
): Promise<DoctorDay[]> {
  const rows = await db
    .select({ s: sitting, name: appUser.displayName, kind: doctorProfile.kind, specialty: doctorProfile.specialty, slot: doctorProfile.slotMinutes, title: doctorProfile.title })
    .from(sitting)
    .innerJoin(appUser, eq(appUser.id, sitting.doctorId))
    .leftJoin(doctorProfile, eq(doctorProfile.userId, sitting.doctorId))
    .where(and(eq(appUser.active, true), q.doctorId ? eq(sitting.doctorId, q.doctorId) : undefined))
    .orderBy(asc(sitting.rowNo));
  const closed = q.includeClosed ? () => false : await closedDaySet(db);
  const defaultSlot = (await ruleValues(db)).num('RUL-136', 10);
  const meta = new Map(rows.map((r) => [r.s.id, r]));
  const list = rows.map((r) => toSitting(r.s)).filter((s) => !q.branchId || !s.branchId || s.branchId === q.branchId);
  return expandSittings(list, q.from, q.to)
    .filter((d) => !closed(d.date))
    .map(({ date, sitting: s }) => {
      const m = meta.get(s.id!)!;
      return {
        date,
        doctorId: s.doctorId!,
        doctorName: m.name,
        kind: m.kind ?? 'DRK-01',
        specialty: m.specialty ?? 'CORE',
        branchId: s.branchId,
        from: s.from,
        to: s.to,
        session: s.session ?? null,
        slotMinutes: s.slotMinutes ?? m.slot ?? defaultSlot,
        maxPatients: s.maxPatients ?? null,
        note: s.note ?? null,
      };
    });
}

/** The doctor's next sitting dates from a date on (for "next visit of the visiting doctor"). */
export async function nextDoctorDates(db: DbOrTx, doctorId: string, from: string, n = 4): Promise<string[]> {
  const rows = await db.select().from(sitting).where(eq(sitting.doctorId, doctorId));
  const closed = await closedDaySet(db);
  return nextSittingDates(rows.map(toSitting), from, n * 3).filter((d) => !closed(d)).slice(0, n);
}

/** Doctors who have any sitting at all (the others are not checked against a timetable). */
export async function doctorsWithSittings(db: DbOrTx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.selectDistinct({ id: sitting.doctorId }).from(sitting).where(inArray(sitting.doctorId, ids));
  return new Set(rows.map((r) => r.id!));
}
