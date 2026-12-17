import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ageMonthsOn, bmiOf, bmiWords, centileOf, growthAt, vitalExpect, vitalForAge, vitalsOn, type GrowthRow, type VitalNorm } from '../src/vitals.js';

// a slice of the CORE "Growth reference" rows (WHO 2006 boys' length at 0 and 1 month, IAP 2015 boys' height at 10 years)
const growth: GrowthRow[] = [
  { measure: 'HT', sex: 'M', months: 0, chart: 'WHO 2006', p: { 3: 46.3, 10: 47.5, 25: 48.6, 50: 49.9, 75: 51.2, 90: 52.3, 97: 53.4 } },
  { measure: 'HT', sex: 'M', months: 1, chart: 'WHO 2006', p: { 3: 51.1, 10: 52.3, 25: 53.4, 50: 54.7, 75: 56.0, 90: 57.2, 97: 58.4 } },
  { measure: 'HT', sex: 'M', months: 120, chart: 'IAP 2015', p: { 3: 123.6, 10: 128.1, 25: 132.6, 50: 137.2, 75: 141.9, 90: 146.6, 97: 151.4 } },
  { measure: 'BMI', sex: 'M', months: 120, chart: 'IAP 2015', p: { 3: 12.9, 5: 13.2, 10: 13.8, 25: 14.9, 50: 16.4 }, cut23: 18.0, cut27: 20.5 },
];
const norms: VitalNorm[] = [
  { code: 'VIS-09-005', value: 'Pulse', sex: 'Any', from: 0, to: 1, low: 100, high: 205, start: 140, source: '' },
  { code: 'VIS-09-005', value: 'Pulse', sex: 'Any', from: 216, to: 1500, low: 60, high: 100, start: 72, source: '' },
  { code: 'VIS-09-007', value: 'Height', sex: 'F', from: 216, to: 1500, low: 140, high: 175, start: 152, source: '' },
  { code: 'VIS-09-006', value: 'Weight', sex: 'F', from: 216, to: 1500, low: 42, high: 68, start: 55, source: '' },
];
const bands = [
  { code: 'BMB-01', who: 'Adult (18 and over)', band: 'Underweight', from: null, below: 18.5, colour: 'amber' },
  { code: 'BMB-02', who: 'Adult (18 and over)', band: 'Normal', from: 18.5, below: 23, colour: '' },
  { code: 'BMB-03', who: 'Adult (18 and over)', band: 'Overweight', from: 23, below: 25, colour: 'amber' },
  { code: 'BMB-04', who: 'Adult (18 and over)', band: 'Obese', from: 25, below: null, colour: 'red' },
];

describe('vitals by age and sex', () => {
  it('counts whole months', () => {
    expect(ageMonthsOn('2025-03-15', '2026-03-14')).toBe(11);
    expect(ageMonthsOn('2025-03-15', '2026-03-15')).toBe(12);
    expect(ageMonthsOn(null, '2026-03-15')).toBeNull();
  });
  it('starts a newborn boy at the WHO median, not at the top of the box', () => {
    const e = vitalExpect({ code: 'VIS-09-007', months: 0, sex: 'M', growth, norms, step: 0.5 })!;
    expect(e.start).toBe(50);
    expect(e.low).toBe(46.3);
    expect(e.high).toBe(53.4);
  });
  it('uses IAP 2015 from 5 years and interpolates between table ages', () => {
    expect(growthAt(growth, 'HT', 'M', 120)!.chart).toBe('IAP 2015');
    expect(growthAt(growth, 'HT', 'M', 0.5 as number)?.p[50]).toBeCloseTo(52.3, 1);
  });
  it('gives centiles', () => {
    expect(centileOf(137.2, growth[2]!.p)).toBeCloseTo(50, 0);
    expect(centileOf(120, growth[2]!.p)!).toBeLessThan(3);
    expect(centileOf(160, growth[2]!.p)!).toBeGreaterThan(97);
  });
  it('gives adult women their own start height and weight by BMI at the height entered', () => {
    expect(vitalExpect({ code: 'VIS-09-007', months: 400, sex: 'F', growth, norms })!.start).toBe(152);
    const w = vitalExpect({ code: 'VIS-09-006', months: 400, sex: 'F', growth, norms, heightCm: 160 })!;
    expect(w.low).toBeCloseTo(47.4, 1);
    expect(w.high).toBeCloseTo(58.6, 1);
    expect(w.start).toBe(55);
  });
  it('picks the pulse band by age; unknown age reads as adult', () => {
    expect(vitalExpect({ code: 'VIS-09-005', months: 0, sex: null, growth, norms })!.start).toBe(140);
    expect(vitalExpect({ code: 'VIS-09-005', months: null, sex: null, growth, norms })!.start).toBe(72);
  });
  it('works out BMI and names the band', () => {
    expect(bmiOf(70, 170)).toBe(24.2);
    expect(bmiWords(24.2, 400, 'M', growth, bands).text).toBe('Overweight');
    expect(bmiWords(26, 400, 'M', growth, bands).level).toBe('red');
    expect(bmiWords(19, 120, 'M', growth, bands).text).toMatch(/adult-equivalent 23/);
  });
  it('shows vitals by age and the clinic ticks', () => {
    expect(vitalForAge('Under 5', 30)).toBe(true);
    expect(vitalForAge('Under 5', 80)).toBe(false);
    expect(vitalForAge('Under 5', null)).toBe(true);
    const extras = [
      { item: 'XVT-01', code: 'VIS-09-001', name: 'T', kind: 'Number' as const, ages: 'All', onAtStart: true, choices: [], note: '' },
      { item: 'XVT-10', code: 'VIS-09-010', name: 'RR', kind: 'Number' as const, ages: 'All', onAtStart: false, choices: [], note: '' },
    ];
    expect([...vitalsOn(extras, null)]).toEqual(['VIS-09-001']);
    expect([...vitalsOn(extras, ['VIS-09-010'])]).toEqual(['VIS-09-010']);
  });
  it('matches the generated growth list (WHO birth length P50 49.9 boys, IAP 18 y girls P50 157.8)', () => {
    const p = process.env.AVC_GROWTH_JSON;
    if (!p) return;
    const rows = JSON.parse(readFileSync(p, 'utf8')) as GrowthRow[];
    expect(rows.find((r) => r.measure === 'HT' && r.sex === 'M' && r.months === 0)!.p[50]).toBe(49.9);
    expect(rows.find((r) => r.measure === 'HT' && r.sex === 'F' && r.months === 216 && r.chart === 'IAP 2015')!.p[50]).toBe(157.8);
  });
});
