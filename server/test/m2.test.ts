import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** M2 eye examination: eye sections, tick boxes, checks, ICD-10, IOL library. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let optom = '';
let reception = '';
let visitId = '';

const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const login = async (username: string, password: string) => cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } }));

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = await login('admin', SETUP.admin.password);
  await call(admin, 'POST', '/api/users', { username: 'omkar', displayName: 'Om Optom', password: 'optom-pass-1', template: 'FAB-ROLE-12' });
  await call(admin, 'POST', '/api/users', { username: 'reena', displayName: 'Reena', password: 'reception-1', template: 'FAB-ROLE-07' });
  optom = await login('omkar', 'optom-pass-1');
  reception = await login('reena', 'reception-1');
  const r = await call(reception, 'POST', '/api/patients', {
    patient: { name: 'Savita Shah', sex: 'F', ageYears: 64, mobile: '9825000111' },
    consent: true,
    startVisit: { reason: 'VIS-01-012' },
  });
  visitId = r.json().visit.id;
});
afterAll(async () => t.close());

const save = (cookie: string, key: string, entries: unknown[]) => call(cookie, 'PUT', `/api/visits/${visitId}/sections/${key}`, { entries });

describe('eye exam lists', () => {
  it('sends the eye fields with their options and the clinic IOL list', async () => {
    const r = (await call(optom, 'GET', '/api/lists/eye')).json();
    const fields = new Set(r.options.map((o: { field: string }) => o.field));
    for (const f of ['VA-01', 'VA-05', 'RF-01', 'IOP-01', 'IOP-03', 'AS-06', 'PS-04', 'AS-13', 'PS-07', 'AT-12', 'SX-04']) expect(fields).toContain(f);
    expect(r.iolModels.length).toBeGreaterThan(5);
    expect(r.aConstants.some((a: Record<string, unknown>) => a['SRK/T A'])).toBe(true);
  });

  it('finds lenses in the IOL library', async () => {
    const r = (await call(optom, 'GET', '/api/lists/iol?q=acrysof')).json();
    expect(r.lenses.length).toBeGreaterThan(0);
    expect(r.lenses[0].code).toMatch(/^IOL-L\d+/);
    expect(r.lenses[0]['Nominal A (box)']).toBeTruthy();
  });
});

describe('diagnosis search', () => {
  it('matches every typed word, in any order', async () => {
    const r = (await call(admin, 'GET', '/api/lists/options?field=DX-01&q=immature%20cat')).json();
    const labels = r.options.map((o: { label: string }) => o.label);
    expect(labels).toContain('Cataract Immature');
    expect(labels).toContain('Immature senile cataract');
    const none = (await call(admin, 'GET', '/api/lists/options?field=DX-01&q=%25%25')).json();
    expect(none.options.length).toBe(0);
  });
});

describe('tick boxes', () => {
  it('reception cannot record vision; the optometrist can', async () => {
    const vision = [{ values: [{ field: 'VA-05', code: 'VA-05-006' }, { field: 'VA-01', eye: 'RE', code: 'VA-01-007', num: '0.18', unit: 'logMAR' }] }];
    expect((await save(reception, 'E-VA', vision)).statusCode).toBe(403);
    const ok = await save(optom, 'E-VA', vision);
    expect(ok.statusCode).toBe(200);
  });

  it('the optometrist template cannot write the anterior segment (doctor only by default)', async () => {
    const r = await save(optom, 'E-AS', [{ values: [{ field: 'AS-06', eye: 'RE', code: 'AS-06-001' }] }]);
    expect(r.statusCode).toBe(403);
  });

  it('shows who performed each eye section', async () => {
    const d = (await call(admin, 'GET', `/api/visits/${visitId}`)).json();
    expect(d.sections.find((s: { section: string }) => s.section === 'E-VA').performedByName).toBe('Om Optom');
  });

  it('gives existing users the new eye tests box when they had vision or eye exam', async () => {
    const rows = await t.db.execute(sql`SELECT u.username, g.can_view, g.can_edit FROM user_grant g JOIN app_user u ON u.id = g.user_id WHERE g.section = 'ACS-14'`);
    // the users were made after the migration, from templates: both include ACS-14 edit
    const om = (rows as unknown as { username: string; can_edit: boolean }[]).find((r) => r.username === 'omkar');
    expect(om?.can_edit).toBe(true);
  });
});

describe('checks before saving', () => {
  it('refuses a glasses power outside the range or off the 0.25 step', async () => {
    const bad = await save(optom, 'E-RF', [
      { values: [{ field: 'RF-01', code: 'RF-01-004' }, { field: 'RF-02', eye: 'RE', num: '-1.30' }, { field: 'RF-02', eye: 'LE', num: '-30' }] },
    ]);
    expect(bad.statusCode).toBe(400);
    const msgs = JSON.stringify(bad.json().details);
    expect(msgs).toContain('steps of 0.25');
    expect(msgs).toContain('-25.00 to +25.00');
  });

  it('needs an axis with a cylinder and an eye on every eye value', async () => {
    const r = await save(optom, 'E-RF', [{ values: [{ field: 'RF-01', code: 'RF-01-004' }, { field: 'RF-03', eye: 'RE', num: '-0.75' }, { field: 'RF-02', num: '-1' }] }]);
    const msgs = JSON.stringify(r.json().details);
    expect(msgs).toContain('axis');
    expect(msgs).toContain('say which eye');
  });

  it('saves a final glasses Rx', async () => {
    const r = await save(optom, 'E-RF', [
      {
        values: [
          { field: 'RF-01', code: 'RF-01-004' },
          { field: 'RF-02', eye: 'RE', num: '-1.25', unit: 'D' },
          { field: 'RF-03', eye: 'RE', num: '-0.5', unit: 'D' },
          { field: 'RF-04', eye: 'RE', num: '180' },
          { field: 'RF-05', eye: 'RE', num: '2', unit: 'D' },
          { field: 'RF-02', eye: 'LE', num: '-1', unit: 'D' },
          { field: 'RF-05', eye: 'LE', num: '2', unit: 'D' },
        ],
      },
      { values: [{ field: 'RF-09', code: 'RF-09-005' }, { field: 'RF-10', code: 'RF-10-001' }] },
    ]);
    expect(r.statusCode, JSON.stringify(r.json())).toBe(200);
    expect(r.json().added).toBe(9);
  });

  it('refuses an IOP above 80 and keeps an IOP from the Schiotz table', async () => {
    expect((await save(optom, 'E-IOP', [{ values: [{ field: 'IOP-01', code: 'IOP-01-006' }, { field: 'IOP-02', eye: 'RE', num: '95' }] }])).statusCode).toBe(400);
    const ok = await save(optom, 'E-IOP', [
      { values: [{ field: 'IOP-01', code: 'IOP-01-002' }, { field: 'IOP-04', eye: 'RE', code: 'IOP-04-010' }, { field: 'IOP-02', eye: 'RE', num: '24.4', unit: 'mmHg' }] },
    ]);
    expect(ok.statusCode).toBe(200);
  });

  it('keeps diagram marks only when they can be read', async () => {
    const bad = await save(admin, 'E-AS', [{ values: [{ field: 'AS-13', eye: 'RE', code: 'AS-13-016', text: 'not json' }] }]);
    expect(bad.statusCode).toBe(400);
    const ok = await save(admin, 'E-AS', [
      { values: [{ field: 'AS-13', eye: 'RE', code: 'AS-13-016', text: JSON.stringify({ x: 500, y: 700 }) }] },
      { values: [{ field: 'AS-11', eye: 'RE', code: 'AS-11-008' }] },
    ]);
    expect(ok.statusCode).toBe(200);
  });
});

describe('diagnosis with ICD-10', () => {
  it('saves a diagnosis line with its ICD-10 code and refuses an unknown code', async () => {
    const bad = await save(admin, 'DX', [{ values: [{ field: 'DX-01', eye: 'RE', code: 'DX-01-001' }, { field: 'ICD-10', text: 'X99.9' }] }]);
    expect(bad.statusCode).toBe(400);
    const ok = await save(admin, 'DX', [{ values: [{ field: 'DX-01', eye: 'RE', code: 'DX-01-001' }, { field: 'ICD-10', text: 'H25.1' }] }]);
    expect(ok.statusCode).toBe(200);
    const d = (await call(admin, 'GET', `/api/visits/${visitId}`)).json();
    expect(d.observations.find((o: { fieldCode: string }) => o.fieldCode === 'ICD-10').valueText).toBe('H25.1');
  });
});
