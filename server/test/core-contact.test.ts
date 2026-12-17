import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeMobile, phoneRule } from '@avc/shared';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** New patient (R2, 17 Dec 2026): country code picker (RUL-087) and payer details (RUL-089, RUL-090). */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const register = (patient: Record<string, unknown>) => call('POST', '/api/patients', { patient: { sex: 'F', ageYears: 40, ...patient }, consent: true });
const setRules = (values: Record<string, boolean | number>) => call('PUT', '/api/rules', { values });

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('country codes', () => {
  it('serves the country list and payer boxes from the masters', async () => {
    const l = (await call('GET', '/api/lists/core')).json();
    expect(l.countryCodes.find((c: { code: string }) => c.code === 'CCD-03')).toMatchObject({ country: 'United Arab Emirates', dial: '971', min: 9, max: 9, whatsapp: true });
    expect(l.countryCodes.find((c: { code: string }) => c.code === 'CCD-02')).toMatchObject({ whatsapp: false });
    expect(l.payerFields.find((f: { key: string }) => f.key === 'insurer')).toMatchObject({ kind: 'list', list: 'INS', payers: ['PAY-02', 'PAY-05'], required: true });
    expect(l.payerLists.TPA.length).toBeGreaterThan(5);
  });

  it('checks a number against the picked country and keeps the country', async () => {
    expect((await register({ name: 'Dubai Ten', mobile: '5012345678', mobileCc: 'CCD-03' })).statusCode).toBe(400);
    const ok = await register({ name: 'Dubai Nine', mobile: '+971 50 123 4567', mobileCc: 'CCD-03', altMobile: '9825012345' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().patient).toMatchObject({ mobile: '501234567', mobileCc: 'CCD-03', altMobile: '9825012345', altMobileCc: null });
    const msg = (await call('GET', `/api/patients/${ok.json().patient.id}/message`)).json();
    expect(msg.waNumber).toBe('971501234567');
  });

  it('skips a landline for WhatsApp and uses the other number', async () => {
    const ok = await register({ name: 'Landline First', mobile: '02836 222333', mobileCc: 'CCD-02', altMobile: '9825011111' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().patient.mobile).toBe('2836222333');
    const msg = (await call('GET', `/api/patients/${ok.json().patient.id}/message`)).json();
    expect(msg.waNumber).toBe('919825011111');
  });

  it('ignores the country when the picker is off', async () => {
    await setRules({ 'RUL-087': false });
    const r = await register({ name: 'Picker Off', mobile: '9825022222', mobileCc: 'CCD-03' });
    expect(r.statusCode).toBe(200);
    expect(r.json().patient.mobileCc).toBeNull();
    await setRules({ 'RUL-087': true });
  });

  it('works out digits by country', () => {
    const list = [{ code: 'CCD-19', country: 'New Zealand', dial: '64', min: 8, max: 10, whatsapp: true }];
    const r = phoneRule('CCD-19', list, 91, 10);
    expect(r).toMatchObject({ dial: '64', min: 8, max: 10 });
    expect(normalizeMobile('+64 21 123 4567', r.min, r.dial, r.max)).toEqual({ ok: true, local: '211234567' });
    expect(phoneRule('', list, 91, 10)).toMatchObject({ dial: '91', min: 10, max: 10 });
  });
});

describe('payer details', () => {
  it('keeps only the boxes of the picked payer and clears them for self pay', async () => {
    const r = await register({
      name: 'Insured One',
      payerType: 'PAY-02',
      payerDetails: { insurer: 'Star Health and Allied Insurance', policyNo: 'P-123', validTill: '2027-03-31', sumInsured: '5,00,000', employeeId: 'not for insurance' },
    });
    expect(r.statusCode).toBe(200);
    const p = r.json().patient;
    expect(p.payerDetails).toEqual({ insurer: 'Star Health and Allied Insurance', policyNo: 'P-123', validTill: '2027-03-31', sumInsured: '500000' });
    const self = await call('PUT', `/api/patients/${p.id}`, { name: p.name, sex: 'F', ageYears: 40, payerType: 'PAY-01', payerDetails: { insurer: 'x' } });
    expect(self.statusCode).toBe(200);
    expect(self.json().patient.payerDetails).toBeNull();
  });

  it('refuses a bad date, and needs Required boxes only with RUL-090', async () => {
    expect((await register({ name: 'Bad Date', payerType: 'PAY-02', payerDetails: { validTill: '31/03/2027' } })).statusCode).toBe(400);
    expect((await register({ name: 'No Policy Yet', payerType: 'PAY-02', payerDetails: {} })).statusCode).toBe(200);
    await setRules({ 'RUL-090': true });
    const r = await register({ name: 'Needs Policy', payerType: 'PAY-04', payerDetails: { scheme: 'PM-JAY (Ayushman Bharat)' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatch(/Scheme card/);
    expect((await register({ name: 'Has Card', payerType: 'PAY-04', payerDetails: { scheme: 'CGHS', schemeCard: 'C-55' } })).statusCode).toBe(200);
    await setRules({ 'RUL-090': false });
  });
});

describe('complaint lines', () => {
  it('serves Since / Frequency / Site groups and the specialty defaults of the modules switched on', async () => {
    const l = (await call('GET', '/api/lists/casepaper')).json();
    const groups = l.groups.filter((g: { field: string }) => g.field === 'VIS-04').map((g: { group: string }) => g.group);
    expect(groups).toEqual(['With a number (type the number first)', 'Without a number']);
    expect(l.groups.some((g: { field: string; group: string }) => g.field === 'VIS-03' && g.group === 'Head and neck')).toBe(true);
    expect(l.options.find((o: { code: string }) => o.code === 'VIS-04-001').label).toBe('Days');
    if (l.modules.includes('OPH')) expect(l.firsts['VIS-03'].codes[0]).toBe('VIS-03-009');
    expect(l.firsts['VIS-03']?.specialty ?? []).not.toContain('ENT (planned)');
  });

  it('saves a complaint with its site and Since as number + unit', async () => {
    const reg = (await call('POST', '/api/patients', { patient: { name: 'Since Line', sex: 'M', ageYears: 30 }, consent: true, startVisit: {} })).json();
    const vid = reg.visit.id;
    const r = await call('PUT', `/api/visits/${vid}/sections/VIS`, {
      entries: [{ values: [{ field: 'VIS-02', code: 'VIS-02-003' }, { field: 'VIS-03', code: 'VIS-03-005' }, { field: 'VIS-03', code: 'VIS-03-007' }, { field: 'VIS-04', code: 'VIS-04-001', num: '3' }] }],
    });
    expect(r.statusCode).toBe(200);
    const v = (await call('GET', `/api/visits/${vid}`)).json();
    const since = v.observations.find((o: { fieldCode: string }) => o.fieldCode === 'VIS-04');
    expect(since).toMatchObject({ valueCode: 'VIS-04-001', valueNum: '3' });
  });
});
