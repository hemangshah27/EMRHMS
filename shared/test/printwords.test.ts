import { describe, expect, it } from 'vitest';
import { mergePrintWords, printHeading, printWord, translateDose } from '../src/printwords.js';

describe('print words', () => {
  it('turns common dose lines into Hindi and Gujarati', () => {
    expect(translateDose('1 drop 4 times a day', 'hi')).toBe('1 बूंद दिन में 4 बार');
    expect(translateDose('1 drop 4 times a day', 'gu')).toBe('1 ટીપું દિવસમાં 4 વખત');
    expect(translateDose('1 Tab 2 Times a Day - After Food', 'gu')).toBe('1 ગોળી દિવસમાં 2 વખત જમ્યા પછી');
    expect(translateDose('½ tablet 3 times in a day', 'hi')).toBe('½ गोली दिन में 3 बार');
    expect(translateDose('Every 2 hours', 'hi')).toBe('हर 2 घंटे में');
    expect(translateDose('10 ml three times a day', 'gu')).toBe('10 ml દિવસમાં 3 વખત');
  });
  it('keeps English when a word is not known', () => {
    expect(translateDose('Apply over the lid margin', 'hi')).toBeNull();
    expect(printWord('RX-02-999', 'Apply over the lid margin', 'hi', {}, 'RX-02')).toBe('Apply over the lid margin');
  });
  it('prefers the clinic correction, then the masters draft', () => {
    const drafts = { 'RX-09-001': { hi: 'रोज़', gu: 'રોજ' }, 'H:Advice': { hi: 'सलाह', gu: 'સલાહ' } };
    expect(printWord('RX-09-001', 'Daily', 'gu', drafts)).toBe('રોજ');
    const words = mergePrintWords(drafts, { 'RX-09-001': { gu: 'દરરોજ' } });
    expect(printWord('RX-09-001', 'Daily', 'gu', words)).toBe('દરરોજ');
    expect(printWord('RX-09-001', 'Daily', 'hi', words)).toBe('रोज़');
    expect(printWord('RX-09-001', 'Daily', 'en', words)).toBe('Daily');
    expect(printHeading('Advice', 'hi', words)).toBe('सलाह');
    expect(printHeading('Unknown heading', 'gu', words)).toBe('Unknown heading');
  });
});
