import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { clearClinicalMasters } from '../src/clinical/masters.js';

/** M3 eye clinical assist: suggestions, forced checks, workups, grades, ICD-10 from masters, header and history. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let optom = '';
let reception = '';

const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const login = async (username: string, password: string) => cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } }));
const newVisit = async (name: string, age: number, sex = 'M') => {
  const r = await call(reception, 'POST', '/api/patients', { patient: { name, sex, ageYears: age, mobile: '98250' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0') }, consent: true, startVisit: { reason: 'VIS-01-001' } });
  expect(r.statusCode).toBe(200);
  return { visitId: r.json().visit.id as string, patientId: r.json().patient.id as string, visit: r.json().visit };
};
const save = (cookie: string, visitId: string, key: string, entries: unknown[]) => call(cookie, 'PUT', `/api/visits/${visitId}/sections/${key}`, { entries });
const assist = async (visitId: string) => (await call(admin, 'GET', `/api/visits/${visitId}/assist`)).json();
const dxOption = async (q: string) => (await call(admin, 'GET', `/api/lists/options?field=DX-01&q=${encodeURIComponent(q)}`)).json().options[0].code as string;

beforeAll(async () => {
  clearClinicalMasters();
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = await login('admin', SETUP.admin.password);
  await call(admin, 'POST', '/api/users', { username: 'omkar', displayName: 'Om Optom', password: 'optom-pass-1', template: 'FAB-ROLE-12' });
  await call(admin, 'POST', '/api/users', { username: 'reena', displayName: 'Reena', password: 'reception-1', template: 'FAB-ROLE-07' });
  optom = await login('omkar', 'optom-pass-1');
  reception = await login('reena', 'reception-1');
});
afterAll(async () => t.close());

describe('one doctor in the clinic', () => {
  it('is the doctor of a new visit without anyone picking the name', async () => {
    const { visit } = await newVisit('Single Doctor', 30);
    const me = (await call(admin, 'GET', '/api/auth/me')).json().user;
    expect(visit.doctorId).toBe(me.id);
  });
});

describe('ICD-10 from the masters', () => {
  it('serves the eye list and checks saved codes against it', async () => {
    const r = (await call(admin, 'GET', '/api/lists/icd10')).json();
    expect(r.codes.length).toBeGreaterThan(300);
    expect(r.codes.find((c: { code: string }) => c.code === 'H25.0').title).toMatch(/senile/i);
    expect(r.rules.length).toBeGreaterThan(50);
    const { visitId } = await newVisit('Icd Test', 70);
    const dx = await dxOption('immature senile');
    expect((await save(admin, visitId, 'DX', [{ values: [{ field: 'DX-01', code: dx, eye: 'RE' }, { field: 'ICD-10', text: 'H25.0' }] }])).statusCode).toBe(200);
    expect((await save(admin, visitId, 'DX', [{ values: [{ field: 'DX-01', code: dx, eye: 'RE' }, { field: 'ICD-10', text: 'Z99.9' }] }])).statusCode).toBe(400);
  });
});

describe('ADD at 40 or over (SA-02)', () => {
  it('holds the glasses Rx until the doctor confirms; the optometrist cannot decide', async () => {
    const { visitId } = await newVisit('Near Need', 47);
    const rx = [{ values: [{ field: 'RF-01', code: 'RF-01-004' }, { field: 'RF-02', eye: 'RE', num: '-1.00' }, { field: 'RF-02', eye: 'LE', num: '-1.25' }] }];
    expect((await save(optom, visitId, 'E-RF', rx)).statusCode).toBe(200);
    const a = await assist(visitId);
    const sa2 = a.suggestions.find((s: { code: string }) => s.code === 'SA-02');
    expect(sa2.clue).toMatch(/Age 47/);
    expect(a.blockers.glasses.length).toBe(1);
    expect((await call(optom, 'POST', `/api/visits/${visitId}/assist/decide`, { key: sa2.key, decision: 'confirmed' })).statusCode).toBe(403);
    expect((await call(admin, 'POST', `/api/visits/${visitId}/assist/decide`, { key: sa2.key, decision: 'dismissed', note: 'Uses separate reading glasses' })).statusCode).toBe(200);
    expect((await assist(visitId)).blockers.glasses.length).toBe(0);
  });
});

describe('diabetic visit (SA-31, SA-32, DW-02, GR-01)', () => {
  let visitId = '';
  let patientId = '';
  it('cannot be closed until the DR grade is recorded', async () => {
    ({ visitId, patientId } = await newVisit('Sugar Patel', 58));
    expect((await save(admin, visitId, 'HX', [{ values: [{ field: 'HX-02', code: 'HX-02-001' }] }])).statusCode).toBe(200);
    await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-003' });
    const r = await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-004' });
    expect(r.statusCode).toBe(409);
    expect(JSON.stringify(r.json())).toMatch(/SA-31/);
  });

  it('a graded diagnosis opens its workup and sets the follow-up suggestion', async () => {
    const dx = await dxOption('diabetic retinopathy');
    expect((await save(admin, visitId, 'DX', [{ values: [{ field: 'DX-01', code: dx, eye: 'BE' }, { field: 'GR-01', code: 'GR-01-003' }] }])).statusCode).toBe(200);
    const a = await assist(visitId);
    expect(a.blockers.close).toEqual([]);
    expect(a.workups.map((w: { code: string }) => w.code)).toContain('DW-02');
    expect(a.suggestions.find((s: { code: string }) => s.code === 'SA-32').actions).toEqual([{ kind: 'set-follow-up', option: 'ADV-04-008' }]);
    // workup values are saved with unit; the server only accepts workup fields
    expect((await save(admin, visitId, 'E-DW', [{ values: [{ field: 'DW-02', code: 'DW-02-V01', eye: 'RE', num: '342', unit: 'µm' }, { field: 'DW-02', code: 'DW-02-G03' }, { field: 'DW-02', text: 'Asked about pregnancy' }] }])).statusCode).toBe(200);
    expect((await save(admin, visitId, 'E-DW', [{ values: [{ field: 'VA-01', code: 'VA-01-001' }] }])).statusCode).toBe(400);
    expect((await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-004' })).statusCode).toBe(200);
  });

  it('shows the grade and the abnormal OCT value in the header, with change at the next visit', async () => {
    const v2 = (await call(reception, 'POST', '/api/visits', { patientId })).json().visit.id;
    const dx = await dxOption('diabetic retinopathy');
    await save(admin, v2, 'DX', [{ values: [{ field: 'DX-01', code: dx, eye: 'BE' }, { field: 'GR-01', code: 'GR-01-004' }] }]);
    await save(admin, v2, 'E-DW', [{ values: [{ field: 'DW-02', code: 'DW-02-V01', eye: 'RE', num: '410', unit: 'µm' }] }]);
    const h = (await call(admin, 'GET', `/api/patients/${patientId}/history?visit=${v2}`)).json();
    const d = h.diagnoses.find((x: { label: string }) => /diabetic/i.test(x.label));
    expect(d.grade.label).toBe('Severe NPDR');
    expect(d.gradeBefore.label).toBe('Moderate NPDR');
    const cst = h.flags.find((f: { param: string; eye: string }) => f.param === 'TRD-10' && f.eye === 'RE');
    expect(cst).toMatchObject({ abnormal: true, change: '+68', trend: 'worse' });
    expect(h.lastVisit.diagnoses[0]).toMatch(/Moderate NPDR/);
    expect(h.visits.length).toBe(2);
    // clearing a flag with a note
    expect((await call(admin, 'POST', `/api/patients/${patientId}/header-note`, { key: cst.key, note: 'Seen by retina, under injections' })).statusCode).toBe(200);
    const h2 = (await call(admin, 'GET', `/api/patients/${patientId}/history?visit=${v2}`)).json();
    expect(h2.flags.find((f: { key: string }) => f.key === cst.key).cleared.note).toMatch(/retina/);
  });
});

describe('forced check and red flags', () => {
  it('flashes and floaters hold closing until the 360-degree check is confirmed', async () => {
    const { visitId } = await newVisit('Floaters Case', 62, 'F');
    const opt = (await call(admin, 'GET', '/api/lists/options?field=VIS-02&q=floaters')).json().options[0].code;
    expect((await save(admin, visitId, 'VIS', [{ values: [{ field: 'VIS-02', code: opt, eye: 'RE' }] }])).statusCode).toBe(200);
    const a = await assist(visitId);
    const fc = a.suggestions.find((s: { code: string }) => s.code === 'FC-01');
    expect(fc.blocks).toEqual(['close']);
    await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-003' });
    expect((await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-004' })).statusCode).toBe(409);
    await call(admin, 'POST', `/api/visits/${visitId}/assist/decide`, { key: fc.key, decision: 'confirmed' });
    expect((await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-004' })).statusCode).toBe(200);
  });
});

describe('workups and scales', () => {
  it('serves 36 workups with value units and the grading scales with criteria', async () => {
    const r = (await call(admin, 'GET', '/api/lists/workups')).json();
    expect(r.workups.length).toBe(36);
    const iop = r.workups.find((w: { code: string }) => w.code === 'DW-05').items.find((i: { text: string; type: string }) => i.type === 'V' && /^IOP/.test(i.text));
    expect(iop.spec).toMatchObject({ unit: 'mmHg', low: 10, high: 21 });
    const dr = r.scales.find((s: { field: string }) => s.field === 'GR-01');
    expect(dr.options.find((o: { label: string }) => o.label === 'Severe NPDR').criteria).toMatch(/4-2-1/);
  });
});

describe('upcoming appointments', () => {
  it('lists the next month', async () => {
    const start = new Date(Date.now() + 2 * 86400000).toISOString();
    expect((await call(reception, 'POST', '/api/appointments', { name: 'Caller One', mobile: '9825011111', startAt: start })).statusCode).toBe(200);
    const r = (await call(reception, 'GET', '/api/appointments/upcoming')).json();
    expect(r.days).toBe(30);
    expect(r.appointments.some((a: { appointment: { name: string } }) => a.appointment.name === 'Caller One')).toBe(true);
  });
});
