/**
 * Codes the software writes in its own source must also be in the masters (audit 17 Dec 2026), so the
 * printable naming guide, the workbooks and the app never disagree.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_SECTIONS, MEDICINE_FORMS, PACK_KINDS, SHORT_FORMS } from '@avc/shared';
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

  it('medicine forms: CORE "Medicine forms" behaves as the medicine line does (shared MEDICINE_FORMS)', () => {
    const inMasters = rowsOf('CORE', 'Medicine forms').map((r) => ({
      code: r.data['Form code'],
      name: r.data['Form'],
      site: r.data['Used in'],
      unit: r.data['Unit (one)'] ? [r.data['Unit (one)'], r.data['Unit (several)']] : null,
      step: Number(r.data['Wheel step']),
      dose: Number(r.data['Usual dose']),
      eye: r.data['Eye box'] === 'Yes',
      food: r.data['Food box'] === 'Yes',
      ready: String(r.data['Ready how often'] ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    }));
    expect(inMasters).toEqual(MEDICINE_FORMS.map((f) => ({ ...f })));
    const options = new Map(pack.options.filter((o) => o.fieldCode === 'RX-03').map((o) => [o.optionCode, o.label]));
    for (const f of MEDICINE_FORMS) expect(options.get(f.code), f.code).toBe(f.name);
  });

  it('dose short forms: the words the How often box reads are the CORE "Dose short forms" words', () => {
    const words = rowsOf('CORE', 'Dose short forms')
      .filter((r) => r.data['Kind'] === 'Word')
      .map((r) => ({ typed: String(r.data['Typed']).split(',').map((x) => x.trim()), meaning: r.data['Meaning'] }));
    expect(words).toEqual(SHORT_FORMS.map((f) => ({ typed: f.typed, meaning: f.meaning })));
  });

  it('tick list topics: every active option of advice, plan / referral and diet sits in exactly one topic', () => {
    const topics = rowsOf('CORE', 'Tick list topics').map((r) => ({ field: String(r.data['Field code']), codes: String(r.data['Option codes']).split(',').map((x) => x.trim()) }));
    for (const field of [...new Set(topics.map((t) => t.field))]) {
      const placed = topics.filter((t) => t.field === field).flatMap((t) => t.codes);
      const active = pack.options.filter((o) => o.fieldCode === field && o.status === 'Active').map((o) => o.optionCode);
      expect(new Set(placed).size, `${field} has an option in two topics`).toBe(placed.length);
      expect([...placed].sort(), field).toEqual([...active].sort());
    }
  });

  it('pack kinds: CORE "Pack kinds" are the kinds the desk quantity works with', () => {
    const kinds = rowsOf('CORE', 'Pack kinds').map((r) => String(r.data['Kind']));
    expect(kinds).toEqual(PACK_KINDS);
  });
});
