/**
 * Codes the software writes in its own source must also be in the masters (audit 17 Dec 2026), so the
 * printable naming guide, the workbooks and the app never disagree.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_SECTIONS } from '@avc/shared';
import { buildMasterPack, DEFAULT_SOURCE_DIR, type MasterPack } from '../src/index.js';

let pack: MasterPack;
beforeAll(async () => {
  pack = await buildMasterPack(DEFAULT_SOURCE_DIR);
}, 120_000);

const rowsOf = (module: string, sheet: string) => pack.sheets.find((s) => s.module === module && s.sheet === sheet)?.rows ?? [];

describe('app and masters in step', () => {
  it('access tick boxes: CORE "Access sections" holds every ACS code with the same name and module', () => {
    const inMasters = rowsOf('CORE', 'Access sections').map((r) => ({ code: r.code, name: r.data['Section'], module: r.data['Module'] }));
    expect(inMasters).toEqual(ACCESS_SECTIONS.map((s) => ({ code: s.code, name: s.name, module: s.module })));
  });

  it('token lists sit in the CORE workbook (tokens are a CORE feature)', () => {
    expect(rowsOf('CORE', 'Token lists').length).toBeGreaterThan(0);
    expect(pack.sheets.some((s) => s.module === 'TOK')).toBe(false);
  });

  it('every eye case-print section names the module it belongs to', () => {
    const eye = rowsOf('CORE', 'Case print sections').filter((r) => String(r.data['Section key']).startsWith('E-'));
    expect(eye.length).toBeGreaterThan(0);
    expect(eye.every((r) => r.data['Module'] === 'OPH' || r.data['Module'] === 'OPT')).toBe(true);
  });
});
