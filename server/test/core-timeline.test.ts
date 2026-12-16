import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { timelineReport } from '../src/core/timeline.js';

/** Patient timeline: start and end at each area (ARE codes), and the reports on it (RPT-24, 32-36). */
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

describe('patient timeline', () => {
  it('lists the areas of the switched-on modules, with the waiting limits', async () => {
    const r = (await call('GET', '/api/areas')).json();
    const codes = r.areas.map((a: { code: string }) => a.code);
    expect(codes).toContain('ARE-05');
    expect(codes).not.toContain('ARE-08'); // pharmacy comes with its module
    expect(r).toMatchObject({ waitAmber: 20, waitRed: 40, expectedWait: true });
  });

  it('records each area through the visit: optometry by hand, doctor by Call in, billing by the bill', async () => {
    const p = (
      await call('POST', '/api/patients', {
        patient: {
          name: 'Timeline Patient',
          sex: 'F',
          ageYears: 60,
          mobile: '9825011111',
        },
        consent: true,
      })
    ).json().patient;
    const v = (await call('POST', '/api/visits', { patientId: p.id })).json().visit;
    let q = (await call('GET', '/api/queue')).json().visits.find((r: { visit: { id: string } }) => r.visit.id === v.id);
    expect(q.timeline.area).toBeNull();

    expect((await call('POST', `/api/visits/${v.id}/area`, { area: 'ARE-99' })).statusCode).toBe(400);
    expect((await call('POST', `/api/visits/${v.id}/area`, { area: 'ARE-02' })).statusCode).toBe(200);
    q = (await call('GET', '/api/queue')).json().visits.find((r: { visit: { id: string } }) => r.visit.id === v.id);
    expect(q.timeline.area).toBe('ARE-02');

    await call('POST', `/api/visits/${v.id}/status`, { status: 'VIS-11-003' });
    q = (await call('GET', '/api/queue')).json().visits.find((r: { visit: { id: string } }) => r.visit.id === v.id);
    expect(q.timeline).toMatchObject({ area: 'ARE-05', done: ['ARE-02'] });

    await call('POST', `/api/visits/${v.id}/status`, { status: 'VIS-11-004' });
    q = (await call('GET', '/api/queue')).json().visits.find((r: { visit: { id: string } }) => r.visit.id === v.id);
    expect(q.timeline.area).toBeNull();
    expect(q.timeline.waitingSince).not.toBeNull();

    await call('POST', `/api/visits/${v.id}/area`, { area: 'ARE-07' });
    const b = await call('POST', '/api/bills', {
      patientId: p.id,
      visitId: v.id,
      items: [{ code: 'BL-01-001', rate: 300 }],
    });
    expect(b.statusCode).toBe(200);
    const stays = (await call('GET', `/api/visits/${v.id}/areas`)).json().stays;
    expect(stays.map((s: { area: string }) => s.area)).toEqual(['ARE-02', 'ARE-05', 'ARE-07']);
    expect(stays.every((s: { endedAt: string | null }) => s.endedAt)).toBe(true);

    const rep = (await call('GET', '/api/reports/timeline')).json();
    expect(rep.areas.map((a: { area: string }) => a.area)).toEqual(['ARE-02', 'ARE-05', 'ARE-07']);
    expect(rep.visits[0]).toMatchObject({
      name: 'Timeline Patient',
      areas: ['ARE-02', 'ARE-05', 'ARE-07'],
    });
    expect(rep.visits[0].totalMin).not.toBeNull();
    expect(rep.peak.byHour.reduce((a: number, b: number) => a + b, 0)).toBe(1);
  });

  it('gives a rough expected wait for a new patient', async () => {
    const p = (
      await call('POST', '/api/patients', {
        patient: {
          name: 'Waiting One',
          sex: 'M',
          ageYears: 40,
          mobile: '9825022222',
        },
        consent: true,
      })
    ).json().patient;
    await call('POST', '/api/visits', { patientId: p.id });
    const w = (await call('GET', '/api/queue/expected-wait')).json();
    expect(w).toMatchObject({
      ahead: 1,
      doctors: 1,
      perPatientMin: 10,
      fromTimings: false,
      expectedMin: 10,
    });
  });
});

describe('timeline report sums', () => {
  it('works out waiting, time per area, staff averages and the bottleneck', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 16, 4, m));
    const visits = [
      {
        id: 'v1',
        createdAt: at(0),
        completedAt: at(40),
        status: 'VIS-11-004',
        visitDate: '2026-12-16',
        patientNo: 'A-1',
        name: 'One',
        doctorId: 'd',
      },
      {
        id: 'v2',
        createdAt: at(5),
        completedAt: null,
        status: 'VIS-11-002',
        visitDate: '2026-12-16',
        patientNo: 'A-2',
        name: 'Two',
        doctorId: 'd',
      },
    ];
    const stays = [
      {
        visitId: 'v1',
        area: 'ARE-02',
        startedAt: at(5),
        endedAt: at(15),
        startedBy: 'o',
      },
      {
        visitId: 'v1',
        area: 'ARE-05',
        startedAt: at(25),
        endedAt: at(35),
        startedBy: 'd',
      },
      {
        visitId: 'v2',
        area: 'ARE-02',
        startedAt: at(15),
        endedAt: at(25),
        startedBy: 'o',
      },
    ];
    const areas = [
      { code: 'ARE-02', key: 'optometry', name: 'Optometry', module: 'OPT' },
      { code: 'ARE-05', key: 'doctor', name: 'Doctor', module: 'CORE' },
    ];
    const r = timelineReport(
      visits,
      stays,
      new Map([
        ['o', 'Optom'],
        ['d', 'Doctor'],
      ]),
      areas,
    );
    expect(r.areas).toEqual([
      {
        area: 'ARE-02',
        name: 'Optometry',
        patients: 2,
        avgWait: 7.5,
        avgTime: 10,
        maxTime: 10,
      },
      {
        area: 'ARE-05',
        name: 'Doctor',
        patients: 1,
        avgWait: 10,
        avgTime: 10,
        maxTime: 10,
      },
    ]);
    expect(r.bottleneck).toBe('ARE-05');
    expect(r.visits[0]).toMatchObject({
      totalMin: 40,
      waitMin: 15,
      chairMin: 20,
    });
    expect(r.staff.find((s) => s.name === 'Optom')).toMatchObject({
      patients: 2,
      avgTime: 10,
    });
  });
});
