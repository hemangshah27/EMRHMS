import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';

/** Family linking: a shared mobile number is a family, not a duplicate (FRL relations). */
let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
const call = (method: string, url: string, payload?: unknown) =>
  t.app.inject({
    method: method as 'GET',
    url,
    headers: { cookie: admin },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

beforeAll(async () => {
  t = await freshApp();
  await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP });
  admin = cookieFrom(
    await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: SETUP.admin.password },
    }),
  );
});
afterAll(async () => t.close());

describe('family linking', () => {
  it('lists the relations from the masters', async () => {
    const r = (await call('GET', '/api/lists/core')).json().familyRelations;
    expect(r[0]).toMatchObject({ code: 'FRL-01', label: 'Main member (self)' });
    expect(r.find((x: { code: string }) => x.code === 'FRL-03').label).toBe('Wife');
  });

  it('shows patients on the same number and attaches the new one to their family', async () => {
    const head = (
      await call('POST', '/api/patients', {
        patient: {
          name: 'Ramesh Family',
          sex: 'M',
          ageYears: 50,
          mobile: '9825030303',
          address: '12 Station Road',
          city: 'Mundra',
        },
        consent: true,
      })
    ).json().patient;
    const same = (await call('GET', '/api/patients/same-mobile?mobile=%2B91%2098250%2030303')).json().patients;
    expect(same.map((p: { id: string }) => p.id)).toEqual([head.id]);

    const wife = await call('POST', '/api/patients', {
      patient: {
        name: 'Sita Family',
        sex: 'F',
        ageYears: 47,
        mobile: '9825030303',
        address: '12 Station Road',
        city: 'Mundra',
      },
      consent: true,
      family: { withPatientId: head.id, relation: 'FRL-03' },
    });
    expect(wife.statusCode).toBe(200);
    expect(wife.json().patient.familyRelation).toBe('FRL-03');

    const f = (await call('GET', `/api/patients/${wife.json().patient.id}/family`)).json().family;
    expect(f.headPatientId).toBe(head.id);
    expect(f.members.map((m: { name: string; relation: string }) => [m.name, m.relation])).toEqual([
      ['Ramesh Family', 'FRL-01'],
      ['Sita Family', 'FRL-03'],
    ]);

    // the son registered later is attached through the wife: same family, relation to the main member
    const son = (
      await call('POST', '/api/patients', {
        patient: {
          name: 'Raj Family',
          sex: 'M',
          ageYears: 20,
          mobile: '9825030303',
        },
        consent: true,
      })
    ).json().patient;
    expect(
      (
        await call('POST', `/api/patients/${son.id}/family`, {
          withPatientId: wife.json().patient.id,
          relation: 'FRL-04',
        })
      ).json().family.members,
    ).toHaveLength(3);

    expect((await call('DELETE', `/api/patients/${head.id}/family`)).statusCode).toBe(409);
    expect((await call('DELETE', `/api/patients/${son.id}/family`)).statusCode).toBe(200);
    expect((await call('GET', `/api/patients/${head.id}/family`)).json().family.members).toHaveLength(2);
  });
});
