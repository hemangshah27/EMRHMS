/**
 * Organisation setup (Z1, user 17 Dec 2026): branch hours and doctor sittings.
 *
 * A sitting is one repeating rule: who (a branch's own hours, or a doctor), where (branch), when (pattern), and the
 * time. Patterns (CORE "Form lists" SCP, saved as the word below):
 *   weekly     every week on the ticked weekdays (Mon to Sat ...)
 *   nth        the ticked weeks of the month on the ticked weekdays: 2nd and 4th Saturday; 5 = the last one
 *   monthdays  fixed dates of every month: 5th and 20th (a 31st is skipped in shorter months)
 *   dates      one-off dates: 12 Jan, 9 Feb ...
 * Weekdays are 0 = Sunday ... 6 = Saturday (CORE "Form lists" WKD). Dates are clinic-local yyyy-mm-dd.
 * Everything here is pure, so the setup screen preview, the appointment screen and the server agree.
 */
import { z } from 'zod';

export const SITTING_PATTERNS = ['weekly', 'nth', 'monthdays', 'dates'] as const;
export type SittingPattern = (typeof SITTING_PATTERNS)[number];

export interface Sitting {
  id?: string;
  branchId: string | null;
  doctorId: string | null;
  pattern: SittingPattern;
  weekdays: number[];
  /** nth: 1..4, 5 = last of the month */
  weeks: number[];
  monthDays: number[];
  dates: string[];
  /** HH:MM, 24 hours */
  from: string;
  to: string;
  /** Session name (CORE "Form lists" SSN), e.g. Morning */
  session?: string | null;
  slotMinutes?: number | null;
  maxPatients?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  note?: string | null;
}

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time as HH:MM');
const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as yyyy-mm-dd');

export const SittingSchema = z
  .object({
    branchId: z.string().uuid().nullable(),
    doctorId: z.string().uuid().nullable(),
    pattern: z.enum(SITTING_PATTERNS),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    weeks: z.array(z.number().int().min(1).max(5)).max(5).default([]),
    monthDays: z.array(z.number().int().min(1).max(31)).max(31).default([]),
    dates: z.array(YMD).max(400).default([]),
    from: HHMM,
    to: HHMM,
    session: z.string().max(20).nullable().optional(),
    slotMinutes: z.number().int().min(5).max(240).nullable().optional(),
    maxPatients: z.number().int().min(1).max(500).nullable().optional(),
    validFrom: YMD.nullable().optional(),
    validTo: YMD.nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .refine((s) => s.from < s.to, { message: 'The end time must be after the start time', path: ['to'] })
  .refine((s) => (s.pattern === 'weekly' ? s.weekdays.length > 0 : true), { message: 'Tick at least one day', path: ['weekdays'] })
  .refine((s) => (s.pattern === 'nth' ? s.weekdays.length > 0 && s.weeks.length > 0 : true), { message: 'Tick the week (1st, 2nd ... last) and the day', path: ['weeks'] })
  .refine((s) => (s.pattern === 'monthdays' ? s.monthDays.length > 0 : true), { message: 'Give the dates of the month, e.g. 5, 20', path: ['monthDays'] })
  .refine((s) => (s.pattern === 'dates' ? s.dates.length > 0 : true), { message: 'Give at least one date', path: ['dates'] });

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORD = ['', '1st', '2nd', '3rd', '4th', 'last'];

/** yyyy-mm-dd -> parts, read as a calendar date (no time zone). */
function parts(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return { y, m, d };
}
export function weekdayOf(ymd: string): number {
  const { y, m, d } = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function addDays(ymd: string, n: number): string {
  const { y, m, d } = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** Which of its weekday in the month a date is: 1..5, and whether it is the last one. */
export function nthWeekdayOf(ymd: string): { nth: number; last: boolean } {
  const { y, m, d } = parts(ymd);
  return { nth: Math.ceil(d / 7), last: d + 7 > daysInMonth(y, m) };
}

/** Does this sitting fall on this date? */
export function sitsOn(s: Sitting, ymd: string): boolean {
  if (s.validFrom && ymd < s.validFrom) return false;
  if (s.validTo && ymd > s.validTo) return false;
  const wd = weekdayOf(ymd);
  switch (s.pattern) {
    case 'weekly':
      return s.weekdays.includes(wd);
    case 'nth': {
      if (!s.weekdays.includes(wd)) return false;
      const { nth, last } = nthWeekdayOf(ymd);
      return s.weeks.includes(nth) || (last && s.weeks.includes(5));
    }
    case 'monthdays':
      return s.monthDays.includes(parts(ymd).d);
    case 'dates':
      return s.dates.includes(ymd);
  }
}

export type SittingDay = { date: string; sitting: Sitting };

/** Every date from..to (both included, at most 3 years) with the sittings on it, in date then time order. */
export function expandSittings(sittings: Sitting[], from: string, to: string): SittingDay[] {
  const out: SittingDay[] = [];
  let day = from;
  for (let i = 0; day <= to && i < 1100; i++, day = addDays(day, 1)) {
    for (const s of sittings) if (sitsOn(s, day)) out.push({ date: day, sitting: s });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.sitting.from.localeCompare(b.sitting.from));
}

/** The next n dates (from `from`, included) on which any of these sittings falls. */
export function nextSittingDates(sittings: Sitting[], from: string, n = 4, horizonDays = 400): string[] {
  const out: string[] = [];
  let day = from;
  for (let i = 0; i < horizonDays && out.length < n; i++, day = addDays(day, 1)) if (sittings.some((s) => sitsOn(s, day))) out.push(day);
  return out;
}

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const ordinalDay = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;
const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b);

/** "Mon to Sat", "2nd and 4th Saturday", "5th and 20th of every month", "12 Jan 2027, 9 Feb 2027". */
export function describeDays(s: Pick<Sitting, 'pattern' | 'weekdays' | 'weeks' | 'monthDays' | 'dates'>): string {
  const wds = sortNum(s.weekdays);
  switch (s.pattern) {
    case 'weekly': {
      if (wds.length === 7) return 'Every day';
      // a run of 3 or more days in a row reads as "Mon to Sat"
      const run = wds.length >= 3 && wds.every((d, i) => i === 0 || d === wds[i - 1]! + 1);
      return run ? `${WEEKDAY_SHORT[wds[0]!]} to ${WEEKDAY_SHORT[wds[wds.length - 1]!]}` : `Every ${joinAnd(wds.map((d) => WEEKDAY_SHORT[d]!))}`;
    }
    case 'nth':
      return `${joinAnd(sortNum(s.weeks).map((w) => ORD[w]!))} ${joinAnd(wds.map((d) => WEEKDAY_LONG[d]!))} of the month`;
    case 'monthdays':
      return `${joinAnd(sortNum(s.monthDays).map(ordinalDay))} of every month`;
    case 'dates':
      return [...s.dates].sort().map(fmtDay).join(', ');
  }
}

/** "Sat 12 Dec 2026" */
export function fmtDay(ymd: string): string {
  const { y, m, d } = parts(ymd);
  return `${WEEKDAY_SHORT[weekdayOf(ymd)]} ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
}

export function describeSitting(s: Sitting): string {
  return `${describeDays(s)}, ${s.from} to ${s.to}${s.session ? ` (${s.session})` : ''}`;
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export type Slot = { time: string; free: boolean };

/**
 * Appointment slots of one sitting: every slotMinutes from the start until the end, a slot taken when a
 * booking overlaps it. Bookings are { time: HH:MM, minutes }.
 */
export function slotsOf(s: Pick<Sitting, 'from' | 'to'>, slotMinutes: number, booked: { time: string; minutes: number }[]): Slot[] {
  const step = Math.max(5, slotMinutes || 10);
  const out: Slot[] = [];
  for (let m = toMin(s.from); m + step <= toMin(s.to); m += step) {
    const taken = booked.some((b) => {
      const start = toMin(b.time);
      return start < m + step && start + Math.max(1, b.minutes) > m;
    });
    out.push({ time: toHHMM(m), free: !taken });
  }
  return out;
}

/** Is HH:MM inside a sitting (start included, end excluded)? */
export function withinSitting(s: Pick<Sitting, 'from' | 'to'>, hhmm: string): boolean {
  return hhmm >= s.from && hhmm < s.to;
}

/** Parse "5, 20" or "5 20" into month days. */
export function parseMonthDays(text: string): number[] {
  return [...new Set(text.split(/[^0-9]+/).filter(Boolean).map(Number).filter((n) => n >= 1 && n <= 31))].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ setup chain requests */

const opt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const ids = z.array(z.string().uuid()).max(50).default([]);

/** Organisation details (Z1 step 1). Specialties are module codes (OPH, OPT, AYU, PAE; CORE = general). */
export const OrganisationRequest = z.object({
  name: z.string().trim().min(2).max(200),
  legalName: opt(200),
  address: opt(400),
  city: opt(80),
  state: opt(80),
  pin: opt(12),
  phone: opt(40),
  email: opt(120),
  website: opt(120),
  registrationNo: opt(80),
  gstin: opt(20),
  pan: opt(20),
  specialties: z.array(z.string().regex(/^[A-Z]{2,4}$/)).max(20).default([]),
  /** CORE "Form lists" BRM: central = one record for all branches; separate = branch servers with a daily report */
  branchMode: z.enum(['central', 'separate']).default('central'),
  reportEmail: opt(120),
});
export type OrganisationRequest = z.infer<typeof OrganisationRequest>;

export const BranchRequest = z.object({
  name: z.string().trim().min(2).max(200),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, 'Branch code: 2 to 6 letters or digits'),
  address: opt(400),
  city: opt(80),
  phone: opt(40),
  email: opt(120),
  /** true = its own timings (Timings step); false = the same as the main branch */
  ownTimings: z.boolean().default(false),
  active: z.boolean().default(true),
  /** Optional: create this branch's own admin login (sees and changes only this branch). */
  admin: z
    .object({
      username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Username: 3 to 40 small letters, digits, dot, dash'),
      displayName: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(200),
    })
    .nullable()
    .optional(),
});
export type BranchRequest = z.infer<typeof BranchRequest>;

export const DepartmentRequest = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,8}$/, 'Department code: 2 to 8 letters or digits'),
  /** Module whose lists and defaults the department uses (OPH, OPT, AYU, PAE; CORE = general) */
  specialty: z.string().regex(/^[A-Z]{2,4}$/),
  branchIds: ids,
  active: z.boolean().default(true),
});
export type DepartmentRequest = z.infer<typeof DepartmentRequest>;

const LoginPart = z
  .object({
    username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Username: 3 to 40 small letters, digits, dot, dash'),
    password: z.string().min(8).max(200).nullable().optional(),
  })
  .nullable()
  .optional();

export const DoctorRequest = z.object({
  title: opt(20),
  name: z.string().trim().min(2).max(120),
  qualification: opt(200),
  registrationNo: opt(60),
  council: opt(120),
  specialty: z.string().regex(/^[A-Z]{2,4}$/),
  departmentId: z.string().uuid().nullable().optional(),
  branchIds: ids,
  /** CORE "Form lists" DRK code */
  kind: z.string().regex(/^DRK-\d{2}$/),
  phone: opt(40),
  email: opt(120),
  feeRupees: z.number().min(0).max(1_000_000).nullable().optional(),
  followUpFeeRupees: z.number().min(0).max(1_000_000).nullable().optional(),
  slotMinutes: z.number().int().min(5).max(240).nullable().optional(),
  maxPerDay: z.number().int().min(1).max(500).nullable().optional(),
  signatureLine: opt(200),
  active: z.boolean().default(true),
  /** Optional login; without it the doctor is listed for booking and prints but cannot sign in. */
  login: LoginPart,
});
export type DoctorRequest = z.infer<typeof DoctorRequest>;

export const StaffRequest = z.object({
  name: z.string().trim().min(2).max(120),
  /** CORE "Form lists" STD code */
  designation: z.string().regex(/^STD-\d{2}$/),
  departmentId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid(),
  phone: opt(40),
  email: opt(120),
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  active: z.boolean().default(true),
  login: LoginPart,
});
export type StaffRequest = z.infer<typeof StaffRequest>;

/** Replace all sittings of one owner: a branch's hours (doctorId null) or one doctor's sittings. */
export const SittingsRequest = z.object({
  owner: z.union([z.object({ branchId: z.string().uuid() }), z.object({ doctorId: z.string().uuid() })]),
  sittings: z.array(SittingSchema).max(60),
});
export type SittingsRequest = z.infer<typeof SittingsRequest>;
