import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeMobile } from '@avc/shared';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Screen rules (CORE "Screen rules", Settings > Rules): mobile digits, mobile check, consent, reason, discount. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const register = (patient: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  call('POST', '/api/patients', { patient: { sex: 'M', ageYears: 50, ...patient }, consent: true, ...extra });
const setRules = (values: Record<string, boolean | number>) => call('PUT', '/api/rules', { values });

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('screen rules', () => {
  it('lists the rules with screen codes and defaults', async () => {
    const r = (await call('GET', '/api/rules')).json().rules;
    const by = (c: string) => r.find((x: { code: string }) => x.code === c);
    expect(by('RUL-002')).toMatchObject({ screen: 'R2', kind: 'number', value: 10 });
    expect(by('RUL-004')).toMatchObject({ kind: 'switch', value: false });
    expect(by('RUL-005')).toMatchObject({ value: true });
  });

  it('keeps mobile numbers to 10 digits without the country code', async () => {
    expect((await register({ name: 'Nine Digits', mobile: '982501234' })).statusCode).toBe(400);
    const ok = await register({ name: 'With Code', mobile: '+91 98250-12345' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().patient.mobile).toBe('9825012345');
    expect(normalizeMobile('09825012345')).toEqual({ ok: true, local: '9825012345' });
  });

  it('follows a changed digit count and refuses silly numbers', async () => {
    expect((await setRules({ 'RUL-002': 3 })).statusCode).toBe(400);
    expect((await setRules({ 'RUL-002': 12 })).statusCode).toBe(200);
    expect((await register({ name: 'Ten Now Short', mobile: '9825099999' })).statusCode).toBe(400);
    expect((await register({ name: 'Twelve Digits', mobile: '982509999912' })).statusCode).toBe(200);
    await setRules({ 'RUL-002': 10 });
  });

  it('can make the mobile needed, and consent optional', async () => {
    await setRules({ 'RUL-001': true, 'RUL-005': false });
    expect((await register({ name: 'No Mobile' })).statusCode).toBe(400);
    const r = await call('POST', '/api/patients', { patient: { name: 'No Consent', sex: 'F', ageYears: 30, mobile: '9825077777' }, consent: false });
    expect(r.statusCode).toBe(200);
    expect(r.json().patient.consentAt).toBeNull();
    await setRules({ 'RUL-001': false, 'RUL-005': true });
    expect((await call('POST', '/api/patients', { patient: { name: 'Needs Consent', sex: 'F', ageYears: 30 }, consent: false })).statusCode).toBe(400);
  });

  it('checks the mobile by a WhatsApp confirmation that staff mark verified', async () => {
    await setRules({ 'RUL-004': true });
    const p = (await register({ name: 'Verify Me', mobile: '9825066666' })).json().patient;
    const m = (await call('GET', `/api/patients/${p.id}/message?kind=register`)).json();
    expect(m.template).toBe('MSG-03');
    expect(m.text).toContain(p.patientNo);
    expect(m.waNumber).toBe('919825066666');
    const v = (await call('POST', `/api/patients/${p.id}/mobile-verified`, { verified: true })).json().patient;
    expect(v.mobileVerifiedNumber).toBe('9825066666');
    expect(v.mobileVerifiedAt).toBeTruthy();
    const off = (await call('POST', `/api/patients/${p.id}/mobile-verified`, { verified: false })).json().patient;
    expect(off.mobileVerifiedAt).toBeNull();
  });

  it('can ask for the reason for visit, and a reason for a discount', async () => {
    await setRules({ 'RUL-008': true });
    expect((await register({ name: 'Queue No Reason', mobile: '9825055555' }, { startVisit: {} })).statusCode).toBe(400);
    const withReason = await register({ name: 'Queue Reason', mobile: '9825055556' }, { startVisit: { reasons: ['VIS-01-001'] } });
    expect(withReason.statusCode).toBe(200);
    await setRules({ 'RUL-008': false });
    const pid = withReason.json().patient.id;
    const rates = (await call('GET', '/api/settings/rates')).json().services;
    const item = { code: rates[0].code, qty: 1, rate: 200 };
    const noReason = await call('POST', '/api/bills', { patientId: pid, items: [item], discount: { type: 'BL-03-003', value: 10, reason: null } });
    expect(noReason.statusCode).toBe(400);
    await setRules({ 'RUL-009': false });
    expect((await call('POST', '/api/bills', { patientId: pid, items: [item], discount: { type: 'BL-03-003', value: 10, reason: null } })).statusCode).toBe(200);
  });
});
