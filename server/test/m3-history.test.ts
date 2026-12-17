import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { clearClinicalMasters } from '../src/clinical/masters.js';

/** M3 additions: history quick picks and pins, family members per condition, family check-up advice, occupation. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let optom = '';
const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const login = async (u: string, p: string) => cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: u, password: p } }));
const save = (visitId: string, key: string, entries: unknown[]) => call(admin, 'PUT', `/api/visits/${visitId}/sections/${key}`, { entries });
const dxOption = async (q: string) => (await call(admin, 'GET', `/api/lists/options?field=DX-01&q=${encodeURIComponent(q)}`)).json().options[0].code as string;

beforeAll(async () => {
  clearClinicalMasters();
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = await login('admin', SETUP.admin.password);
  await call(admin, 'POST', '/api/users', { username: 'omkar', displayName: 'Om Optom', password: 'optom-pass-1', template: 'FAB-ROLE-12' });
  optom = await login('omkar', 'optom-pass-1');
});
afterAll(async () => t.close());

describe('history quick picks', () => {
  it('serves the short lists and lets the clinic pin another item', async () => {
    const g = (await call(admin, 'GET', '/api/lists/quick')).json().groups;
    expect(g.find((x: { field: string; group: string }) => x.field === 'HX-02' && x.group === 'Systemic').options).toContain('HX-02-001');
    const r = await call(admin, 'POST', '/api/lists/quick-pin', { field: 'HX-02', code: 'HX-02-054', pin: true });
    expect(r.statusCode).toBe(200);
    expect(r.json().groups.find((x: { pinned: boolean }) => x.pinned).options).toEqual(['HX-02-054']);
    expect((await call(admin, 'POST', '/api/lists/quick-pin', { field: 'HX-02', code: 'HX-03-001', pin: true })).statusCode).toBe(400);
  });

  it('shows the Eye history group only while the eye module is on', async () => {
    const groups = async () => (await call(admin, 'GET', '/api/lists/quick')).json().groups.map((x: { group: string }) => x.group);
    expect(await groups()).toContain('Eye history');
    expect((await call(admin, 'PUT', '/api/masters/modules/OPH', { enabled: false })).statusCode).toBe(200);
    expect(await groups()).not.toContain('Eye history');
    expect(await groups()).toContain('Systemic');
    await call(admin, 'PUT', '/api/masters/modules/OPH', { enabled: true });
    expect(await groups()).toContain('Eye history');
  });
});

describe('family history and family check-up advice', () => {
  it('keeps who has which condition and suggests checks', async () => {
    const reg = (
      await call(admin, 'POST', '/api/patients', {
        patient: { name: 'Family Glaucoma', sex: 'M', ageYears: 52, mobile: '9825011111', occupation: ['OCC-02', 'OCC-05', 'OCV-01'] },
        consent: true,
        startVisit: { reason: 'VIS-01-001' },
      })
    ).json();
    const v = reg.visit.id;
    expect(reg.patient.occupation).toBe('OCC-02,OCC-05,OCV-01');
    // glaucoma in father and brother; diabetes in mother
    const hx = await save(v, 'HX', [
      { values: [{ field: 'HX-02', code: 'HX-02-001' }] },
      { values: [{ field: 'HX-03', code: 'HX-03-003' }, { field: 'HX-04', code: 'HX-04-006' }, { field: 'HX-04', code: 'HX-04-008' }] },
      { values: [{ field: 'HX-03', code: 'HX-03-001' }, { field: 'HX-04', code: 'HX-04-007' }] },
    ]);
    expect(hx.statusCode).toBe(200);
    await save(v, 'DX', [{ values: [{ field: 'DX-01', code: await dxOption('primary open angle glaucoma'), eye: 'BE' }] }]);
    const a = (await call(admin, 'GET', `/api/visits/${v}/assist`)).json();
    const sa67 = a.suggestions.find((s: { code: string }) => s.code === 'SA-67');
    expect(sa67.detail).toMatch(/same: F, Bro\./);
    expect(sa67.actions[0]).toMatchObject({ kind: 'add-advice' });
    expect(a.suggestions.some((s: { code: string }) => s.code === 'SA-68')).toBe(true);
    expect(a.suggestions.some((s: { code: string }) => s.code === 'SA-27')).toBe(true);
  });
});

describe('occupation', () => {
  it('is one shared value that the optometrist can add to, with who set it', async () => {
    const reg = (await call(admin, 'POST', '/api/patients', { patient: { name: 'Occ Person', sex: 'F', ageYears: 35, mobile: '9825022222' }, consent: true, startVisit: { reason: 'VIS-01-001' } })).json();
    const id = reg.patient.id;
    expect((await call(optom, 'GET', `/api/patients/${id}/occupation`)).json().codes).toEqual([]);
    const put = await call(optom, 'PUT', `/api/patients/${id}/occupation`, { codes: ['OCC-05', 'OCV-03', 'OCV-02'] });
    expect(put.statusCode).toBe(200);
    expect(put.json().by).toBe('Om Optom');
    expect((await call(optom, 'PUT', `/api/patients/${id}/occupation`, { codes: ['OCC-99'] })).statusCode).toBe(400);
    const own = (await call(admin, 'POST', '/api/lists/occupations', { label: 'Salt pan worker' })).json();
    expect(own.occupation.code).toBe('OCC-L01');
    expect((await call(admin, 'POST', '/api/lists/occupations', { label: 'salt pan worker' })).json().occupation.code).toBe('OCC-L01');
    // report: counted under each occupation
    const r = (await call(admin, 'GET', '/api/reports/occupation')).json();
    expect(r.counts.find((c: { code: string }) => c.code === 'OCC-05').count).toBe(2);
    expect(r.counts.find((c: { code: string }) => c.code === 'OCC-02').count).toBe(1);
    const teachers = (await call(admin, 'GET', '/api/reports/occupation?occupation=OCC-02')).json();
    expect(teachers.patients.map((p: { name: string }) => p.name)).toEqual(['Family Glaucoma']);
    const glaucoma = (await call(admin, 'GET', '/api/reports/occupation?dx=glaucoma')).json();
    expect(glaucoma.patients.length).toBe(1);
  });
});
