import { describe, expect, it } from 'vitest';
import { courseUnits, defaultPack, rxQty, rupees } from '../src/index.js';

const TAB = 'RX-03-003';
const SYRUP = 'RX-03-004';
const EYE = 'RX-03-001';
const POWDER = 'RX-03-021';
const OINT = 'RX-03-015';
const d = (num: string, code = 'RX-05-001') => ({ num, code });

describe('course units', () => {
  it('counts dose x times a day x days', () => {
    expect(courseUnits({ form: TAB, dose: 1, often: 'bd', duration: d('5') })).toBe(10);
    expect(courseUnits({ form: TAB, often: '1-0-1', duration: d('1', 'RX-05-002') })).toBe(14);
    expect(courseUnits({ form: TAB, often: '½-0-½', duration: d('5') })).toBe(5);
    expect(courseUnits({ form: TAB, often: '2-0-1', duration: d('3') })).toBe(9);
    expect(courseUnits({ form: TAB, dose: 1, often: 'alt', duration: d('10') })).toBe(5);
    expect(courseUnits({ form: TAB, dose: 1, often: 'wk', duration: d('1', 'RX-05-003') })).toBe(5);
    expect(courseUnits({ form: TAB, dose: 2, often: 'stat' })).toBe(2);
    expect(courseUnits({ form: TAB, often: 'sos', duration: d('5') })).toBeNull();
    expect(courseUnits({ form: TAB, often: 'bd', duration: { num: null, code: 'RX-05-004' } })).toBeNull();
    // taper 6,5,4,3,2,1 for 7 days each = 21 x 7 = 147 drops
    expect(courseUnits({ form: EYE, dose: 1, often: '6>1/7d' })).toBe(147);
  });
});

describe('quantity and price', () => {
  it('sells tablets loose from a strip of 10 at Rs 20: 2 tablets = Rs 4', () => {
    const q = rxQty({ form: TAB, dose: 1, often: 'bd', duration: d('1') }, { kind: 'piece', size: 10, pricePaise: 2000, loose: true });
    expect(q).toMatchObject({ qty: 2, unit: 'tablet', ratePaise: 200, amountPaise: 400, text: '2 tablets', pieces: 2, packs: 0 });
  });
  it('rounds up to whole strips when not sold loose', () => {
    const q = rxQty({ form: TAB, dose: 1, often: 'tds', duration: d('5') }, { kind: 'piece', size: 10, pricePaise: 2000, loose: false });
    expect(q).toMatchObject({ qty: 2, unit: 'strip', amountPaise: 4000, text: '2 strips (20 tablets)', packs: 2, pieces: 20 });
  });
  it('gives a whole tablet for half tablets', () => {
    expect(rxQty({ form: TAB, often: '½-½-½', duration: d('1') }, { kind: 'piece', size: 10, pricePaise: 1000, loose: true }).qty).toBe(2);
  });
  it('weighs powder: 7 doses of 3 g from a 21 g tin', () => {
    const tin = { kind: 'gram' as const, size: 21, pricePaise: 21000, doseAmount: 3, packName: 'tin' };
    expect(rxQty({ form: POWDER, dose: 1, often: 'od', duration: d('7') }, { ...tin, loose: false })).toMatchObject({ qty: 1, unit: 'tin', amountPaise: 21000 });
    expect(rxQty({ form: POWDER, dose: 1, often: 'od', duration: d('3') }, { ...tin, loose: true })).toMatchObject({ qty: 9, unit: 'g', amountPaise: 9000, text: '9 g' });
  });
  it('sells syrup by the bottle: 1 tsp tds 10 days = 150 ml = 2 bottles of 100 ml', () => {
    expect(rxQty({ form: SYRUP, dose: 1, often: 'tds', duration: d('10') }, { kind: 'ml', size: 100, pricePaise: 8500 })).toMatchObject({ qty: 2, unit: 'bottle', amountPaise: 17000, text: '2 bottles (200 ml)' });
  });
  it('gives one bottle of eye drops, two for a long course in both eyes', () => {
    expect(rxQty({ form: EYE, dose: 1, often: 'tds', eye: 'RE', duration: d('1', 'RX-05-003') }, { pricePaise: 30000 })).toMatchObject({ qty: 1, amountPaise: 30000 });
    expect(rxQty({ form: EYE, dose: 1, often: 'qid', eye: 'BE', duration: d('1', 'RX-05-003') }, { size: 5, pricePaise: 15000 })).toMatchObject({ qty: 3, amountPaise: 45000 });
    expect(rxQty({ form: OINT, often: 'hs', duration: d('1', 'RX-05-002') }, { pricePaise: 6000 })).toMatchObject({ qty: 1, unit: 'tube', text: '1 tube' });
  });
  it('takes a typed quantity over the worked-out one, and leaves price empty when not set', () => {
    expect(rxQty({ form: TAB, often: 'sos', duration: d('5') }, { kind: 'piece', size: 10, pricePaise: 2000, loose: true }).qty).toBeNull();
    expect(rxQty({ form: TAB, often: 'sos' }, { kind: 'piece', size: 10, pricePaise: 2000, loose: true }, 4)).toMatchObject({ qty: 4, amountPaise: 800 });
    expect(rxQty({ form: TAB, often: 'bd', duration: d('2') }, null)).toMatchObject({ qty: 4, amountPaise: null });
  });
  it('has sensible default packs and rupee text', () => {
    expect(defaultPack(TAB)).toMatchObject({ kind: 'piece', size: 10, packName: 'strip' });
    expect(defaultPack(SYRUP)).toMatchObject({ kind: 'ml', doseAmount: 5 });
    expect(defaultPack(OINT)).toMatchObject({ kind: 'whole', packName: 'tube' });
    expect(rupees(400)).toBe('4');
    expect(rupees(450)).toBe('4.50');
  });
});
