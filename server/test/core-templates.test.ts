import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Section toolbar: copy from a past visit / another patient, case paper templates, visit lock (RUL-014..020). */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const bp = (n: string) => ({ entries: [{ values: [{ field: 'VIS-09', code: 'VIS-09-003', num: n, unit: 'mmHg' }] }] });

let p1 = '';
let v1 = '';
let v2 = '';
beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
  p1 = (await call('POST', '/api/patients', { patient: { name: 'Copy Source', sex: 'M', ageYears: 60, mobile: '9825050505' }, consent: true })).json().patient.id;
  v1 = (await call('POST', '/api/visits', { patientId: p1 })).json().visit.id;
  await call('PUT', `/api/visits/${v1}/sections/VIS-09`, bp('150/90'));
  await call('POST', `/api/visits/${v1}/status`, { status: 'VIS-11-003' });
  await call('POST', `/api/visits/${v1}/status`, { status: 'VIS-11-004' });
  v2 = (await call('POST', '/api/visits', { patientId: p1 })).json().visit.id;
});
afterAll(async () => t.close());

describe('section toolbar', () => {
  it('lists past visits with the section filled, without the open one', async () => {
    const r = (await call('GET', `/api/patients/${p1}/sections/VIS-09/past?except=${v2}`)).json();
    expect(r.visits).toHaveLength(1);
    expect(r.visits[0].visitId).toBe(v1);
    expect(r.visits[0].observations[0]).toMatchObject({ fieldCode: 'VIS-09', valueNum: '150/90' });
  });

  it('saves a template from filled sections and lists it for that section', async () => {
    const bad = await call('POST', '/api/templates', { name: 'Wrong', sections: { 'VIS-09': [{ values: [{ field: 'RX-01', code: 'RX-01-001' }] }] } });
    expect(bad.statusCode).toBe(400);
    const r = await call('POST', '/api/templates', { name: 'Hypertension check', sections: { 'VIS-09': bp('140/90').entries, VIS: [] } });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json().template.sections)).toEqual(['VIS-09']);
    const list = (await call('GET', '/api/templates?section=VIS-09')).json().templates;
    expect(list.map((x: { name: string }) => x.name)).toEqual(['Hypertension check']);
    expect((await call('GET', '/api/templates?section=RX')).json().templates).toHaveLength(0);
    await call('POST', `/api/templates/${list[0].id}/used`, {});
    expect((await call('GET', '/api/templates')).json().templates[0].useCount).toBe(1);
    expect((await call('DELETE', `/api/templates/${list[0].id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/templates')).json().templates).toHaveLength(0);
  });

  it('can switch templates off', async () => {
    await call('PUT', '/api/rules', { values: { 'RUL-016': false } });
    expect((await call('POST', '/api/templates', { name: 'Off', sections: { 'VIS-09': bp('1/1').entries } })).statusCode).toBe(403);
    await call('PUT', '/api/rules', { values: { 'RUL-016': true } });
  });

  it('locks a completed visit after the set hours: changes need a reason', async () => {
    await call('PUT', '/api/rules', { values: { 'RUL-020': 0 } });
    expect((await call('GET', `/api/visits/${v1}`)).json().locked).toBe(false);
    // completed just now: lock after 0 hours means never; set 1 hour and move the completion back
    await call('PUT', '/api/rules', { values: { 'RUL-020': 1 } });
    await t.sql`UPDATE visit SET completed_at = now() - interval '2 hours' WHERE id = ${v1}`;
    expect((await call('GET', `/api/visits/${v1}`)).json().locked).toBe(true);
    expect((await call('PUT', `/api/visits/${v1}/sections/VIS-09`, bp('130/80'))).statusCode).toBe(423);
    const ok = await call('PUT', `/api/visits/${v1}/sections/VIS-09`, { ...bp('130/80'), reason: 'Typing mistake in BP' });
    expect(ok.statusCode).toBe(200);
  });
});
