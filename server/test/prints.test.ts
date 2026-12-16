import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { clearClinicalMasters } from '../src/clinical/masters.js';

/** Section print marks, surgery estimate, procedures marked on the visit and picked up by billing. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let optom = '';
const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const login = async (u: string, p: string) => cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: u, password: p } }));

beforeAll(async () => {
  clearClinicalMasters();
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = await login('admin', SETUP.admin.password);
  await call(admin, 'POST', '/api/users', { username: 'omkar', displayName: 'Om Optom', password: 'optom-pass-1', template: 'FAB-ROLE-12' });
  optom = await login('omkar', 'optom-pass-1');
});
afterAll(async () => t.close());

const newVisit = async (name: string, mobile: string) =>
  (await call(admin, 'POST', '/api/patients', { patient: { name, sex: 'F', ageYears: 60, mobile }, consent: true, startVisit: { reason: 'VIS-01-008' } })).json();

describe('prints of a visit', () => {
  it('marks what was printed, by whom, and how often', async () => {
    const { visit } = await newVisit('Print Person', '9825099001');
    expect((await call(optom, 'POST', `/api/visits/${visit.id}/prints`, { what: 'E-RF', lang: 'en' })).statusCode).toBe(200);
    await call(admin, 'POST', `/api/visits/${visit.id}/prints`, { what: 'E-RF', lang: 'gu' });
    const p = (await call(admin, 'GET', `/api/visits/${visit.id}/prints`)).json().prints;
    expect(p['E-RF']).toMatchObject({ lang: 'gu', count: 2 });
    expect((await call(admin, 'POST', `/api/visits/${visit.id}/prints`, { what: 'bad key!', lang: 'en' })).statusCode).toBe(400);
  });

  it('keeps the surgery estimate to print again', async () => {
    const { visit } = await newVisit('Estimate Person', '9825099002');
    const put = await call(admin, 'PUT', `/api/visits/${visit.id}/estimate`, {
      lang: 'hi',
      surgery: 'Phaco with foldable IOL',
      eye: 'RE',
      lines: [
        { code: 'BL-01-022', label: 'Operation Charges', qty: 1, rate: 12000 },
        { label: 'IOL (hydrophobic)', qty: 1, rate: 8000.5 },
      ],
    });
    expect(put.statusCode).toBe(200);
    const e = (await call(admin, 'GET', `/api/visits/${visit.id}/estimate`)).json().estimate;
    expect(e).toMatchObject({ lang: 'hi', eye: 'RE', total: 20000.5 });
  });
});

describe('procedures done in the visit', () => {
  it('are marked by the optometrist and picked up by the bill, freed if the bill is cancelled', async () => {
    const { visit, patient } = await newVisit('Procedure Person', '9825099003');
    const put = await call(optom, 'PUT', `/api/visits/${visit.id}/charges`, { items: [{ code: 'BL-01-032', qty: 1 }, { code: 'BL-01-014', qty: 2, note: 'both eyes' }] });
    expect(put.statusCode).toBe(200);
    expect(put.json().charges.map((c: { code: string; by: string }) => [c.code, c.by])).toEqual([
      ['BL-01-032', 'Om Optom'],
      ['BL-01-014', 'Om Optom'],
    ]);
    expect((await call(optom, 'PUT', `/api/visits/${visit.id}/charges`, { items: [{ code: 'VIS-01-001' }] })).statusCode).toBe(400);
    const bill = (await call(admin, 'POST', '/api/bills', { patientId: patient.id, visitId: visit.id, items: [{ code: 'BL-01-032', qty: 1, rate: 500 }, { code: 'BL-01-014', qty: 2, rate: 300 }] })).json();
    let c = (await call(admin, 'GET', `/api/visits/${visit.id}/charges`)).json().charges;
    expect(c.every((x: { billed: boolean }) => x.billed)).toBe(true);
    // billed lines stay when the list is saved again
    await call(optom, 'PUT', `/api/visits/${visit.id}/charges`, { items: [{ code: 'BL-01-010' }] });
    c = (await call(admin, 'GET', `/api/visits/${visit.id}/charges`)).json().charges;
    expect(c).toHaveLength(3);
    await call(admin, 'POST', `/api/bills/${bill.bill.id}/cancel`, { reason: 'wrong amount' });
    c = (await call(admin, 'GET', `/api/visits/${visit.id}/charges`)).json().charges;
    expect(c.filter((x: { billed: boolean }) => !x.billed)).toHaveLength(3);
  });
});

describe('print settings', () => {
  it('keeps corrected words and the case print ticks', async () => {
    const w = await call(admin, 'PUT', '/api/settings/print-words', { words: { 'RX-09-001': { gu: 'દરરોજ' } } });
    expect(w.json().words['RX-09-001']).toEqual({ gu: 'દરરોજ' });
    await call(admin, 'PUT', '/api/settings/print-words', { words: { 'RX-09-001': {} } });
    const got = (await call(admin, 'GET', '/api/settings/print-words')).json();
    expect(got.words['RX-09-001']).toBeUndefined();
    expect(got.drafts['RX-09-001']).toEqual({ hi: 'रोज़', gu: 'રોજ' });
    expect(got.drafts['H:Advice']).toMatchObject({ gu: 'સલાહ' });
    expect((await call(admin, 'PUT', '/api/settings/case-print', { sections: { VIS: true, 'E-AS': false } })).statusCode).toBe(200);
    const cp = (await call(optom, 'GET', '/api/settings/case-print')).json();
    expect(cp.sections).toEqual({ VIS: true, 'E-AS': false });
    expect(cp.defaults).toMatchObject({ VIS: true, 'VIS-09': false, RX: true, 'E-BIO': false });
  });
});
