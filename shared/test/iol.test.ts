import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { biometryAlerts, calculateIol, type BiometryInput } from '../src/iol.js';

/**
 * Reference values: the OPH workbook's "A-scan calculator" sheet with these inputs typed in,
 * recalculated by LibreOffice. The software must give the same numbers as the sheet.
 */
type Case = {
  input: { al: number; k1: number; k2: number; acd: number; aConst: number; target: number; a0: number | null; pacd: number | null };
  exact: (number | string)[];
  table: (number | null)[][];
};
const cases: Case[] = JSON.parse(readFileSync(new URL('./fixtures/ascan-libreoffice.json', import.meta.url), 'utf8'));

describe('IOL formulas match the A-scan calculator sheet', () => {
  cases.forEach((c, n) => {
    it(`case ${n + 1}: AL ${c.input.al} mm, K ${c.input.k1}/${c.input.k2}, A ${c.input.aConst}, target ${c.input.target}`, () => {
      const input: BiometryInput = {
        al: c.input.al,
        k1: c.input.k1,
        k2: c.input.k2,
        acd: c.input.acd,
        aConst: c.input.aConst,
        target: c.input.target,
        haigis: c.input.a0 == null ? null : { a0: c.input.a0, a1: 0.4, a2: 0.1 },
        pacd: c.input.pacd,
      };
      const res = calculateIol(input);
      const order = ['SRKT', 'HOLLADAY1', 'HOFFERQ', 'HAIGIS', 'SRK2'];
      order.forEach((f, i) => {
        const r = res.find((x) => x.formula === f)!;
        const want = c.exact[i];
        if (typeof want === 'number') expect(r.exact).toBeCloseTo(want, 6);
        else expect(r.exact).toBeNull();
      });
      // expected-refraction table: same lens powers and refractions as the sheet
      const srkt = res.find((x) => x.formula === 'SRKT')!;
      expect(srkt.table.map((t) => t.power)).toEqual(c.table.map((row) => row[0]));
      c.table.forEach((row, k) => {
        order.forEach((f, i) => {
          const want = row[i + 1];
          const got = res.find((x) => x.formula === f)!.table[k]?.refraction;
          if (typeof want === 'number') expect(got).toBeCloseTo(want, 6);
        });
      });
    });
  });

  it('refuses numbers outside the value ranges', () => {
    expect(calculateIol({ al: 12, k1: 44, k2: 44, aConst: 118.4, target: 0 })).toEqual([]);
  });

  it('warns about eyes that differ or look unusual', () => {
    const a = biometryAlerts({ al: 23.1, k1: 44, k2: 44.5 }, { al: 23.6, k1: 45.5, k2: 46 });
    expect(a.some((x) => x.includes('Axial lengths differ'))).toBe(true);
    expect(a.some((x) => x.includes('Mean K differs'))).toBe(true);
  });
});
