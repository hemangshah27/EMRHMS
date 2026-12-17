import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { fillTemplate } from '../src/routes/followup.js';

/** Follow-up box (17 Dec 2026): date, time, note, booking, WhatsApp text, bill print check, calendar, rules RUL-107..115. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const setRules = (values: Record<string, boolean | number>) => call('PUT', '/api/rules', { values });
const newVisit = async (name: string) => {
  const reg = (await call('POST', '/api/patients', { patient: { name, sex: 'F', ageYears: 50, mobile: '98250 55555' }, consent: true, startVisit: {}, allowDuplicate: true })).json();
  return { pid: reg.patient.id as string, vid: reg.visit.id as string, date: reg.visit.visitDate as string };
};

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('follow-up box', () => {
  it('serves the quick intervals, send sections and rules', async () => {
    const { vid, date } = await newVisit('Box Lists');
    const r = (await call('GET', `/api/visits/${vid}/follow-up`)).json();
    expect(r.followUp).toBeNull();
    expect(r.options.map((o: { label: string }) => o.label)).toContain('1 year');
    const year = r.options.find((o: { label: string }) => o.label === '1 year');
    expect(year.date).toBe(`${Number(date.slice(0, 4)) + 1}${date.slice(4)}`);
    expect(r.options.find((o: { code: string }) => o.code === 'ADV-04-010').date).toBeNull();
    expect(r.sections.map((s: { code: string }) => s.code)).toContain('SND-01');
    expect(r.sections.map((s: { module: string }) => s.module)).not.toContain('HMS');
    expect(r.rules).toMatchObject({ box: true, onComplete: true, must: false, time: true, book: true, email: true, clinicMail: false });
  });

  it('saves date, time and note, books the appointment, and fills the WhatsApp text', async () => {
    const { pid, vid } = await newVisit('Two Years');
    const r = await call('PUT', `/api/visits/${vid}/follow-up`, { date: '2028-12-20', time: '10:30', note: 'Come fasting.', book: true, email: 'two.years@example.com' });
    expect(r.statusCode).toBe(200);
    expect(r.json().followUp).toMatchObject({ date: '2028-12-20', time: '10:30', note: 'Come fasting.' });
    expect(r.json().followUp.appointmentId).toBeTruthy();
    const box = (await call('GET', `/api/visits/${vid}/follow-up`)).json();
    expect(box.followUp.appointment.status).toBe('APS-01');
    expect(box.patient.email).toBe('two.years@example.com');
    const booked = (await call('GET', `/api/appointments?date=2028-12-20`)).json().appointments;
    expect(booked.find((a: { appointment: { id: string } }) => a.appointment.id === r.json().followUp.appointmentId)).toBeTruthy();
    const msg = (await call('GET', `/api/patients/${pid}/message?visit=${vid}`)).json();
    expect(msg.template).toBe('MSG-04');
    expect(msg.dueDate).toBe('2028-12-20');
    expect(msg.text).toContain('at 10:30');
    expect(msg.text).toContain('Come fasting.');
    // unticking Book cancels the appointment
    await call('PUT', `/api/visits/${vid}/follow-up`, { date: '2028-12-20', time: '10:30', note: 'Come fasting.', book: false });
    expect((await call('GET', `/api/visits/${vid}/follow-up`)).json().followUp.appointment).toBeNull();
    const appts = (await call('GET', `/api/appointments?date=2028-12-20`)).json().appointments;
    expect(appts.find((a: { appointment: { id: string; status: string } }) => a.appointment.id === r.json().followUp.appointmentId && a.appointment.status === 'APS-01')).toBeUndefined();
  });

  it('puts the follow-up on its month in the calendar', async () => {
    const cal = (await call('GET', '/api/follow-ups?month=2028-12')).json();
    expect(cal.items.find((i: { patient: { name: string } }) => i.patient.name === 'Two Years')).toMatchObject({ date: '2028-12-20', time: '10:30', state: 'due' });
    expect((await call('GET', '/api/follow-ups?month=2028-11')).json().items).toHaveLength(0);
  });

  it('refuses a date before the visit and an empty follow-up', async () => {
    const { vid } = await newVisit('Bad Date');
    expect((await call('PUT', `/api/visits/${vid}/follow-up`, { date: '2020-01-01' })).statusCode).toBe(400);
    expect((await call('PUT', `/api/visits/${vid}/follow-up`, {})).statusCode).toBe(400);
    const sos = await call('PUT', `/api/visits/${vid}/follow-up`, { code: 'ADV-04-010', date: '2030-01-01', time: '09:00' });
    expect(sos.json().followUp).toMatchObject({ code: 'ADV-04-010', date: null, time: null });
  });

  it('holds the bill print until the follow-up is fixed (RUL-114)', async () => {
    const { pid, vid } = await newVisit('Bill Waits');
    const b = (await call('POST', '/api/bills', { patientId: pid, visitId: vid, items: [{ code: 'BL-01-001', rate: 300 }] })).json();
    expect((await call('GET', `/api/bills/${b.bill.id}/follow-up-check`)).json()).toMatchObject({ ok: false, visitId: vid });
    await call('PUT', `/api/visits/${vid}/follow-up`, { code: 'ADV-04-006' });
    expect((await call('GET', `/api/bills/${b.bill.id}/follow-up-check`)).json().ok).toBe(true);
    // a bill without a visit always prints; the rule off lets every bill print
    const free = (await call('POST', '/api/bills', { patientId: pid, items: [{ code: 'BL-01-001', rate: 100 }] })).json();
    expect((await call('GET', `/api/bills/${free.bill.id}/follow-up-check`)).json().ok).toBe(true);
    const { pid: p2, vid: v2 } = await newVisit('Rule Off');
    const b2 = (await call('POST', '/api/bills', { patientId: p2, visitId: v2, items: [{ code: 'BL-01-001', rate: 300 }] })).json();
    await setRules({ 'RUL-114': false });
    expect((await call('GET', `/api/bills/${b2.bill.id}/follow-up-check`)).json().ok).toBe(true);
    await setRules({ 'RUL-114': true });
  });

  it('closes a visit only with a follow-up when RUL-109 is on', async () => {
    await setRules({ 'RUL-109': true });
    const { vid } = await newVisit('Must Give');
    await call('POST', `/api/visits/${vid}/status`, { status: 'VIS-11-003' });
    expect((await call('POST', `/api/visits/${vid}/status`, { status: 'VIS-11-004' })).statusCode).toBe(409);
    expect((await call('PUT', `/api/visits/${vid}/follow-up`, { code: 'ADV-04-001' })).statusCode).toBe(400);
    expect((await call('PUT', `/api/visits/${vid}/follow-up`, { code: 'ADV-04-001', note: 'Treatment complete' })).statusCode).toBe(200);
    expect((await call('POST', `/api/visits/${vid}/status`, { status: 'VIS-11-004' })).statusCode).toBe(200);
    await setRules({ 'RUL-109': false });
  });

  it('keeps the mail password hidden and needs the account and RUL-113 to send', async () => {
    const { vid } = await newVisit('Mail Person');
    await call('PUT', `/api/visits/${vid}/follow-up`, { code: 'ADV-04-004' });
    const body = { to: 'p@example.com', sections: ['SND-01'], fileName: 'Mail Person.pdf', pdf: 'A'.repeat(200) };
    expect((await call('POST', `/api/visits/${vid}/email`, body)).statusCode).toBe(409);
    const s = await call('PUT', '/api/settings/email', { host: 'smtp.example.com', port: 465, secure: true, user: 'clinic', password: 'secret-pass', from: 'clinic@example.com' });
    expect(s.statusCode).toBe(200);
    const got = (await call('GET', '/api/settings/email')).json();
    expect(got.email).toMatchObject({ host: 'smtp.example.com', hasPassword: true });
    expect(JSON.stringify(got)).not.toContain('secret-pass');
    // saving again without a password keeps it
    await call('PUT', '/api/settings/email', { host: 'smtp.example.com', port: 587, secure: false, user: 'clinic', from: 'clinic@example.com' });
    expect((await call('GET', '/api/settings/email')).json().email.hasPassword).toBe(true);
    const txt = (await call('GET', `/api/visits/${vid}/email-text`)).json();
    expect(txt.text).toContain('Mail Person');
    expect(txt.text).not.toContain('{');
    await call('POST', `/api/visits/${vid}/sends`, { channel: 'email', to: 'p@example.com', sections: ['SND-01'] });
    expect((await call('GET', `/api/visits/${vid}/follow-up`)).json().sends[0]).toMatchObject({ channel: 'email', how: 'manual' });
  });

  it('fills templates without leftover spaces', () => {
    expect(fillTemplate('Hi {name}. {note} Call {phone}.', { name: 'A', note: '', phone: '1' })).toBe('Hi A. Call 1.');
  });
});
