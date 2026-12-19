import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Organisation setup (Z1, 17 Dec 2026): branches with their own admin, departments, doctors, staff, sittings. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const as = (cookie: string) => (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const call = (method: string, url: string, payload?: unknown) => as(admin)(method, url, payload);
const login = async (username: string, password: string) => t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

// a Saturday well ahead, and its weekday position
const nextSecondSaturday = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 1, 1);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1);
  d.setDate(d.getDate() + 7);
  return d.toLocaleDateString('en-CA');
};

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await login('admin', SETUP.admin.password));
});
afterAll(async () => t.close());

describe('organisation setup', () => {
  let main = '';
  let north = '';
  let visiting = '';

  it('starts with the main branch and the owner who sees all branches', async () => {
    const me = (await call('GET', '/api/auth/me')).json().user;
    expect(me.allBranches).toBe(true);
    const org = (await call('GET', '/api/org')).json();
    expect(org.branches).toHaveLength(1);
    expect(org.branches[0]).toMatchObject({ code: 'MAIN', main: true });
    expect(org.steps).toMatchObject({ organisation: false, branches: true, doctors: false });
    main = org.branches[0].id;
  });

  it('saves organisation details', async () => {
    const r = await call('PUT', '/api/org', { name: 'Test Eye Clinic', address: 'Station Road', phone: '02838 222222', gstin: '24ABCDE1234F1Z5', specialties: ['OPH', 'OPT'], branchMode: 'central' });
    expect(r.statusCode).toBe(200);
    expect((await call('GET', '/api/org')).json().steps.organisation).toBe(true);
  });

  it('adds a branch with its own admin, who sees only that branch', async () => {
    const r = await call('POST', '/api/org/branches', { name: 'North branch', code: 'nor', phone: '1234', ownTimings: true, admin: { username: 'north.admin', displayName: 'North Admin', password: 'north-pass-1' } });
    expect(r.statusCode).toBe(200);
    north = r.json().branch.id;
    expect(r.json().branch.code).toBe('NOR');
    expect((await call('POST', '/api/org/branches', { name: 'Again', code: 'NOR' })).statusCode).toBe(409);

    const nc = cookieFrom(await login('north.admin', 'north-pass-1'));
    const me = (await as(nc)('GET', '/api/auth/me')).json().user;
    expect(me).toMatchObject({ branchId: north, allBranches: false });
    const org = (await as(nc)('GET', '/api/org')).json();
    expect(org.branches.map((b: { id: string }) => b.id)).toEqual([north]);
    expect(org.limited).toBe(true);
    // cannot change the main branch, nor switch to it, nor see the owner in Users
    expect((await as(nc)('PUT', `/api/org/branches/${main}`, { name: 'Main', code: 'MAIN' })).statusCode).toBe(403);
    expect((await as(nc)('POST', '/api/auth/branch', { branchId: main })).statusCode).toBe(403);
    const users = (await as(nc)('GET', '/api/users')).json().users.map((u: { username: string }) => u.username);
    expect(users).toEqual(['north.admin']);
  });

  it('lets the owner switch branch for the session', async () => {
    expect((await call('POST', '/api/auth/branch', { branchId: north })).statusCode).toBe(200);
    expect((await call('GET', '/api/auth/me')).json().user.branchId).toBe(north);
    await call('POST', '/api/auth/branch', { branchId: main });
    expect((await call('GET', '/api/auth/me')).json().user.branchId).toBe(main);
  });

  it('adds a department and a visiting doctor without a login', async () => {
    const d = await call('POST', '/api/org/departments', { name: 'Retina', code: 'ret', specialty: 'OPH', branchIds: [main] });
    expect(d.statusCode).toBe(200);
    const r = await call('POST', '/api/org/doctors', {
      title: 'Dr',
      name: 'Visiting Retina',
      qualification: 'MS (Ophth), FVRS',
      registrationNo: 'G-12345',
      council: 'Gujarat Medical Council',
      specialty: 'OPH',
      departmentId: d.json().department.id,
      branchIds: [main],
      kind: 'DRK-03',
      feeRupees: 800,
      slotMinutes: 15,
      login: null,
    });
    expect(r.statusCode).toBe(200);
    visiting = r.json().id;
    const org = (await call('GET', '/api/org')).json();
    expect(org.doctors[0]).toMatchObject({ name: 'Dr Visiting Retina', username: null, kind: 'DRK-03', feeRupees: 800 });
    // listed for booking in the main branch only, and cannot sign in
    const lists = (await call('GET', '/api/lists/core')).json();
    expect(lists.doctors.map((x: { id: string }) => x.id)).toContain(visiting);
    expect(lists.doctorKinds.length).toBeGreaterThan(3);
    expect(lists.sittingPatterns.map((x: { value: string }) => x.value)).toEqual(['weekly', 'nth', 'monthdays', 'dates']);
    const users = (await call('GET', '/api/users')).json().users.map((u: { id: string }) => u.id);
    expect(users).not.toContain(visiting);
  });

  it('adds staff with the access of their designation and an optional login', async () => {
    const r = await call('POST', '/api/org/staff', { name: 'Front Desk', designation: 'STD-01', branchId: main, login: { username: 'desk1', password: 'desk-pass-1' } });
    expect(r.statusCode).toBe(200);
    const c = cookieFrom(await login('desk1', 'desk-pass-1'));
    const me = (await as(c)('GET', '/api/auth/me')).json().user;
    expect(me.grants.find((g: { section: string }) => g.section === 'ACS-01')).toMatchObject({ edit: true });
    expect(me.grants.find((g: { section: string }) => g.section === 'ACS-05')).toBeUndefined();
    const noLogin = await call('POST', '/api/org/staff', { name: 'Ward Helper', designation: 'STD-04', branchId: main, login: null });
    expect(noLogin.statusCode).toBe(200);
    expect((await call('GET', '/api/org')).json().staff).toHaveLength(2);
  });

  it('keeps sittings: 2nd and 4th Saturday for the visiting doctor; books by them', async () => {
    const bad = await call('PUT', '/api/org/sittings', { owner: { doctorId: visiting }, sittings: [{ branchId: main, doctorId: null, pattern: 'nth', weekdays: [6], weeks: [], from: '10:00', to: '13:00' }] });
    expect(bad.statusCode).toBe(400);
    const r = await call('PUT', '/api/org/sittings', {
      owner: { doctorId: visiting },
      sittings: [{ branchId: main, doctorId: null, pattern: 'nth', weekdays: [6], weeks: [2, 4], from: '10:00', to: '11:00', maxPatients: 2 }],
    });
    expect(r.statusCode).toBe(200);
    await call('PUT', '/api/org/sittings', { owner: { branchId: main }, sittings: [{ branchId: null, doctorId: null, pattern: 'weekly', weekdays: [1, 2, 3, 4, 5, 6], from: '09:00', to: '19:00' }] });

    const sat = nextSecondSaturday();
    const day = (await call('GET', `/api/schedule/day?date=${sat}`)).json();
    expect(day.sittings).toHaveLength(1);
    expect(day.sittings[0]).toMatchObject({ doctorId: visiting, from: '10:00', to: '11:00', slotMinutes: 15 });
    expect(day.sittings[0].slots).toHaveLength(4);

    const at = (hhmm: string) => new Date(`${sat}T${hhmm}:00`).toISOString();
    // outside the sitting: asked once, then booked when confirmed
    const out = await call('POST', '/api/appointments', { name: 'Caller', doctorId: visiting, startAt: at('12:00'), minutes: 15 });
    expect(out.statusCode).toBe(409);
    expect(out.json().error).toMatch(/OUTSIDE_SITTING/);
    expect((await call('POST', '/api/appointments', { name: 'Caller', doctorId: visiting, startAt: at('12:00'), minutes: 15, outside: true })).statusCode).toBe(200);
    // inside: fine until the sitting is full (2 patients)
    expect((await call('POST', '/api/appointments', { name: 'A', doctorId: visiting, startAt: at('10:00'), minutes: 15 })).statusCode).toBe(200);
    expect((await call('POST', '/api/appointments', { name: 'B', doctorId: visiting, startAt: at('10:15'), minutes: 15 })).statusCode).toBe(200);
    const full = await call('POST', '/api/appointments', { name: 'C', doctorId: visiting, startAt: at('10:30'), minutes: 15 });
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toMatch(/2 of its 2/);
    const after = (await call('GET', `/api/schedule/day?date=${sat}`)).json().sittings[0];
    expect(after).toMatchObject({ booked: 2, full: true });
    expect(after.slots.filter((s: { free: boolean }) => !s.free).map((s: { time: string }) => s.time)).toEqual(['10:00', '10:15']);

    // next sitting dates for the follow-up box, and the month calendar
    const next = (await call('GET', `/api/schedule/next?doctorId=${visiting}&from=${sat}&n=3`)).json().dates;
    expect(next[0]).toBe(sat);
    expect(next).toHaveLength(3);
    const month = (await call('GET', `/api/schedule?from=${sat.slice(0, 8)}01&to=${sat.slice(0, 8)}28`)).json();
    expect(month.days.length).toBeGreaterThanOrEqual(2);
    expect(month.branchHours).toHaveLength(1);
    expect((await call('GET', '/api/org')).json().steps.timings).toBe(true);
  });

  it('does not check doctors with no sittings, and RUL-133 off books anywhere', async () => {
    const sat = nextSecondSaturday();
    await call('PUT', '/api/rules', { values: { 'RUL-133': false } });
    expect((await call('POST', '/api/appointments', { name: 'D', doctorId: visiting, startAt: new Date(`${sat}T18:00:00`).toISOString(), minutes: 10 })).statusCode).toBe(200);
    await call('PUT', '/api/rules', { values: { 'RUL-133': true } });
  });

  it('gives the print trail: organisation, branch, responsible doctor, who printed', async () => {
    const t1 = (await call('GET', '/api/print/trail?kind=report&ref=G2%20Reports')).json();
    expect(t1).toMatchObject({ on: true, doctorOnPrints: true, branch: { code: 'MAIN' }, by: { username: 'admin', role: 'Owner / admin' }, ref: 'G2 Reports', doctor: null });
    expect(t1.organisation).toMatchObject({ name: 'Test Eye Clinic', gstin: '24ABCDE1234F1Z5', head: 'Dr Admin' });
    // a visit with the visiting doctor: their own details
    const p = (await call('POST', '/api/patients', { patient: { name: 'Trail Patient', sex: 'F', ageYears: 50 }, consent: true, startVisit: { doctorId: visiting } })).json();
    const visitId = p.visit?.id;
    expect(visitId).toBeTruthy();
    const t2 = (await call('GET', `/api/print/trail?kind=visit&id=${visitId}`)).json();
    expect(t2.doctor).toMatchObject({ name: 'Dr Visiting Retina', registrationNo: 'G-12345', profile: true });
    expect(t2.ref).toMatch(/^Patient .* · Visit /);
  });
});
