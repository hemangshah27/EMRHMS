import { beforeAll, describe, expect, it } from 'vitest';
import { buildMasterPack, runGate, matchPrefix, pickCodeColumn, DEFAULT_SOURCE_DIR, type MasterPack } from '../src/index.js';

let pack: MasterPack;
beforeAll(async () => {
  pack = await buildMasterPack(DEFAULT_SOURCE_DIR);
}, 120_000);

const clone = (p: MasterPack): MasterPack => structuredClone(p);

describe('M0 gate on the real masters', () => {
  it('passes: every code in the module index is loaded, and nothing extra', () => {
    const g = runGate(pack);
    expect(g.problems.filter((p) => p.level === 'error')).toEqual([]);
    expect(g.passed).toBe(true);
    expect(g.checkedCodes).toBe(pack.codeMap.length);
  });

  it('reads every module file the index lists', () => {
    const withFiles = pack.modules.filter((m) => m.file).map((m) => m.code);
    const loaded = new Set(pack.sheets.map((s) => s.module));
    expect(withFiles.filter((m) => !loaded.has(m))).toEqual([]);
    expect(withFiles).toContain('OPH');
  });

  it('keeps codes exactly as written', () => {
    expect(pack.options.find((o) => o.optionCode === 'VIS-02-034')?.label).toBe('Eye Strain after Reading,TV,Computer');
    expect(pack.fields.find((f) => f.fieldCode === 'VIS-02')?.owner).toBe('CORE');
  });

  it('is the same version for the same files', async () => {
    const again = await buildMasterPack(DEFAULT_SOURCE_DIR);
    expect(again.version).toBe(pack.version);
  }, 120_000);
});

describe('gate catches problems', () => {
  it('a code in the index that is missing from its sheet', () => {
    const p = clone(pack);
    const s = p.sheets.find((x) => x.module === 'OPH' && x.sheet === 'Master options')!;
    s.rows = s.rows.filter((r) => r.code !== 'VIS-02-034');
    const g = runGate(p);
    expect(g.passed).toBe(false);
    expect(g.problems).toContainEqual(expect.objectContaining({ kind: 'code-not-loaded', code: 'VIS-02-034' }));
  });

  it('a code in a sheet that the index does not know', () => {
    const p = clone(pack);
    const s = p.sheets.find((x) => x.module === 'CORE' && x.sheet === 'Medicine master')!;
    s.rows.push({ rowNo: 99999, code: 'MED-9999', data: { Code: 'MED-9999', Name: 'TEST' } });
    const g = runGate(p);
    expect(g.problems).toContainEqual(expect.objectContaining({ kind: 'code-not-in-index', code: 'MED-9999' }));
  });

  it('the same code twice with different content', () => {
    const p = clone(pack);
    const s = p.sheets.find((x) => x.module === 'CORE' && x.sheet === 'Medicine master')!;
    const first = s.rows[0]!;
    s.rows.push({ ...first, rowNo: 99999, data: { ...first.data, Name: 'DIFFERENT' } });
    expect(runGate(p).problems).toContainEqual(expect.objectContaining({ kind: 'duplicate-code', code: first.code }));
  });

  it('an option tagged with a module that does not exist', () => {
    const p = clone(pack);
    p.options[0]!.module = 'XYZ';
    expect(runGate(p).problems).toContainEqual(expect.objectContaining({ kind: 'unknown-module' }));
  });
});

describe('helpers', () => {
  it('picks the item code over a parent code', () => {
    expect(pickCodeColumn('Naming key', ['Section code', 'Section', 'Field code'])).toBe('Field code');
    expect(pickCodeColumn('Core lists', ['List code', 'List', 'Item code'])).toBe('Item code');
    expect(pickCodeColumn('Schiotz table', ['Scale reading', '5.5 g (mmHg)'])).toBeNull();
    expect(pickCodeColumn('Check these (consents and safet', ['Where', 'What'])).toBe('Where');
  });
  it('matches the longest registered prefix', () => {
    expect(matchPrefix('HR-TY-EARN-01', ['HR', 'HR-TY-EARN', 'HR-TY'])).toBe('HR-TY-EARN');
    expect(matchPrefix('VIS-02-034', ['VI', 'VIS'])).toBe('VIS');
    expect(matchPrefix('VISX-01', ['VIS'])).toBeNull();
  });
});
