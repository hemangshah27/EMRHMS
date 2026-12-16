import { describe, expect, it } from 'vitest';
import { ACCESS_SECTIONS, ROLE_TEMPLATES, templateGrants, isMasterCode } from '../src/index.js';

describe('access sections and templates', () => {
  it('has unique, permanent-looking codes', () => {
    const codes = ACCESS_SECTIONS.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(isMasterCode(c)).toBe(true);
  });
  it('templates only use known sections, and edit implies view', () => {
    for (const t of ROLE_TEMPLATES) {
      const grants = templateGrants(t);
      expect(grants).toHaveLength(ACCESS_SECTIONS.length);
      for (const g of grants) if (g.edit) expect(g.view).toBe(true);
    }
  });
  it('templates use FAB-ROLE codes from the core masters', () => {
    for (const t of ROLE_TEMPLATES) expect(t.code).toMatch(/^FAB-ROLE-\d{2}$/);
  });
});
