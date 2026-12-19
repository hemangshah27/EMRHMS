/**
 * Follow-up dates (follow-up box, 17 Dec 2026). A follow-up is an exact day, a rough week or month
 * ("after 15 days", "after 1 month": most patients do not keep an exact date), or a pattern such as the 2nd
 * Saturday of the month. Dates are yyyy-mm-dd, worked out in UTC so the day never slips.
 */

export type FollowUpPrecision = 'day' | 'week' | 'month';
export type ClosedDays = { weekly: number[]; dates: { date: string; note?: string | null }[] };

const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(new Date(D(s).getTime() + n * 86400000));

/** "15 days" / "2 weeks" / "1 month" / "2 years" after a date; None / SOS give null. */
export function intervalDate(from: string, label: string): string | null {
  const m = /^(\d+)\s*(day|week|month|year)s?$/i.exec(label.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const d = D(from);
  const unit = m[2]!.toLowerCase();
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + n);
  else if (unit === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (unit === 'month') d.setUTCMonth(d.getUTCMonth() + n);
  else d.setUTCFullYear(d.getUTCFullYear() + n);
  return iso(d);
}

/** How exact a rough interval is: a few days = that day; weeks and 15 days = that week; months and years = that month. */
export function roughPrecision(label: string): FollowUpPrecision {
  const m = /^(\d+)\s*(day|week|month|year)s?$/i.exec(label.trim());
  if (!m) return 'day';
  const n = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  if (unit === 'day') return n <= 3 ? 'day' : 'week';
  if (unit === 'week') return 'week';
  return 'month';
}

/** The nth weekday of a month (n = 1..4, or -1 for the last); weekday 0 = Sunday. */
export function nthWeekday(year: number, month0: number, n: number, weekday: number): string {
  if (n === -1) {
    const last = new Date(Date.UTC(year, month0 + 1, 0));
    last.setUTCDate(last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7));
    return iso(last);
  }
  const first = new Date(Date.UTC(year, month0, 1));
  first.setUTCDate(1 + ((weekday - first.getUTCDay() + 7) % 7) + 7 * (n - 1));
  return iso(first);
}

/** A pattern "n:weekday" (e.g. "2:6" = 2nd Saturday) in the month of `target`; if that day is before `notBefore`, the next month. */
export function patternDate(pattern: string, target: string, notBefore: string): string | null {
  const m = /^(-1|[1-4]):([0-6])$/.exec(pattern);
  if (!m) return null;
  const t = D(target);
  for (let k = 0; k < 3; k++) {
    const d = nthWeekday(t.getUTCFullYear(), t.getUTCMonth() + k, Number(m[1]), Number(m[2]));
    if (d >= notBefore) return d;
  }
  return null;
}

/** First and last day a rough follow-up covers. */
export function followUpWindow(date: string, precision: FollowUpPrecision): [string, string] {
  if (precision === 'week') return [addDays(date, -3), addDays(date, 3)];
  if (precision === 'month') {
    const d = D(date);
    return [iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))), iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))];
  }
  return [date, date];
}

export function isClosed(date: string, closed: ClosedDays | null | undefined): boolean {
  if (!closed) return false;
  return closed.weekly.includes(D(date).getUTCDay()) || closed.dates.some((x) => x.date === date);
}

/** Move a day off a closed day: to the next open day (dir 1) or the day before (dir -1). */
export function openDay(date: string, closed: ClosedDays | null | undefined, dir: 1 | -1): string {
  let d = date;
  for (let i = 0; i < 31 && isClosed(d, closed); i++) d = addDays(d, dir);
  return d;
}

const fmt = (s: string, o: Intl.DateTimeFormatOptions) => D(s).toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });

/** Words for the patient: "on 12 Jan 2027", "in the week of 9 Jan 2027", "in January 2027". */
export function followUpWords(date: string, precision: FollowUpPrecision): string {
  if (precision === 'month') return `in ${fmt(date, { month: 'long', year: 'numeric' })}`;
  if (precision === 'week') return `in the week of ${fmt(followUpWindow(date, 'week')[0], { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return `on ${fmt(date, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
