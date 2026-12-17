import { describe, expect, it } from 'vitest';
import { EYE_STATUS as S, statusAdvice, toggleEyeStatus } from '../src/iol.js';

describe('eye status for biometry', () => {
  it('keeps one lens state but lets the others go together', () => {
    let s = toggleEyeStatus([], S.aphakic);
    s = toggleEyeStatus(s, S.postMyopicLasik);
    s = toggleEyeStatus(s, S.siliconeOil);
    expect(s).toEqual([S.aphakic, S.postMyopicLasik, S.siliconeOil]);
    s = toggleEyeStatus(s, S.pseudophakic);
    expect(s).toEqual([S.postMyopicLasik, S.siliconeOil, S.pseudophakic]);
    expect(toggleEyeStatus(s, S.siliconeOil)).toEqual([S.postMyopicLasik, S.pseudophakic]);
  });
  it('gives advice for every ticked status', () => {
    const a = statusAdvice([S.aphakic, S.postMyopicLasik, S.siliconeOil], 'Contact A-scan');
    expect(a).toHaveLength(3);
    expect(a.join(' ')).toMatch(/Barrett True-K/);
    expect(a.join(' ')).toMatch(/oil velocity/);
    expect(statusAdvice([S.phakic], null)).toEqual([]);
  });
});
