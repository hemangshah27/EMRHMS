import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PatientInput } from '@avc/shared';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Core review: small form lists come from CORE "Form lists" (codes), not from the screens. */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('form lists in the CORE masters', () => {
  it('serves sex, blood group, appointment length and cancel reasons with codes', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/lists/core', headers: { cookie: admin } });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.sexes.map((x: { code: string; value: string }) => `${x.code}=${x.value}`)).toEqual(['SEX-01=M', 'SEX-02=F', 'SEX-03=O']);
    expect(d.bloodGroups).toHaveLength(8);
    expect(d.appointmentLengths.map((x: { value: string }) => x.value)).toEqual(['5', '10', '15', '20', '30']);
    expect(d.visitCancelReasons[0].code).toBe('VCX-01');
    expect(d.billCancelReasons[0].code).toBe('BCX-01');
  });

  it('stores what the masters say a record saves (so older records stay valid)', async () => {
    const d = (await t.app.inject({ method: 'GET', url: '/api/lists/core', headers: { cookie: admin } })).json();
    for (const s of d.sexes) expect(PatientInput.safeParse({ name: 'Test Person', sex: s.value, ageYears: 40 }).success).toBe(true);
    for (const b of d.bloodGroups) expect(PatientInput.safeParse({ name: 'Test Person', sex: 'M', ageYears: 40, bloodGroup: b.value }).success).toBe(true);
  });
});
