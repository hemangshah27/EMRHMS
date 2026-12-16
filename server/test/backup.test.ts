import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshApp, SETUP, cookieFrom } from './helpers.js';
import { decryptFile, readHeader, decodeRecoveryKey, encodeRecoveryKey } from '../src/backup/crypto.js';
import { dueJob } from '../src/backup/service.js';

let t: Awaited<ReturnType<typeof freshApp>>;
let admin = '';
let recoveryKey = '';
let file = '';
beforeAll(async () => {
  t = await freshApp({ masters: false });
  recoveryKey = (await t.app.inject({ method: 'POST', url: '/api/setup', payload: SETUP })).json().recoveryKey;
  admin = cookieFrom(await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: SETUP.admin.password } }));
});
afterAll(async () => t.close());

describe('encrypted backups', () => {
  it('takes a backup, encrypted, with a manifest', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/backups/run', headers: { cookie: admin } });
    expect(r.statusCode).toBe(200);
    const run = r.json().run;
    expect(run.status).toBe('ok');
    file = join(t.config.backupDir, run.fileName);
    const raw = await readFile(file);
    expect(raw.subarray(0, 8).toString()).toBe('AVCBAK01');
    expect(raw.includes(Buffer.from('PGDMP'))).toBe(false); // the dump is not readable as is
    const { header } = await readHeader(file);
    expect(header.manifest.counts.users).toBe(1);
  });

  it('passes the restore check', async () => {
    const list = (await t.app.inject({ url: '/api/backups', headers: { cookie: admin } })).json();
    const v = await t.app.inject({ method: 'POST', url: `/api/backups/${list.runs[0].id}/verify`, headers: { cookie: admin } });
    expect(v.json().run.verifyOk).toBe(true);
    expect(list.overdue).toBe(false);
  });

  it('opens with the printed recovery key alone, and not with a wrong one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'avc-restore-'));
    const h = await decryptFile(file, join(dir, 'ok.dump'), { recoveryKeyText: recoveryKey.toLowerCase() });
    expect((await readFile(join(dir, 'ok.dump'))).subarray(0, 5).toString()).toBe('PGDMP');
    expect(h.manifest.kind).toBe('manual');
    const wrong = encodeRecoveryKey(Buffer.alloc(32, 7));
    await expect(decryptFile(file, join(dir, 'bad.dump'), { recoveryKeyText: wrong })).rejects.toThrow(/key is wrong|changed/);
  });

  it('refuses a backup file that was changed', async () => {
    const raw = await readFile(file);
    raw[raw.length - 100]! ^= 0xff;
    const bad = join(await mkdtemp(join(tmpdir(), 'avc-bad-')), 'bad.avcbak');
    await writeFile(bad, raw);
    await expect(decryptFile(bad, `${bad}.dump`, { recoveryKeyText: recoveryKey })).rejects.toThrow();
  });

  it('confirms the recovery key without revealing it', async () => {
    const ok = await t.app.inject({ method: 'POST', url: '/api/backups/check-recovery-key', headers: { cookie: admin }, payload: { recoveryKey } });
    expect(ok.json().ok).toBe(true);
    const no = await t.app.inject({ method: 'POST', url: '/api/backups/check-recovery-key', headers: { cookie: admin }, payload: { recoveryKey: 'AAAA' } });
    expect(no.json().ok).toBe(false);
  });
});

describe('recovery key text', () => {
  it('round-trips and forgives look-alike letters', () => {
    const k = Buffer.from(Array.from({ length: 32 }, (_, i) => i * 7));
    const text = encodeRecoveryKey(k);
    expect(decodeRecoveryKey(text)).toEqual(k);
    expect(decodeRecoveryKey(text.replace(/1/g, 'l').replace(/0/g, 'o').replace(/-/g, ' '))).toEqual(k);
  });
});

describe('backup schedule', () => {
  const at = (s: string) => new Date(s);
  it('makes the first backup of a month the monthly archive', () => {
    expect(dueJob(at('2026-12-16T22:00:00'), at('2026-12-15T21:05:00'), at('2026-12-01T21:00:00'), 21)).toBe('daily');
    expect(dueJob(at('2027-01-01T21:30:00'), at('2026-12-31T21:05:00'), at('2026-12-01T21:00:00'), 21)).toBe('monthly');
  });
  it('waits until the nightly slot, and catches up a missed night', () => {
    expect(dueJob(at('2026-12-16T15:00:00'), at('2026-12-15T21:05:00'), at('2026-12-01T21:00:00'), 21)).toBeNull();
    expect(dueJob(at('2026-12-16T09:00:00'), at('2026-12-14T21:05:00'), at('2026-12-01T21:00:00'), 21)).toBe('daily');
    expect(dueJob(at('2026-12-16T09:00:00'), null, null, 21)).toBe('monthly');
  });
});
