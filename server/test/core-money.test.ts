import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { applyDueRates } from '../src/routes/money.js';

/** Money (PR C): dated price list, packages, discount PIN, dues, day close-out, revenue report. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const setRule = (code: string, value: boolean | number) => call('PUT', '/api/rules', { values: { [code]: value } });
const rateOf = async (code: string) => (await call('GET', '/api/settings/rates')).json().services.find((s: { code: string }) => s.code === code);

let pid = '';

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
  pid = (await call('POST', '/api/patients', { patient: { name: 'Money Person', sex: 'F', ageYears: 50 }, consent: true })).json().patient.id;
});
afterAll(async () => t.close());

describe('price list with start dates (RUL-081)', () => {
  it('applies a rate from today at once and keeps a future rate waiting', async () => {
    expect((await call('PUT', '/api/settings/rates', { rates: [{ code: 'BL-01-001', rate: 320, active: true }] })).statusCode).toBe(200);
    expect((await rateOf('BL-01-001')).rate).toBe(320);
    const r = await call('PUT', '/api/settings/rates', { rates: [{ code: 'BL-01-001', rate: 350, active: true }], fromDate: '2099-01-01' });
    expect(r.json().changed).toBe(1);
    const s = await rateOf('BL-01-001');
    expect(s.rate).toBe(320);
    expect(s.upcoming).toMatchObject({ rate: 350, fromDate: '2099-01-01' });
    expect((await call('PUT', '/api/settings/rates', { rates: [{ code: 'BL-01-001', rate: 1, active: true }], fromDate: '2000-01-01' })).statusCode).toBe(400);
    // the day comes
    expect(await applyDueRates(t.db, '2099-01-01')).toBe(1);
    expect((await rateOf('BL-01-001')).rate).toBe(350);
    const h = (await call('GET', '/api/settings/rates/BL-01-001/history')).json().changes;
    expect(h.map((c: { rate: number }) => c.rate)).toEqual([350, 320]);
  });
});

describe('packages (RUL-082)', () => {
  it('makes a package and bills from it', async () => {
    const r = await call('POST', '/api/packages', { name: 'Cataract check package', items: [{ code: 'BL-01-001', qty: 1, rate: 200 }, { code: 'BL-01-004', qty: 1, rate: 100 }] });
    expect(r.statusCode).toBe(200);
    const list = (await call('GET', '/api/packages')).json();
    expect(list.packages[0]).toMatchObject({ name: 'Cataract check package', totalPaise: 30000 });
    const b = await call('POST', '/api/bills', { patientId: pid, packageId: r.json().package.id, items: [{ code: 'BL-01-001', rate: 200 }, { code: 'BL-01-004', rate: 100 }] });
    expect(b.statusCode).toBe(200);
    expect(b.json().bill.packageId).toBe(r.json().package.id);
    expect((await call('POST', '/api/packages', { name: 'Bad', items: [{ code: 'VIS-01-001', qty: 1, rate: 1 }] })).statusCode).toBe(400);
  });
});

describe('discount approval by PIN (RUL-083, RUL-084)', () => {
  it('needs a PIN above the limit and records the approver', async () => {
    await setRule('RUL-083', true);
    await setRule('RUL-084', 10);
    const item = [{ code: 'BL-01-001', rate: 1000 }];
    expect((await call('POST', '/api/bills', { patientId: pid, items: item, discount: { type: 'BL-03-002', value: 100, reason: 'staff' }, payment: { method: 'BL-02-001', amount: 900 } })).statusCode).toBe(200);
    const big = { type: 'BL-03-002', value: 300, reason: 'poor patient' };
    expect((await call('POST', '/api/bills', { patientId: pid, items: item, discount: big })).statusCode).toBe(403);
    expect((await call('PUT', '/api/me/approve-pin', { pin: '4321' })).statusCode).toBe(200);
    expect((await call('POST', '/api/bills', { patientId: pid, items: item, discount: { ...big, approvalPin: '1111' } })).statusCode).toBe(403);
    const ok = await call('POST', '/api/bills', { patientId: pid, items: item, discount: { ...big, approvalPin: '4321' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bill.discountApprovedBy).toBeTruthy();
    await setRule('RUL-083', false);
  });
});

describe('dues (RUL-086)', () => {
  it('adds up unpaid bills of the patient', async () => {
    const d = (await call('GET', `/api/patients/${pid}/dues`)).json();
    // package bill 300 unpaid + approved-discount bill 700 unpaid
    expect(d.paise).toBe(100000);
    expect(d.bills).toHaveLength(2);
  });
});

describe('day close-out (RUL-085)', () => {
  it('compares counted money with the receipts and needs a note for a difference', async () => {
    const c = (await call('GET', '/api/close')).json();
    expect(c.expected.find((e: { method: string }) => e.method === 'BL-02-001').paise).toBe(90000);
    expect((await call('POST', '/api/close', { counted: { 'BL-02-001': 850 } })).statusCode).toBe(400);
    const ok = await call('POST', '/api/close', { counted: { 'BL-02-001': 850 }, note: 'Rs 50 given as change from the drawer' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().close.differencePaise).toBe(-5000);
    expect((await call('GET', '/api/reports/close')).json().closes).toHaveLength(1);
  });
});

describe('revenue report (RPT-38)', () => {
  it('totals by service and by patient', async () => {
    const r = (await call('GET', '/api/reports/revenue')).json();
    expect(r.totals.bills).toBe(3);
    expect(r.totals.totalPaise).toBe(300 * 100 + 900 * 100 + 700 * 100);
    expect(r.byService.find((s: { code: string }) => s.code === 'BL-01-001').qty).toBe(3);
    expect(r.byPatient[0]).toMatchObject({ name: 'Money Person', bills: 3 });
  });
});
