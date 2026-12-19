import { describe, expect, it } from 'vitest';
import { describeDays, expandSittings, nextSittingDates, nthWeekdayOf, parseMonthDays, sitsOn, slotsOf, SittingSchema, type Sitting } from '../src/schedule.js';

const base: Sitting = { branchId: null, doctorId: null, pattern: 'weekly', weekdays: [], weeks: [], monthDays: [], dates: [], from: '10:00', to: '13:00' };

describe('doctor sittings', () => {
  it('finds the 2nd and 4th Saturday, and the last one', () => {
    // December 2026: Saturdays are 5, 12, 19, 26
    const s: Sitting = { ...base, pattern: 'nth', weekdays: [6], weeks: [2, 4] };
    expect(expandSittings([s], '2026-12-01', '2026-12-31').map((d) => d.date)).toEqual(['2026-12-12', '2026-12-26']);
    const last: Sitting = { ...base, pattern: 'nth', weekdays: [6], weeks: [5] };
    expect(expandSittings([last], '2026-12-01', '2026-12-31').map((d) => d.date)).toEqual(['2026-12-26']);
    expect(nthWeekdayOf('2026-12-26')).toEqual({ nth: 4, last: true });
    expect(describeDays(s)).toBe('2nd and 4th Saturday of the month');
  });

  it('handles fixed dates of the month, skipping the 31st in short months', () => {
    const s: Sitting = { ...base, pattern: 'monthdays', monthDays: [5, 31] };
    expect(expandSittings([s], '2027-01-01', '2027-03-01').map((d) => d.date)).toEqual(['2027-01-05', '2027-01-31', '2027-02-05']);
    expect(describeDays(s)).toBe('5th and 31st of every month');
    expect(parseMonthDays('20, 5 5 40')).toEqual([5, 20]);
  });

  it('reads weekly days, one-off dates and the valid period', () => {
    const w: Sitting = { ...base, weekdays: [1, 2, 3, 4, 5, 6], validFrom: '2026-12-15' };
    expect(describeDays(w)).toBe('Mon to Sat');
    expect(sitsOn(w, '2026-12-14')).toBe(false); // Monday, before the start
    expect(sitsOn(w, '2026-12-15')).toBe(true);
    expect(sitsOn(w, '2026-12-20')).toBe(false); // Sunday
    const d: Sitting = { ...base, pattern: 'dates', dates: ['2027-01-09'] };
    expect(nextSittingDates([d, { ...base, pattern: 'nth', weekdays: [6], weeks: [2] }], '2026-12-13', 3)).toEqual(['2027-01-09', '2027-02-13', '2027-03-13']);
  });

  it('makes slots and marks the taken ones', () => {
    const slots = slotsOf({ from: '10:00', to: '11:00' }, 15, [{ time: '10:20', minutes: 10 }]);
    expect(slots).toEqual([
      { time: '10:00', free: true },
      { time: '10:15', free: false },
      { time: '10:30', free: true },
      { time: '10:45', free: true },
    ]);
  });

  it('refuses a sitting with no day or the end before the start', () => {
    expect(SittingSchema.safeParse({ ...base, weekdays: [] }).success).toBe(false);
    expect(SittingSchema.safeParse({ ...base, weekdays: [1], from: '13:00', to: '10:00' }).success).toBe(false);
    expect(SittingSchema.safeParse({ ...base, pattern: 'nth', weekdays: [6], weeks: [] }).success).toBe(false);
    expect(SittingSchema.safeParse({ ...base, weekdays: [1] }).success).toBe(true);
  });
});
