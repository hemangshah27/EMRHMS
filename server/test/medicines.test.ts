import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Medicines (17 Dec 2026): form and contents of a medicine, standard values per specialty, clinic's own medicines. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('medicines', () => {
  it('serves the contents list, forms and the specialty', async () => {
    const s = (await call('GET', '/api/medicines/setup')).json();
    expect(s.contents.find((c: { name: string }) => c.name === 'Latanoprost')).toMatchObject({ group: 'Prostaglandin analogue', maxPerDay: 1, steroid: false });
    expect(s.contents.find((c: { name: string }) => c.name === 'Dexamethasone')).toMatchObject({ steroid: true });
    expect(s.forms.length).toBeGreaterThan(10);
    expect(typeof s.specialty).toBe('string');
  });

  it('guesses the form from the name until the clinic saves it, then keeps the standard', async () => {
    const found = (await call('GET', '/api/medicines/search?q=moxi')).json().medicines;
    expect(found.length).toBeGreaterThan(0);
    const drop = found.find((m: { label: string }) => /EYE DROP/i.test(m.label));
    expect(drop).toMatchObject({ form: 'RX-03-001', formGuessed: true, known: false, standard: null });
    const moxi = (await call('GET', '/api/medicines/setup')).json().contents.find((c: { name: string }) => c.name === 'Moxifloxacin').code;

    const bad = await call('PUT', `/api/medicines/${drop.code}`, { form: 'RX-03-001', contents: [moxi], standard: { often: 'banana' } });
    expect(bad.statusCode).toBe(400);
    const saved = await call('PUT', `/api/medicines/${drop.code}`, { form: 'RX-03-001', contents: [moxi], standard: { dose: '1', often: '4x', durNum: '1', durCode: 'RX-05-002' } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().medicine).toMatchObject({ known: true, formGuessed: false, contents: [moxi], standard: { dose: '1', often: '4x', durNum: '1', durCode: 'RX-05-002', by: 'Dr Admin' } });

    // search by content finds it, and the info call gives the same card
    const byContent = (await call('GET', '/api/medicines/search?q=moxifloxacin')).json();
    expect(byContent.byContent).toContain(drop.code);
    const info = (await call('GET', `/api/medicines/info?codes=${drop.code}`)).json().medicines[0];
    expect(info.standard.often).toBe('4x');
  });

  it('keeps standards per specialty (RUL-103), falling back to the clinic standard', async () => {
    const drop = (await call('GET', '/api/medicines/search?q=moxi')).json().medicines.find((m: { known: boolean }) => m.known);
    const specialty = (await call('GET', '/api/medicines/setup')).json().specialty;
    await call('PUT', '/api/rules', { values: { 'RUL-103': false } });
    expect((await call('GET', '/api/medicines/setup')).json().specialty).toBe('');
    await call('PUT', `/api/medicines/${drop.code}`, { form: 'RX-03-001', contents: drop.contents, standard: { dose: '1', often: 'tds', durNum: '5', durCode: 'RX-05-001' } });
    await call('PUT', '/api/rules', { values: { 'RUL-103': true } });
    // the specialty's own standard wins
    expect((await call('GET', `/api/medicines/info?codes=${drop.code}`)).json().medicines[0].standard).toMatchObject({ often: '4x', specialty });
  });

  it("adds the clinic's own medicine once, with its own code", async () => {
    const body = { name: 'Zylotear Eye Drop', form: 'RX-03-001', contentsText: 'Carboxymethylcellulose 0.5%', standard: { dose: '1', often: '111', durNum: '1', durCode: 'RX-05-003' } };
    const a = await call('POST', '/api/medicines', body);
    expect(a.statusCode).toBe(200);
    expect(a.json().medicine.code).toMatch(/^RX-01-L\d{4}$/);
    expect(a.json().medicine).toMatchObject({ label: 'ZYLOTEAR EYE DROP', form: 'RX-03-001', standard: { often: '111' } });
    const b = await call('POST', '/api/medicines', { ...body, name: 'zylotear eye drop' });
    expect(b.json().medicine.code).toBe(a.json().medicine.code);
    // the clinic's own medicine is not part of the master pack: the masters gate still matches
    expect((await call('GET', '/api/masters/status')).json().gate?.databaseMatchesPack ?? true).toBe(true);
    const typed = (await call('GET', '/api/medicines/search?q=carboxymethyl')).json();
    expect(typed.byContent).toContain(a.json().medicine.code);
  });

  it('saves a medicine line with its form, dose, short form and duration', async () => {
    const p = (await call('POST', '/api/patients', { patient: { name: 'Rx Line', sex: 'M', ageYears: 50 }, consent: true })).json().patient;
    const v = (await call('POST', '/api/visits', { patientId: p.id })).json().visit;
    const drop = (await call('GET', '/api/medicines/search?q=moxi')).json().medicines.find((m: { known: boolean }) => m.known);
    const r = await call('PUT', `/api/visits/${v.id}/sections/RX`, {
      entries: [
        {
          values: [
            { field: 'RX-01', code: drop.code, eye: 'LE' },
            { field: 'RX-03', code: 'RX-03-001' },
            { field: 'RX-02', num: '1', unit: 'drop' },
            { field: 'RX-09', text: '1-1-1' },
            { field: 'RX-05', num: '1', code: 'RX-05-003' },
          ],
        },
      ],
    });
    expect(r.statusCode).toBe(200);
    const obs = (await call('GET', `/api/visits/${v.id}`)).json().observations.filter((o: { section: string }) => o.section === 'RX');
    expect(obs.find((o: { fieldCode: string }) => o.fieldCode === 'RX-09').valueText).toBe('1-1-1');
  });

  it('saves pack and price, makes the medicine bill for ticked lines, and takes stock out only when paid', async () => {
    const p = (await call('POST', '/api/patients', { patient: { name: 'Desk Medicines', sex: 'F', ageYears: 40 }, consent: true })).json().patient;
    const v = (await call('POST', '/api/visits', { patientId: p.id })).json().visit;
    const [a, b] = (await call('GET', '/api/medicines/search?q=tab')).json().medicines;
    const packed = await call('PUT', `/api/medicines/${a.code}/pack`, { kind: 'piece', size: 10, price: 20, loose: true, packName: 'strip' });
    expect(packed.statusCode).toBe(200);
    expect(packed.json().medicine.pack).toMatchObject({ kind: 'piece', size: 10, pricePaise: 2000, loose: true });
    expect((await call('GET', `/api/medicines/info?codes=${a.code}`)).json().medicines[0].pack.pricePaise).toBe(2000);

    // only the ticked line is sent; 2 tablets loose = Rs 4
    const made = await call('POST', `/api/visits/${v.id}/medicine-bill`, { lines: [{ entryId: 'e1', medCode: a.code, text: '2 tablets', qty: 2, unit: 'tablet', packs: 0, pieces: 2, amount: 4 }] });
    expect(made.statusCode).toBe(200);
    const bill = made.json().bill;
    expect(bill).toMatchObject({ kind: 'MED', totalPaise: 400, status: 'BL-04-002' });
    expect(made.json().items[0]).toMatchObject({ qty: 2, ratePaise: 200, amountPaise: 400 });
    expect(made.json().items[0].description).toMatch(/\(tablets\)$/);
    let rows = (await call('GET', `/api/visits/${v.id}/medicine-bills`)).json().bills;
    expect(rows[0].lines[0]).toMatchObject({ entryId: 'e1', status: 'billed', outAt: null });
    // the same line is not billed twice
    expect((await call('POST', `/api/visits/${v.id}/medicine-bill`, { lines: [{ entryId: 'e1', medCode: a.code, text: '2 tablets', qty: 2, unit: 'tablet', amount: 4 }] })).statusCode).toBe(409);

    // paid in full: stock out
    expect((await call('POST', `/api/bills/${bill.id}/payments`, { method: 'BL-02-001', amount: 4 })).statusCode).toBe(200);
    rows = (await call('GET', `/api/visits/${v.id}/medicine-bills`)).json().bills;
    expect(rows[0].lines[0].status).toBe('out');

    // a bill paid at once goes out at once; cancelling it returns the stock and frees the line
    const paidNow = (await call('POST', `/api/visits/${v.id}/medicine-bill`, { lines: [{ entryId: 'e2', medCode: b.code, text: '1 strip (10 tablets)', qty: 1, unit: 'strip', packs: 1, pieces: 10, amount: 35 }], payment: { method: 'BL-02-001', amount: 35 } })).json();
    expect(paidNow.bill.status).toBe('BL-04-003');
    expect(paidNow.payments).toHaveLength(1);
    await call('POST', `/api/bills/${paidNow.bill.id}/cancel`, { reason: 'Patient returned the medicine' });
    rows = (await call('GET', `/api/visits/${v.id}/medicine-bills`)).json().bills;
    expect(rows).toHaveLength(1);
    const all = await t.sql`SELECT status FROM medicine_dispense WHERE bill_id = ${paidNow.bill.id}`;
    expect(all[0]!.status).toBe('returned');

    // switched off (clinic with its own pharmacy): no medicine bills at the desk
    await call('PUT', '/api/rules', { values: { 'RUL-105': false } });
    expect((await call('POST', `/api/visits/${v.id}/medicine-bill`, { lines: [{ entryId: 'e3', medCode: b.code, text: '1 strip', qty: 1, unit: 'strip', amount: 35 }] })).statusCode).toBe(400);
    await call('PUT', '/api/rules', { values: { 'RUL-105': true } });
  });
});
