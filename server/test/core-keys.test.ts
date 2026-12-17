import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { followUpDate, waNumber } from '../src/routes/keys.js';

/** F1 to F12 keys (each user their own, clinic defaults from CORE "Function keys") and the follow-up message. */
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

describe('function keys', () => {
  it('starts with the clinic defaults from the masters', async () => {
    const r = (await call('GET', '/api/keys')).json();
    expect(r.own).toBe(false);
    expect(r.keys).toMatchObject({ F1: 'appointment', F2: 'new-patient', F3: 'bill', F4: 'bill-add', F5: 'paid-save-message' });
    expect(r.actions.map((a: { code: string }) => a.code)).toContain('FNK-12');
    expect(r.alt).toMatchObject({ H1: 'H', R1: 'Q', R2: 'P', B1: 'B', Z7: 'Y' });
    expect(Object.values(r.alt)).not.toContain('D');
  });

  it("saves a user's own keys, refuses unknown actions, and goes back to defaults", async () => {
    const mine = await call('PUT', '/api/keys', { keys: { F1: 'queue', F9: 'message' } });
    expect(mine.statusCode).toBe(200);
    expect((await call('GET', '/api/keys')).json()).toMatchObject({ own: true, keys: { F1: 'queue', F9: 'message' } });
    expect((await call('PUT', '/api/keys', { keys: { F2: 'format-disk' } })).statusCode).toBe(400);
    await call('PUT', '/api/keys', { keys: {} });
    expect((await call('GET', '/api/keys')).json()).toMatchObject({ own: false, keys: { F1: 'appointment' } });
  });
});

describe('follow-up message', () => {
  it('turns the follow-up interval into a date and a ready WhatsApp text', async () => {
    const reg = await call('POST', '/api/patients', { patient: { name: 'Message Person', sex: 'F', ageYears: 40, mobile: '98250 44444' }, consent: true, startVisit: {} });
    const { patient, visit } = reg.json();
    const none = (await call('GET', `/api/patients/${patient.id}/message?visit=${visit.id}`)).json();
    expect(none.template).toBe('MSG-02');
    expect(none.waNumber).toBe('919825044444');
    const saved = await call('PUT', `/api/visits/${visit.id}/sections/ADV`, { entries: [{ values: [{ field: 'ADV-04', code: 'ADV-04-005' }] }] });
    expect(saved.statusCode).toBe(200);
    const m = (await call('GET', `/api/patients/${patient.id}/message?visit=${visit.id}`)).json();
    expect(m.template).toBe('MSG-01');
    expect(m.dueDate).toBe(followUpDate(visit.visitDate, '2 weeks'));
    expect(m.text).toContain('Message Person');
    expect(m.text).toContain('next check-up');
  });

  it('works out dates and numbers', () => {
    expect(followUpDate('2026-12-16', '1 month')).toBe('2027-01-16');
    expect(followUpDate('2026-12-16', '3 days')).toBe('2026-12-19');
    expect(followUpDate('2026-12-16', 'SOS')).toBeNull();
    expect(waNumber('+91 98250-11111')).toBe('919825011111');
    expect(waNumber('12345')).toBeNull();
  });
});

describe('arranged boxes', () => {
  it('saves and resets one screen for this user', async () => {
    const t2 = await freshApp();
    await t2.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
    const c = cookieFrom(await t2.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
    const go = (method: string, url: string, payload?: object) => t2.app.inject({ method: method as 'GET', url, headers: { cookie: c }, ...(payload ? { payload } : {}) });
    expect((await go('GET', '/api/me/layouts')).json()).toEqual({ layouts: {}, allowed: true });
    const l = { cols: [{ w: 3, boxes: ['patients', 'form'] }, { w: 2, boxes: ['upcoming'] }] };
    expect((await go('PUT', '/api/me/layouts/R2', { layout: l })).statusCode).toBe(200);
    expect((await go('GET', '/api/me/layouts')).json().layouts.R2).toEqual(l);
    expect((await go('PUT', '/api/me/layouts/bad', { layout: l })).statusCode).toBe(400);
    await go('PUT', '/api/me/layouts/R2', { layout: null });
    expect((await go('GET', '/api/me/layouts')).json().layouts).toEqual({});
    await t2.close();
  });
});
