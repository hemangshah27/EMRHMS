import { describe, expect, it } from 'vitest';
import { durationShort, guessForm, isOften, parseDuration, parseOften, rxChecks, rxSentence, taperDays, translateDose, type MedicineContent, type RxCheckLine } from '../src/index.js';

const EYE_DROP = 'RX-03-001';
const TAB = 'RX-03-003';

describe('How often short forms', () => {
  it('reads slots: 111, 1-0-1, 0-0-1, 1111, 010', () => {
    expect(parseOften('111')).toMatchObject({ short: '1-1-1', kind: 'slots', perDay: 3, dose: 1 });
    expect(parseOften('1-0-1')).toMatchObject({ short: '1-0-1', perDay: 2, slots: [1, 0, 1] });
    expect(parseOften('1.0.1')).toMatchObject({ short: '1-0-1' });
    expect(parseOften('0-0-1')).toMatchObject({ perDay: 1, slots: [0, 0, 1] });
    expect(parseOften('1111')).toMatchObject({ short: '1-1-1-1', perDay: 4 });
    expect(parseOften('010')).toMatchObject({ perDay: 1, slots: [0, 1, 0] });
    expect(parseOften('2-0-1')).toMatchObject({ perDay: 2, dose: null });
    expect(parseOften('½-0-½')).toMatchObject({ dose: 0.5, perDay: 2 });
    expect(parseOften('111111')).toMatchObject({ perDay: 6 });
    expect(parseOften('000')).toHaveProperty('error');
  });

  it('reads hours, minutes, times, words and tapers', () => {
    expect(parseOften('1hr')).toMatchObject({ short: '1hr', kind: 'hours', hours: 1, perDay: 16 });
    expect(parseOften('2 hrs')).toMatchObject({ short: '2hr', perDay: 8 });
    expect(parseOften('q4h')).toMatchObject({ short: '4hr', perDay: 4 });
    expect(parseOften('30min')).toMatchObject({ kind: 'hours', perDay: 32 });
    expect(parseOften('6x')).toMatchObject({ short: '6x', perDay: 6 });
    expect(parseOften('x6')).toMatchObject({ short: '6x' });
    expect(parseOften('1x')).toMatchObject({ short: 'od', perDay: 1 });
    expect(parseOften('BD')).toMatchObject({ short: 'bd', perDay: 2 });
    expect(parseOften('tid')).toMatchObject({ short: 'tds', perDay: 3 });
    expect(parseOften('HS')).toMatchObject({ short: 'hs', perDay: 1 });
    expect(parseOften('sos')).toMatchObject({ short: 'sos', perDay: null });
    expect(parseOften('6>1/7d')).toMatchObject({ kind: 'taper', taper: { steps: [6, 5, 4, 3, 2, 1], days: 7 } });
    expect(parseOften('4>1/1w')).toMatchObject({ taper: { steps: [4, 3, 2, 1], days: 7 } });
    expect(parseOften('6,4,2/5d')).toMatchObject({ taper: { steps: [6, 4, 2], days: 5 } });
    expect(taperDays('6>1/7d')).toBe(42);
    expect(parseOften('1>4/7d')).toHaveProperty('error');
    expect(parseOften('banana')).toHaveProperty('error');
    expect(parseOften('')).toBeNull();
    expect(isOften(parseOften('bd'))).toBe(true);
  });
});

describe('For box', () => {
  it('reads days, weeks, months, continue and till next visit', () => {
    expect(parseDuration('5')).toEqual({ num: '5', code: 'RX-05-001' });
    expect(parseDuration('5', 'RX-05-003')).toEqual({ num: '5', code: 'RX-05-003' });
    expect(parseDuration('2w')).toEqual({ num: '2', code: 'RX-05-002' });
    expect(parseDuration('1 month')).toEqual({ num: '1', code: 'RX-05-003' });
    expect(parseDuration('c')).toEqual({ num: null, code: 'RX-05-004' });
    expect(parseDuration('tnv')).toEqual({ num: null, code: 'RX-05-005' });
    expect(parseDuration('0d')).toHaveProperty('error');
    expect(parseDuration('later')).toHaveProperty('error');
    expect(durationShort({ num: '2', code: 'RX-05-002' })).toBe('2w');
  });
});

describe('Sentence', () => {
  it('eye drops are dropped in an eye, tablets are taken with times of day', () => {
    expect(rxSentence({ form: EYE_DROP, often: '111', eye: 'LE', duration: { num: '1', code: 'RX-05-003' } })).toBe('1 drop in left eye 3 times a day for 1 month');
    expect(rxSentence({ form: EYE_DROP, often: '2hr', dose: 1, eye: 'RE' })).toBe('1 drop in right eye every 2 hours (while awake)');
    expect(rxSentence({ form: TAB, often: '1-0-1', duration: { num: '5', code: 'RX-05-001' } })).toBe('1 tablet in the morning and at night for 5 days');
    expect(rxSentence({ form: TAB, often: '2-0-1' })).toBe('2 tablets in the morning, 1 tablet at night');
    expect(rxSentence({ form: TAB, often: '½-0-½' })).toBe('½ tablet in the morning and at night');
    expect(rxSentence({ form: 'RX-03-015', often: 'hs', eye: 'BE' })).toBe('Apply in both eyes at night');
    expect(rxSentence({ form: 'RX-03-004', often: '½-0-½', duration: { num: '5', code: 'RX-05-001' } })).toBe('½ teaspoon in the morning and at night for 5 days');
    expect(rxSentence({ form: 'RX-03-022', often: '2-0-0' })).toBe('2 drops by mouth in the morning');
    expect(rxSentence({ form: 'RX-03-014', often: '4-4-0' })).toBe('4 drops in the morning and in the afternoon');
    expect(rxSentence({ form: EYE_DROP, often: '4>1/7d', eye: 'RE' })).toBe('1 drop in right eye 4 times a day, then 3 times a day, then 2 times a day, then once a day (7 days each step), then stop');
  });

  it('the patient print can turn common lines into Hindi and Gujarati', () => {
    expect(translateDose(rxSentence({ form: EYE_DROP, often: '111', eye: 'BE', duration: { num: '5', code: 'RX-05-001' } }), 'hi')).toBe('1 बूंद दोनों आँखों में दिन में 3 बार 5 दिन तक');
    expect(translateDose(rxSentence({ form: TAB, often: '1-0-1' }), 'gu')).not.toBeNull();
    expect(translateDose(rxSentence({ form: EYE_DROP, often: '2hr', eye: 'LE' }), 'hi')).not.toBeNull();
    expect(translateDose(rxSentence({ form: EYE_DROP, often: '4>1/7d', eye: 'LE' }), 'gu')).not.toBeNull();
    expect(translateDose(rxSentence({ form: 'RX-03-015', often: 'hs', eye: 'BE', duration: { code: 'RX-05-004' } }), 'hi')).not.toBeNull();
  });

  it('guesses the form from the name', () => {
    expect(guessForm('REFRESH TEARS EYE DROP')).toBe(EYE_DROP);
    expect(guessForm('ZAHA EYE OINTMENT')).toBe('RX-03-015');
    expect(guessForm('PANTOCID(40 MG) TAB')).toBe(TAB);
    expect(guessForm('DOMSTAL')).toBeNull();
  });
});

describe('Checks', () => {
  const contents = new Map<string, MedicineContent>(
    [
      { code: 'MCT-001', name: 'Moxifloxacin', group: 'Antibiotic (fluoroquinolone)', site: 'eye', maxPerDay: null, steroid: false, allergyWords: ['quinolone'] },
      { code: 'MCT-002', name: 'Dexamethasone', group: 'Steroid', site: 'eye', maxPerDay: null, steroid: true, allergyWords: [] },
      { code: 'MCT-003', name: 'Latanoprost', group: 'Prostaglandin analogue', site: 'eye', maxPerDay: 1, steroid: false, allergyWords: [] },
      { code: 'MCT-004', name: 'Travoprost', group: 'Prostaglandin analogue', site: 'eye', maxPerDay: 1, steroid: false, allergyWords: [] },
    ].map((c) => [c.code, c]),
  );
  const line = (x: Partial<RxCheckLine>): RxCheckLine => ({ name: 'X', form: EYE_DROP, eye: 'RE', often: 'tds', duration: null, contents: [], ...x });
  const all = () => true;

  it('stops an eye drop without an eye and a short form it cannot read', () => {
    const p = rxChecks([line({ eye: null }), line({ often: 'zz' })], { contents, on: all });
    expect(p.filter((x) => x.level === 'stop').map((x) => x.line)).toEqual([0, 1]);
    expect(rxChecks([line({ eye: null })], { contents, on: (r) => r !== 'RUL-099' })).toEqual([]);
  });

  it('warns on the same content twice, the same group, too often, steroid without end, allergy', () => {
    const p = rxChecks(
      [
        line({ name: 'MOXIQUIN', contents: ['MCT-001'] }),
        line({ name: 'MOXIQUIN DX', contents: ['MCT-001', 'MCT-002'], often: 'qid' }),
        line({ name: 'XALATAN', contents: ['MCT-003'], often: 'bd' }),
        line({ name: 'TRAVATAN', contents: ['MCT-004'], often: 'od' }),
      ],
      { contents, allergies: 'Quinolone, sulfa', on: all },
    );
    const texts = p.map((x) => `${x.rule} ${x.line}`);
    expect(texts).toContain('RUL-098 1');
    expect(texts).toContain('RUL-098 3');
    expect(texts).toContain('RUL-102 2');
    expect(texts).toContain('RUL-101 1');
    expect(texts).toContain('RUL-100 0');
    // a steroid with a taper is fine
    expect(rxChecks([line({ contents: ['MCT-002'], often: '4>1/7d' })], { contents, on: all })).toEqual([]);
    // the same content in different eyes is not a double
    expect(rxChecks([line({ contents: ['MCT-001'], eye: 'RE' }), line({ contents: ['MCT-001'], eye: 'LE' })], { contents, on: all })).toEqual([]);
  });
});
