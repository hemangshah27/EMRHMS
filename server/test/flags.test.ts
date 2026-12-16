import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { clearClinicalMasters } from '../src/clinical/masters.js';

/** Reason for visit (several, shared by every desk) and attention flags with follow-up and resolution. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let optom = '';
const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const login = async (u: string, p: string) => cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: u, password: p } }));
const save = (who: string, visitId: string, key: string, entries: unknown[]) => call(who, 'PUT', `/api/visits/${visitId}/sections/${key}`, { entries });

beforeAll(async () => {
  clearClinicalMasters();
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = await login('admin', SETUP.admin.password);
  await call(admin, 'POST', '/api/users', { username: 'omkar', displayName: 'Om Optom', password: 'optom-pass-1', template: 'FAB-ROLE-12' });
  optom = await login('omkar', 'optom-pass-1');
});
afterAll(async () => t.close());

describe('reason for visit', () => {
  it('takes several reasons at reception and shows the same value after the optometrist changes it', async () => {
    const reg = await call(admin, 'POST', '/api/patients', {
      patient: { name: 'Reason Person', sex: 'F', ageYears: 30, mobile: '9825033333' },
      consent: true,
      startVisit: { reasons: ['VIS-01-001', 'VIS-01-004'] },
    });
    expect(reg.statusCode).toBe(200);
    const v = reg.json().visit;
    expect(v.reason).toBe('VIS-01-001');
    expect(v.reasons).toBe('VIS-01-001,VIS-01-004');
    const got = (await call(optom, 'GET', `/api/visits/${v.id}/reasons`)).json();
    expect(got.codes).toEqual(['VIS-01-001', 'VIS-01-004']);
    expect(got.by).toBeTruthy();
    const put = await call(optom, 'PUT', `/api/visits/${v.id}/reasons`, { reasons: ['VIS-01-004', 'VIS-01-014'] });
    expect(put.statusCode).toBe(200);
    const again = (await call(admin, 'GET', `/api/visits/${v.id}/reasons`)).json();
    expect(again).toMatchObject({ codes: ['VIS-01-004', 'VIS-01-014'], by: 'Om Optom' });
    expect((await call(admin, 'PUT', `/api/visits/${v.id}/reasons`, { reasons: ['HX-02-001'] })).statusCode).toBe(400);
  });
});

describe('attention flags', () => {
  it('lists flags of the switched-on modules and follow-up outcomes', async () => {
    const l = (await call(admin, 'GET', '/api/lists/flags')).json();
    const codes = l.flags.map((f: { code: string }) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['ATN-01', 'ATN-03', 'ATN-08']));
    expect(l.outcomes.map((o: { code: string }) => o.code)).toContain('FUP-02');
  });

  it('suggests ATN-01 for first-time high glasses power, then is raised, followed up and resolved', async () => {
    const reg = (await call(admin, 'POST', '/api/patients', { patient: { name: 'High Power', sex: 'M', ageYears: 22, mobile: '9825044444' }, consent: true, startVisit: { reasons: ['VIS-01-014'] } })).json();
    const v = reg.visit.id;
    const pid = reg.patient.id;
    const rx = [{ values: [{ field: 'RF-01', code: 'RF-01-004' }, { field: 'RF-02', eye: 'RE', num: '-7.00' }, { field: 'RF-02', eye: 'LE', num: '-6.50' }] }];
    expect((await save(optom, v, 'E-RF', rx)).statusCode).toBe(200);
    const a = (await call(admin, 'GET', `/api/visits/${v}/assist`)).json();
    const sa70 = a.suggestions.find((s: { code: string }) => s.code === 'SA-70');
    expect(sa70.actions[0]).toMatchObject({ kind: 'add-flag', code: 'ATN-01' });

    const raised = await call(optom, 'POST', `/api/patients/${pid}/flags`, { code: 'ATN-01', note: sa70.actions[0].note, visitId: v });
    expect(raised.statusCode).toBe(200);
    const flag = raised.json().flag;
    expect(flag).toMatchObject({ code: 'ATN-01', status: 'open', raisedBy: 'Om Optom' });
    expect(flag.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // raising the same kind again adds a note, no second flag
    const twice = (await call(admin, 'POST', `/api/patients/${pid}/flags`, { code: 'ATN-01', note: 'Also check frame fit' })).json();
    expect(twice.existing).toBe(true);
    expect(twice.flag.id).toBe(flag.id);
    // the assist no longer suggests it
    const a2 = (await call(admin, 'GET', `/api/visits/${v}/assist`)).json();
    expect(a2.suggestions.some((s: { code: string }) => s.code === 'SA-70')).toBe(false);

    expect((await call(admin, 'POST', `/api/flags/${flag.id}/notes`, {})).statusCode).toBe(400);
    const n = await call(admin, 'POST', `/api/flags/${flag.id}/notes`, { outcome: 'FUP-02', note: 'Will call tomorrow', dueDate: '2030-01-05' });
    expect(n.statusCode).toBe(200);
    expect(n.json().flag.dueDate).toBe('2030-01-05');
    expect(n.json().flag.notes.at(-1)).toMatchObject({ outcomeLabel: 'Called: no answer', note: 'Will call tomorrow' });

    const report = (await call(admin, 'GET', '/api/reports/flags?code=ATN-01&status=open')).json();
    expect(report.rows.map((r: { id: string }) => r.id)).toContain(flag.id);
    expect(report.rows[0].patient.mobile).toBe('9825044444');
    expect(report.counts['ATN-01'].open).toBe(1);

    expect((await call(admin, 'POST', `/api/flags/${flag.id}/resolve`, { resolution: '' })).statusCode).toBe(400);
    const res = await call(admin, 'POST', `/api/flags/${flag.id}/resolve`, { resolution: 'Glasses made, wearing well' });
    expect(res.json().flag).toMatchObject({ status: 'resolved', resolution: 'Glasses made, wearing well' });
    expect((await call(admin, 'POST', `/api/flags/${flag.id}/notes`, { note: 'late' })).statusCode).toBe(409);
    const resolved = (await call(admin, 'GET', '/api/reports/flags?status=resolved')).json();
    expect(resolved.rows.some((r: { id: string }) => r.id === flag.id)).toBe(true);
    const reopened = await call(admin, 'POST', `/api/flags/${flag.id}/reopen`, {});
    expect(reopened.json().flag.status).toBe('open');
  });

  it('suggests a fever follow-up (CORE) and rejects unknown flags', async () => {
    const reg = (await call(admin, 'POST', '/api/patients', { patient: { name: 'Fever Case', sex: 'F', ageYears: 40, mobile: '9825055555' }, consent: true, startVisit: { reason: 'VIS-01-007' } })).json();
    expect((await save(admin, reg.visit.id, 'HX', [{ values: [{ field: 'HX-02', code: 'HX-02-020' }] }])).statusCode).toBe(200);
    const a = (await call(admin, 'GET', `/api/visits/${reg.visit.id}/assist`)).json();
    expect(a.suggestions.find((s: { code: string }) => s.code === 'SA-72')?.actions[0]).toMatchObject({ kind: 'add-flag', code: 'ATN-08' });
    expect((await call(admin, 'POST', `/api/patients/${reg.patient.id}/flags`, { code: 'ATN-99' })).statusCode).toBe(400);
  });
});

describe('bunch of most used options', () => {
  it('puts the options this clinic uses most first, then fills from the list', async () => {
    const reg = (await call(admin, 'POST', '/api/patients', { patient: { name: 'Bunch Person', sex: 'F', ageYears: 50, mobile: '9825066666' }, consent: true, startVisit: { reason: 'VIS-01-001' } })).json();
    const before = (await call(admin, 'GET', '/api/lists/frequent?field=VIS-02&limit=10')).json().options;
    expect(before).toHaveLength(10);
    const pick = before[9].code as string;
    expect((await save(admin, reg.visit.id, 'VIS', [{ values: [{ field: 'VIS-02', code: pick, eye: 'RE' }] }, { values: [{ field: 'VIS-02', code: pick, eye: 'LE' }] }])).statusCode).toBe(200);
    const after = (await call(admin, 'GET', '/api/lists/frequent?field=VIS-02&limit=10')).json().options;
    expect(after[0]).toMatchObject({ code: pick, count: 2 });
    expect(new Set(after.map((o: { code: string }) => o.code)).size).toBe(10);
    expect((await call(admin, 'GET', '/api/lists/frequent?field=bad')).statusCode).toBe(400);
  });
});

describe('bunch order', () => {
  it('keeps a fixed order per field for the whole clinic', async () => {
    expect((await call(admin, 'GET', '/api/lists/bunch-order')).json().orders).toEqual({});
    const r = await call(optom, 'PUT', '/api/lists/bunch-order', { field: 'INV-01', mode: 'fixed', codes: ['INV-01-003', 'INV-01-001'] });
    expect(r.statusCode).toBe(200);
    const o = (await call(admin, 'GET', '/api/lists/bunch-order')).json().orders['INV-01'];
    expect(o).toMatchObject({ mode: 'fixed', codes: ['INV-01-003', 'INV-01-001'], by: 'Om Optom' });
    expect((await call(admin, 'PUT', '/api/lists/bunch-order', { field: 'INV-01', mode: 'fixed', codes: ['VIS-02-001'] })).statusCode).toBe(400);
  });
});
