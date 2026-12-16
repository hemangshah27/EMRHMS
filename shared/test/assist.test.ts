import { describe, expect, it } from 'vitest';
import { buildFacts, evaluateAssist, matchCondition, parseValueSpec, rangeOf, workupsForDiagnosis, scalesForDiagnosis, followUpOption, latestFlags, visitPoints, type ObsLike, type AssistContext } from '../src/index.js';

let n = 0;
const o = (section: string, field: string, v: Partial<ObsLike> = {}, entry = 'e' + n++): ObsLike => ({ section, fieldCode: field, entryId: entry, eye: null, valueCode: null, valueNum: null, valueText: null, unit: null, ...v });
const LABELS: Record<string, string> = {
  'RF-01-004': 'Final prescription',
  'VIS-02-900': 'Flashes of light',
  'HX-02-001': 'H/O Diabetes',
  'DX-01-500': 'Diabetic retinopathy',
  'DX-02-002': 'Final',
  'GR-01-003': 'Moderate NPDR',
  'VIS-02-901': 'Painful swollen lid',
  'VIS-02-902': 'Fever',
  'AS-03-900': 'Proptosis',
};
const label = (c: string) => LABELS[c] ?? c;
const ctx = (over: Partial<AssistContext> = {}): AssistContext => ({ texts: new Map(), redFlags: [], prev: null, date: '2026-12-16', firstVisit: false, earlierRaisedIop: false, ...over });
const rx = (eye: string, sph: string, cyl?: string, axis?: string, add?: string) => {
  const e = 'rx-' + eye + n++;
  return [o('E-RF', 'RF-01', { valueCode: 'RF-01-004' }, e), o('E-RF', 'RF-02', { eye, valueNum: sph }, e), ...(cyl ? [o('E-RF', 'RF-03', { eye, valueNum: cyl }, e), o('E-RF', 'RF-04', { eye, valueNum: axis ?? '180' }, e)] : []), ...(add ? [o('E-RF', 'RF-05', { eye, valueNum: add }, e)] : [])];
};

describe('smart assist', () => {
  it('SA-02: age 47 with a glasses Rx and no ADD asks for the ADD and holds the glasses print', () => {
    const f = buildFacts({ obs: [...rx('RE', '-1.00'), ...rx('LE', '-1.25')], label, age: 47, sex: 'M' });
    const s = evaluateAssist(f, ctx()).find((x) => x.code === 'SA-02')!;
    expect(s.blocks).toEqual(['glasses']);
    expect(s.actions[0]).toEqual({ kind: 'set-add', values: { RE: 1.5, LE: 1.5 } });
    // with an ADD it goes away
    const g = buildFacts({ obs: [...rx('RE', '-1.00', undefined, undefined, '1.50')], label, age: 47, sex: 'M' });
    expect(evaluateAssist(g, ctx()).some((x) => x.code === 'SA-02')).toBe(false);
  });

  it('SA-05 / SA-06: myopia in a child offers the diagnosis and the child myopia pack', () => {
    const f = buildFacts({ obs: [...rx('RE', '-2.00', '-1.00', '180'), ...rx('LE', '-2.50')], label, age: 10, sex: 'F' });
    const s = evaluateAssist(f, ctx());
    const sa5 = s.find((x) => x.code === 'SA-05' && x.eye === 'RE')!;
    expect(sa5.detail).toContain('-2.50');
    expect(sa5.actions).toContainEqual({ kind: 'add-diagnosis', label: 'Myopia', eye: 'RE' });
    expect(s.some((x) => x.code === 'SA-06')).toBe(true);
    expect(s.find((x) => x.code === 'SA-10')!.detail).toContain('with-the-rule');
  });

  it('SA-24 / SA-64: first raised IOP opens the glaucoma workup and a 2-week recheck', () => {
    const f = buildFacts({ obs: [o('E-IOP', 'IOP-02', { eye: 'LE', valueNum: '26' })], label, age: 55, sex: 'M' });
    const s = evaluateAssist(f, ctx());
    expect(s.find((x) => x.code === 'SA-24')!.eye).toBe('LE');
    expect(s.find((x) => x.code === 'SA-64')!.actions).toContainEqual({ kind: 'open-workup', workup: 'DW-05' });
    expect(evaluateAssist(f, ctx({ earlierRaisedIop: true })).some((x) => x.code === 'SA-64')).toBe(false);
  });

  it('SA-31 holds closing a diabetic visit until the DR grade is recorded; SA-32 sets follow-up by grade', () => {
    const base = [o('HX', 'HX-02', { valueCode: 'HX-02-001' })];
    const s1 = evaluateAssist(buildFacts({ obs: base, label, age: 60, sex: 'M' }), ctx());
    expect(s1.find((x) => x.code === 'SA-31')!.blocks).toEqual(['close']);
    const graded = [...base, o('DX', 'DX-01', { valueCode: 'DX-01-500', eye: 'RE' }, 'dx1'), o('DX', 'GR-01', { valueCode: 'GR-01-003' }, 'dx1')];
    const s2 = evaluateAssist(buildFacts({ obs: graded, label, age: 60, sex: 'M' }), ctx());
    expect(s2.find((x) => x.code === 'SA-31')!.blocks).toEqual([]);
    expect(s2.find((x) => x.code === 'SA-32')!.actions).toEqual([{ kind: 'set-follow-up', option: 'ADV-04-008' }]);
  });

  it('FC-01: flashes hold closing the visit until the periphery check is done', () => {
    const f = buildFacts({ obs: [o('VIS', 'VIS-02', { valueCode: 'VIS-02-900', eye: 'RE' })], label, age: 60, sex: 'F' });
    const fc = evaluateAssist(f, ctx()).find((x) => x.code === 'FC-01')!;
    expect(fc.blocks).toEqual(['close']);
    expect(fc.eye).toBe('RE');
  });

  it('red-flag rules need every part recorded', () => {
    const f = buildFacts({ obs: [o('VIS', 'VIS-02', { valueCode: 'VIS-02-901' }), o('VIS', 'VIS-02', { valueCode: 'VIS-02-902' }), o('E-AS', 'AS-03', { valueCode: 'AS-03-900', eye: 'LE' })], label, age: 30, sex: 'M' });
    expect(matchCondition('Painful swollen lid + fever + reduced eye movements/proptosis', f.bag)).toEqual({ matched: true, eye: 'LE' });
    expect(matchCondition('Painful swollen lid + fever + diplopia', f.bag).matched).toBe(false);
  });
});

describe('workups and values', () => {
  it('picks the workup from the diagnosis words', () => {
    expect(workupsForDiagnosis('Primary open angle glaucoma', 60)).toEqual(['DW-05']);
    expect(workupsForDiagnosis('Angle closure glaucoma', 60)).toEqual(['DW-06']);
    expect(workupsForDiagnosis('Immature senile cataract', 70)).toEqual(['DW-16']);
    expect(workupsForDiagnosis('Myopia', 9)).toEqual(['DW-18']);
    expect(workupsForDiagnosis('Myopia', 30)).toEqual([]);
    expect(scalesForDiagnosis('Diabetic retinopathy', 60, { 'DW-02': 'GR-01, GR-02, SA-32, DW-01' })).toEqual(['GR-01', 'GR-02']);
  });

  it('reads unit, usual range and choices from the item text', () => {
    expect(parseValueSpec('IOP (mmHg; 10-21) with time')).toMatchObject({ name: 'IOP with time', unit: 'mmHg', low: 10, high: 21, perEye: true });
    expect(parseValueSpec('HbA1c (%; under 5.7 normal, 5.7-6.4 prediabetes, 6.5+ diabetes, aim under 7 in diabetes)')).toMatchObject({ unit: '%', high: 5.7, perEye: false });
    expect(parseValueSpec('Centre involved (yes / no)').choices).toEqual(['yes', 'no']);
    expect(parseValueSpec('TBUT (seconds; under 10 abnormal)')).toMatchObject({ low: 10, high: null });
    expect(parseValueSpec('OCT RNFL average (µm; about 80-110)')).toMatchObject({ low: 80, high: 110 });
    expect(rangeOf('90+ normal, under 60 reduced')).toEqual([90, null]);
    expect(followUpOption('First raised IOP: recheck in 1 to 2 weeks')).toBe('ADV-04-004');
  });
});

describe('header flags', () => {
  it('flags raised IOP in red with the change since the last visit', () => {
    const v1 = buildFacts({ obs: [o('E-IOP', 'IOP-02', { eye: 'RE', valueNum: '18' })], label, age: 60, sex: 'M' });
    const v2 = buildFacts({ obs: [o('E-IOP', 'IOP-02', { eye: 'RE', valueNum: '24' })], label, age: 60, sex: 'M' });
    const pts = (f: typeof v1) => visitPoints(f, (c) => c, label);
    const flags = latestFlags([
      { visitId: 'a', date: '2026-06-01', points: pts(v1), age: 60 },
      { visitId: 'b', date: '2026-12-12', points: pts(v2), age: 60 },
    ]);
    expect(flags[0]).toMatchObject({ param: 'TRD-05', eye: 'RE', abnormal: true, change: '+6', direction: 'up', trend: 'worse', date: '2026-12-12' });
  });
});

describe('red-flag wording with slashes', () => {
  it('reads shared tails and phrase endings correctly', async () => {
    const { choicesOf, matchCondition } = await import('../src/assist.js');
    expect(choicesOf('retinal/choroidal necrotizing lesions')).toEqual(['retinal necrotizing lesions', 'choroidal necrotizing lesions']);
    expect(choicesOf('reduced eye movements/proptosis')).toEqual(['reduced eye movements', 'proptosis']);
    // a diabetic retinopathy diagnosis is not "retinal necrotizing lesions"
    expect(matchCondition('retinal/choroidal necrotizing lesions', [{ text: 'Back ground diabetic retinopathy', source: 'diagnosis', eye: 'BE', field: 'DX-01', code: null }]).matched).toBe(false);
  });
});
