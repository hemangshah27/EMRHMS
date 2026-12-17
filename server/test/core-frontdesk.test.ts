import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Front desk (PR B): staff notes, mobile history, quick re-visit, planner, one-box search, favourites, problems, referrals. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie: admin }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const setRule = (code: string, value: boolean | number) => call('PUT', '/api/rules', { values: { [code]: value } });

let pid = '';
let revisitId = '';

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
  const reg = await call('POST', '/api/patients', {
    patient: { name: 'Desk Person', sex: 'M', ageYears: 61, mobile: '98250 55555', allergies: 'Sulfa', riskNote: 'On blood thinners', referralType: null, referredBy: 'Dr Mehta' },
    consent: true,
  });
  expect(reg.statusCode).toBe(200);
  pid = reg.json().patient.id;
});
afterAll(async () => t.close());

describe('staff notes (RUL-036)', () => {
  it('adds, lists and marks a note done', async () => {
    const add = await call('POST', `/api/patients/${pid}/notes`, { note: 'Bring old glasses next time' });
    expect(add.statusCode).toBe(200);
    const nid = add.json().note.id;
    expect((await call('GET', `/api/patients/${pid}/notes`)).json().notes).toHaveLength(1);
    await call('POST', `/api/patients/${pid}/notes/${nid}/done`, {});
    expect((await call('GET', `/api/patients/${pid}/notes`)).json().notes).toHaveLength(0);
    expect((await call('GET', `/api/patients/${pid}/notes?all=1`)).json().notes).toHaveLength(1);
  });

  it('is refused when switched off', async () => {
    await setRule('RUL-036', false);
    expect((await call('POST', `/api/patients/${pid}/notes`, { note: 'x' })).statusCode).toBe(403);
    expect((await call('GET', `/api/patients/${pid}/notes`)).json()).toMatchObject({ on: false });
    await setRule('RUL-036', true);
  });
});

describe('high-risk note and mobile history (RUL-037)', () => {
  it('keeps the risk note and records a changed mobile, found again by the old number', async () => {
    const p = (await call('GET', `/api/patients/${pid}`)).json().patient;
    expect(p.riskNote).toBe('On blood thinners');
    const put = await call('PUT', `/api/patients/${pid}`, { name: p.name, sex: p.sex, dob: p.dob, mobile: '98250 66666', allergies: p.allergies, riskNote: p.riskNote, referredBy: p.referredBy });
    expect(put.statusCode).toBe(200);
    const h = (await call('GET', `/api/patients/${pid}/mobile-history`)).json();
    expect(h.changes).toHaveLength(1);
    expect(h.changes[0]).toMatchObject({ field: 'mobile', oldValue: '9825055555', newValue: '9825066666' });
    const s = (await call('GET', '/api/search?q=9825055555')).json();
    expect(s.oldMobiles.map((r: { id: string }) => r.id)).toContain(pid);
  });
});

describe('quick re-visit (RUL-070) and day planner (RUL-071)', () => {
  it('adds the patient to the queue with the last reasons and shows it in the planner', async () => {
    const first = await call('POST', '/api/visits', { patientId: pid, reasons: ['VIS-01-001'] });
    expect(first.statusCode).toBe(200);
    await call('POST', `/api/visits/${first.json().visit.id}/cancel`, { reason: 'Test re-visit' });
    const last = (await call('GET', `/api/patients/${pid}/last-visit`)).json().last;
    expect(last.reasons).toBe('VIS-01-001');
    const again = await call('POST', `/api/patients/${pid}/revisit`, {});
    expect(again.statusCode).toBe(200);
    expect(again.json().visit.reasons).toBe('VIS-01-001');
    revisitId = again.json().visit.id;
    expect((await call('POST', `/api/patients/${pid}/revisit`, {})).statusCode).toBe(409);
    const plan = (await call('GET', '/api/planner')).json();
    expect(plan.visits.map((v: { patientId: string }) => v.patientId)).toContain(pid);
    await setRule('RUL-071', false);
    expect((await call('GET', '/api/planner')).statusCode).toBe(403);
    await setRule('RUL-071', true);
  });
});

describe('one-box search (RUL-039)', () => {
  it('finds patients by name and mobile, bills by number, patients by diagnosis', async () => {
    expect((await call('GET', '/api/search?q=Desk')).json().patients[0].id).toBe(pid);
    expect((await call('GET', '/api/search?q=66666')).json().patients[0].id).toBe(pid);
    const opts = (await call('GET', '/api/lists/options?field=DX-01&q=cataract')).json();
    const code = (opts.options ?? opts)[0]?.code ?? (opts.options ?? opts)[0]?.optionCode;
    expect(code).toBeTruthy();
    const saved = await call('PUT', `/api/visits/${revisitId}/sections/DX`, { entries: [{ values: [{ field: 'DX-01', code, eye: 'RE' }] }] });
    expect(saved.statusCode).toBe(200);
    const d = (await call('GET', '/api/search?q=cataract')).json();
    expect(d.diagnoses.map((r: { patientId: string }) => r.patientId)).toContain(pid);
    await setRule('RUL-039', false);
    expect((await call('GET', '/api/search?q=Desk')).json()).toMatchObject({ on: false, patients: [] });
    await setRule('RUL-039', true);
  });
});

describe('favourites (RUL-072) and Report a problem (RUL-069)', () => {
  it('saves favourites and refuses odd entries', async () => {
    expect((await call('PUT', '/api/me/favourites', { favourites: ['/queue', 'action:new-patient', '/queue'] })).json().favourites).toEqual(['/queue', 'action:new-patient']);
    expect((await call('GET', '/api/me/favourites')).json()).toMatchObject({ on: true, favourites: ['/queue', 'action:new-patient'] });
    expect((await call('PUT', '/api/me/favourites', { favourites: ['javascript:alert(1)'] })).statusCode).toBe(400);
  });

  it('takes a problem report with a picture, lists it for the admin and closes it', async () => {
    const pic = 'data:image/png;base64,iVBORw0KGgo=';
    const r = await call('POST', '/api/problems', { note: 'Bill total looks wrong', path: '/billing/new', screen: 'B1', patientId: pid, picture: pic });
    expect(r.statusCode).toBe(200);
    const list = (await call('GET', '/api/problems')).json().problems;
    expect(list[0]).toMatchObject({ screen: 'B1', hasPicture: true, patientName: 'Desk Person' });
    expect((await call('GET', `/api/problems/${list[0].id}/picture`)).json().picture).toBe(pic);
    await call('POST', `/api/problems/${list[0].id}/close`, { reply: 'Fixed the rate' });
    expect((await call('GET', '/api/problems')).json().problems).toHaveLength(0);
    expect((await call('POST', '/api/problems', { note: 'x', path: '/' })).statusCode).toBe(400);
  });
});

describe('referral sources report (RPT-37)', () => {
  it('counts new patients by referrer', async () => {
    const res = await call('GET', '/api/reports/referrals');
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.rows.find((x: { referredBy: string }) => x.referredBy === 'Dr Mehta')?.patients).toBe(1);
  });
});
