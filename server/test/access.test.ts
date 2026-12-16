import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
beforeAll(async () => {
  t = await freshApp();
});
afterAll(async () => t.close());

const login = async (username: string, password: string) =>
  t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, headers: { 'x-workstation': 'TEST-PC' } });

describe('first run, login and tick-box access', () => {
  it('runs first-run setup once and returns the recovery key once', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
    expect(r.statusCode).toBe(200);
    expect(r.json().recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{3,4}$/);
    const again = await t.app.inject({ method: 'POST', url: '/api/setup', payload: { ...SETUP, admin: { ...SETUP.admin, username: 'other' } } });
    expect(again.statusCode).toBe(409);
  });

  it('refuses a wrong password and logs the attempt', async () => {
    expect((await login('admin', 'nope-nope')).statusCode).toBe(401);
    const ok = await login('admin', SETUP.admin.password);
    expect(ok.statusCode).toBe(200);
    admin = cookieFrom(ok);
    const log = await t.app.inject({ url: '/api/activity', headers: { cookie: admin } });
    const actions = log.json().entries.map((e: { action: string }) => e.action);
    expect(actions).toContain('login.failed');
    expect(actions).toContain('login');
    expect(log.json().entries.find((e: { action: string }) => e.action === 'login').workstation).toBe('TEST-PC');
  });

  it('needs a login for protected pages', async () => {
    expect((await t.app.inject({ url: '/api/users' })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/masters/status' })).statusCode).toBe(401);
  });

  it('creates a receptionist from the template, who cannot open Users or Masters', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { cookie: admin },
      payload: { username: 'reena', displayName: 'Reena', password: 'reception-1', template: 'FAB-ROLE-07' },
    });
    expect(r.statusCode).toBe(200);
    const grants = r.json().user.grants as { section: string; view: boolean; edit: boolean }[];
    expect(grants.map((g) => g.section).sort()).toEqual(['ACS-01', 'ACS-02', 'ACS-07']);

    const reena = cookieFrom(await login('reena', 'reception-1'));
    expect((await t.app.inject({ url: '/api/users', headers: { cookie: reena } })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/api/masters/status', headers: { cookie: reena } })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/api/activity', headers: { cookie: reena } })).statusCode).toBe(403);
  });

  it('applies a changed tick box on the next request (checked on the server)', async () => {
    const users = (await t.app.inject({ url: '/api/users', headers: { cookie: admin } })).json().users as { id: string; username: string }[];
    const reenaId = users.find((u) => u.username === 'reena')!.id;
    const reena = cookieFrom(await login('reena', 'reception-1'));
    const put = await t.app.inject({
      method: 'PUT',
      url: `/api/users/${reenaId}/grants`,
      headers: { cookie: admin },
      payload: { grants: [{ section: 'ACS-09', view: true, edit: false }] },
    });
    expect(put.statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/masters/status', headers: { cookie: reena } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: '/api/masters/reload', headers: { cookie: reena } })).statusCode).toBe(403);
  });

  it('never lets the last admin lose access to Users', async () => {
    const me = (await t.app.inject({ url: '/api/auth/me', headers: { cookie: admin } })).json().user;
    const r = await t.app.inject({ method: 'PUT', url: `/api/users/${me.id}/grants`, headers: { cookie: admin }, payload: { grants: [] } });
    expect(r.statusCode).toBe(409);
    const d = await t.app.inject({ method: 'PATCH', url: `/api/users/${me.id}`, headers: { cookie: admin }, payload: { active: false } });
    expect(d.statusCode).toBe(409);
  });

  it('signs out a user when they are made inactive', async () => {
    const users = (await t.app.inject({ url: '/api/users', headers: { cookie: admin } })).json().users as { id: string; username: string }[];
    const reenaId = users.find((u) => u.username === 'reena')!.id;
    const reena = cookieFrom(await login('reena', 'reception-1'));
    await t.app.inject({ method: 'PATCH', url: `/api/users/${reenaId}`, headers: { cookie: admin }, payload: { active: false } });
    expect((await t.app.inject({ url: '/api/auth/me', headers: { cookie: reena } })).json().user).toBeNull();
    expect((await login('reena', 'reception-1')).statusCode).toBe(401);
  });

  it('shows the masters gate as passed', async () => {
    const s = (await t.app.inject({ url: '/api/masters/status', headers: { cookie: admin } })).json();
    expect(s.gate).toMatchObject({ passed: true, errors: 0, databaseMatchesPack: true });
    expect(s.gate.checkedCodes).toBeGreaterThan(20000);
  });

  it('finds an option by code and filters options to switched-on modules', async () => {
    const c = (await t.app.inject({ url: '/api/masters/code/VIS-02-034', headers: { cookie: admin } })).json();
    expect(c.option.labelEn).toBe('Eye Strain after Reading,TV,Computer');
    const on = (await t.app.inject({ url: '/api/masters/options?field=RX-01&limit=1000', headers: { cookie: admin } })).json().options as { module: string }[];
    expect(on.some((o) => o.module === 'AYU')).toBe(false); // Ayurveda is off by default
    const all = (await t.app.inject({ url: '/api/masters/options?field=RX-01&all=1&limit=1000', headers: { cookie: admin } })).json().options as { module: string }[];
    expect(all.some((o) => o.module === 'AYU')).toBe(true);
  });
});
