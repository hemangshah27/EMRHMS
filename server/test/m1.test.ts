import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { computeTotals } from '../src/routes/billing.js';

let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let reception = '';
let recoveryKey = '';
const year = String(new Date().getFullYear() % 100).padStart(2, '0');

const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });

beforeAll(async () => {
  t = await freshApp();
  recoveryKey = (await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP })).json().recoveryKey;
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
  await call(admin, 'POST', '/api/users', { username: 'reena', displayName: 'Reena', password: 'reception-1', template: 'FAB-ROLE-07' });
  reception = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'reena', password: 'reception-1' } }));
});
afterAll(async () => t.close());

const ramesh = { name: 'Ramesh Patel', sex: 'M', ageYears: 58, mobile: '98250 12345', city: 'Gandhidham', oldId: 'NC-4411' };
let patientId = '';
let visitId = '';

describe('registration', () => {
  it('needs the general consent', async () => {
    const r = await call(reception, 'POST', '/api/patients', { patient: ramesh, consent: false });
    expect(r.statusCode).toBe(400);
  });

  it('gives IDs like TST-26-000001 and records the consent', async () => {
    const r = await call(reception, 'POST', '/api/patients', { patient: ramesh, consent: true, startVisit: { reason: 'VIS-01-012' } });
    expect(r.statusCode).toBe(200);
    const { patient, visit } = r.json();
    expect(patient.patientNo).toBe(`TST-${year}-000001`);
    expect(patient.consentForm).toBe('CF-GEN-01');
    expect(patient.dobEstimated).toBe(true);
    expect(patient.mobile).toBe('9825012345');
    expect(visit.queueNo).toBe(1);
    patientId = patient.id;
    visitId = visit.id;
  });

  it('warns about a likely duplicate, unless told to save anyway', async () => {
    const r = await call(reception, 'POST', '/api/patients', { patient: ramesh, consent: true });
    expect(r.statusCode).toBe(409);
    expect(r.json().duplicates[0].patientNo).toBe(`TST-${year}-000001`);
    const ok = await call(reception, 'POST', '/api/patients', { patient: { ...ramesh, name: 'Ramesh Patel', oldId: null, dob: '1970-01-01' }, consent: true, allowDuplicate: true });
    expect(ok.json().patient.patientNo).toBe(`TST-${year}-000002`);
  });

  it('finds a patient by mobile, old ID or part of the name', async () => {
    for (const q of ['12345', 'NC-4411', 'mesh pat', `TST-${year}-000001`]) {
      const r = await call(reception, 'GET', `/api/patients?q=${encodeURIComponent(q)}`);
      expect(r.json().patients.map((p: { id: string }) => p.id)).toContain(patientId);
    }
  });

  it('logs who opened a patient record', async () => {
    await call(reception, 'GET', `/api/patients/${patientId}`);
    const log = (await call(admin, 'GET', '/api/activity')).json().entries as { action: string; username: string; entityId: string }[];
    expect(log.find((e) => e.action === 'patient.view' && e.entityId === patientId)?.username).toBe('reena');
  });
});

describe('queue and case paper', () => {
  it('will not put the same patient in the queue twice', async () => {
    expect((await call(reception, 'POST', '/api/visits', { patientId })).statusCode).toBe(409);
  });

  it('reception cannot write the case paper', async () => {
    const r = await call(reception, 'PUT', `/api/visits/${visitId}/sections/VIS`, { entries: [] });
    expect(r.statusCode).toBe(403);
  });

  it('saves coded values with who did it, and refuses fields from another section', async () => {
    const bad = await call(admin, 'PUT', `/api/visits/${visitId}/sections/VIS`, { entries: [{ values: [{ field: 'RX-01', code: 'RX-01-001' }] }] });
    expect(bad.statusCode).toBe(400);
    const r = await call(admin, 'PUT', `/api/visits/${visitId}/sections/VIS-09`, {
      entries: [{ values: [{ field: 'VIS-09', code: 'VIS-09-003', num: '130/80', unit: 'mmHg' }, { field: 'VIS-09', code: 'VIS-09-005', num: '76' }] }],
    });
    expect(r.json()).toMatchObject({ added: 2, cancelled: 0 });
    const v = (await call(admin, 'GET', `/api/visits/${visitId}`)).json();
    expect(v.sections[0]).toMatchObject({ section: 'VIS-09', performedByName: 'Dr Admin' });
    expect(v.observations).toHaveLength(2);
  });

  it('a corrected value cancels the old one instead of deleting it', async () => {
    const v = (await call(admin, 'GET', `/api/visits/${visitId}`)).json();
    const entryId = v.observations[0].entryId;
    const r = await call(admin, 'PUT', `/api/visits/${visitId}/sections/VIS-09`, {
      entries: [{ entryId, values: [{ field: 'VIS-09', code: 'VIS-09-003', num: '140/90', unit: 'mmHg' }, { field: 'VIS-09', code: 'VIS-09-005', num: '76' }] }],
    });
    expect(r.json()).toMatchObject({ added: 1, cancelled: 1, kept: 1 });
    const rows = (await t.db.execute(sql`SELECT value_num, cancelled_at IS NOT NULL AS cancelled FROM observation WHERE field_code = 'VIS-09' AND value_code = 'VIS-09-003' ORDER BY performed_at`)) as unknown as { value_num: string; cancelled: boolean }[];
    expect(rows).toEqual([
      { value_num: '130/80', cancelled: true },
      { value_num: '140/90', cancelled: false },
    ]);
  });

  it('saves a prescription line as one entry', async () => {
    const r = await call(admin, 'PUT', `/api/visits/${visitId}/sections/RX`, {
      entries: [
        {
          values: [
            { field: 'RX-01', code: 'RX-01-001', eye: 'BE' },
            { field: 'RX-09', code: 'RX-09-001' },
            { field: 'RX-05', num: '5', code: 'RX-05-001' },
          ],
        },
      ],
    });
    expect(r.json().added).toBe(3);
  });

  it('moves through the queue', async () => {
    const engaged = await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-003' });
    expect(engaged.json().visit.doctorId).toBeTruthy();
    const q = (await call(reception, 'GET', '/api/queue')).json();
    expect(q.visits[0].visit.status).toBe('VIS-11-003');
    expect((await call(admin, 'POST', `/api/visits/${visitId}/status`, { status: 'VIS-11-005' })).statusCode).toBe(400); // cancel needs a reason
  });

  it('gives the case paper form its fields and options from the masters', async () => {
    const r = (await call(reception, 'GET', '/api/lists/casepaper')).json();
    expect(r.layout.map((s: { key: string }) => s.key)).toContain('RX');
    expect(r.fields.find((f: { fieldCode: string }) => f.fieldCode === 'VIS-09')).toBeTruthy();
    expect(r.options.some((o: { code: string }) => o.code === 'VIS-09-003')).toBe(true);
    const meds = (await call(reception, 'GET', '/api/lists/options?field=RX-01&q=moxi')).json().options;
    expect(meds.length).toBeGreaterThan(0);
  });
});

describe('billing', () => {
  it('works out totals in paise, with fixed or percent discount', () => {
    expect(computeTotals([{ qty: 1, rate: 300 }, { qty: 2, rate: 99.5 }], null)).toEqual({ subtotal: 49900, discount: 0, total: 49900 });
    expect(computeTotals([{ qty: 1, rate: 300 }], { type: 'BL-03-003', value: 10 })).toEqual({ subtotal: 30000, discount: 3000, total: 27000 });
    expect(computeTotals([{ qty: 1, rate: 300 }], { type: 'BL-03-002', value: 50 })).toMatchObject({ total: 25000 });
    expect(() => computeTotals([{ qty: 1, rate: 300 }], { type: 'BL-03-002', value: 500 })).toThrow();
  });

  it('starts the price list from the masters', async () => {
    const r = (await call(reception, 'GET', '/api/settings/rates')).json().services as { code: string; rate: number | null }[];
    expect(r.find((s) => s.code === 'BL-01-001')?.rate).toBe(300);
  });

  let billId = '';
  it('makes a bill with a part payment, then settles it', async () => {
    const r = await call(reception, 'POST', '/api/bills', {
      patientId,
      visitId,
      items: [{ code: 'BL-01-001', rate: 300 }],
      payment: { method: 'BL-02-001', amount: 100 },
    });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    billId = b.bill.id;
    expect(b.bill.billNo).toBe(`TST/${year}/000001`);
    expect(b.bill).toMatchObject({ totalPaise: 30000, paidPaise: 10000, status: 'BL-04-002' });
    expect(b.payments[0].receiptNo).toBe(`TST/R/${year}/000001`);
    expect(b.items[0].description).toBe('Consultation Charges');

    expect((await call(reception, 'POST', `/api/bills/${billId}/payments`, { method: 'BL-02-002', amount: 500 })).statusCode).toBe(400); // more than due
    const done = (await call(reception, 'POST', `/api/bills/${billId}/payments`, { method: 'BL-02-002', amount: 200, reference: 'UPI 1234' })).json();
    expect(done.bill).toMatchObject({ paidPaise: 30000, status: 'BL-04-003' });
  });

  it('refuses a service that is not a billing item', async () => {
    const r = await call(reception, 'POST', '/api/bills', { patientId, items: [{ code: 'VIS-01-001', rate: 1 }] });
    expect(r.statusCode).toBe(400);
  });

  it('shows the day summary by payment method', async () => {
    const r = (await call(admin, 'GET', '/api/reports/day')).json();
    expect(r).toMatchObject({ visits: 1, bills: 1, billedPaise: 30000, duePaise: 0 });
    expect(r.collected.map((c: { method: string; paise: number }) => [c.method, c.paise])).toEqual([
      ['BL-02-001', 10000],
      ['BL-02-002', 20000],
    ]);
  });

  it('cancels a bill but keeps it, with the reason', async () => {
    const r = (await call(reception, 'POST', `/api/bills/${billId}/cancel`, { reason: 'Billed twice by mistake' })).json();
    expect(r.bill).toMatchObject({ status: 'BL-04-004', cancelReason: 'Billed twice by mistake', billNo: `TST/${year}/000001` });
  });
});

describe('appointments', () => {
  it('books, links and turns an appointment into a visit', async () => {
    const other = (await call(reception, 'POST', '/api/patients', { patient: { name: 'Sita Shah', sex: 'F', ageYears: 30 }, consent: true })).json().patient;
    const startAt = new Date(Date.now() + 3600_000).toISOString();
    const a = (await call(reception, 'POST', '/api/appointments', { name: 'Sita Shah', mobile: '9876543210', startAt })).json().appointment;
    expect((await call(reception, 'POST', `/api/appointments/${a.id}/arrive`)).statusCode).toBe(409);
    await call(reception, 'POST', `/api/appointments/${a.id}/link`, { patientId: other.id });
    const v = (await call(reception, 'POST', `/api/appointments/${a.id}/arrive`)).json().visit;
    expect(v).toMatchObject({ mode: 'VIS-10-002', queueNo: 2 });
    const list = (await call(reception, 'GET', '/api/appointments')).json().appointments;
    expect(list[0].appointment.status).toBe('APS-02');
  });
});

describe('restore', () => {
  it('restores a backup into a scratch copy and finds the same patients', async () => {
    await call(admin, 'POST', '/api/backups/run');
    const files = (await call(admin, 'GET', '/api/backups/files')).json().files;
    expect(files[0].manifest.counts.patients).toBe(3);
    const r = await call(admin, 'POST', '/api/backups/restore-check', { dir: files[0].dir, fileName: files[0].fileName });
    expect(r.json()).toMatchObject({ ok: true, counts: { patients: 3, bills: 1 } });
  });

  it('refuses files outside the backup folders', async () => {
    const r = await call(admin, 'POST', '/api/backups/restore-check', { dir: '/etc', fileName: 'passwd' });
    expect(r.statusCode).toBe(400);
  });

  it('restores over the live data with the recovery key, after a safety backup', async () => {
    const files = (await call(admin, 'GET', '/api/backups/files')).json().files;
    // a change after the backup, which the restore will undo
    await call(reception, 'POST', '/api/patients', { patient: { name: 'After Backup', sex: 'M', ageYears: 40 }, consent: true });
    expect((await call(admin, 'POST', '/api/backups/restore', { dir: files[0].dir, fileName: files[0].fileName, recoveryKey: 'WRONG', confirm: 'RESTORE' })).statusCode).toBe(400);
    const r = await call(admin, 'POST', '/api/backups/restore', { dir: files[0].dir, fileName: files[0].fileName, recoveryKey, confirm: 'RESTORE' });
    expect(r.statusCode).toBe(200);
    expect(r.json().counts.patients).toBe(3);
    expect(r.json().safetyBackup).toMatch(/\.avcbak$/);
    expect(r.json().safetyBackup).not.toBe(files[0].fileName);
  });

  it('never gives two backups the same file name', async () => {
    const a = (await call(admin, 'POST', '/api/backups/run')).json();
    const b = (await call(admin, 'POST', '/api/backups/run')).json();
    expect(a.run.fileName).toMatch(/\.avcbak$/);
    expect(a.run.fileName).not.toBe(b.run.fileName);
  });
});
