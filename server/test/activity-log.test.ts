import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { freshApp } from './helpers.js';
import { logActivity, SYSTEM_ACTOR, verifyChain } from '../src/audit/log.js';

let t: Awaited<ReturnType<typeof freshApp>>;
beforeAll(async () => {
  t = await freshApp({ masters: false });
});
afterAll(async () => t.close());

describe('activity log', () => {
  it('chains every entry to the one before', async () => {
    for (let i = 0; i < 5; i++) await logActivity(t.db, SYSTEM_ACTOR, { action: 'test', entity: 'x', entityId: String(i), after: { i } });
    const rows = (await t.db.execute(sql`SELECT seq, prev_hash, hash FROM activity_log ORDER BY seq`)) as unknown as { seq: number; prev_hash: string; hash: string }[];
    expect(rows).toHaveLength(5);
    expect(rows[0]!.prev_hash).toBe('0'.repeat(64));
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    expect(await verifyChain(t.db)).toMatchObject({ ok: true, entries: 5 });
  });

  it('keeps the chain in order when many writers log at once', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => t.db.transaction((tx) => logActivity(tx, SYSTEM_ACTOR, { action: 'parallel', entity: 'x', entityId: String(i) }))),
    );
    expect(await verifyChain(t.db)).toMatchObject({ ok: true, entries: 25 });
  });

  it('refuses UPDATE, DELETE and TRUNCATE', async () => {
    // drizzle wraps the database error; the reason is in .cause
    const refused = async (q: Promise<unknown>) => {
      const e = (await q.then(() => null, (err: unknown) => err)) as { cause?: { message?: string } } | null;
      expect(e?.cause?.message).toMatch(/append-only/);
    };
    await refused(t.db.execute(sql`UPDATE activity_log SET action = 'changed'`));
    await refused(t.db.execute(sql`DELETE FROM activity_log`));
    await refused(t.db.execute(sql`TRUNCATE activity_log`));
  });

  it('hides passwords and keys even if a caller passes them', async () => {
    await logActivity(t.db, SYSTEM_ACTOR, { action: 'test', entity: 'x', after: { password: 'p', nested: { recoveryKey: 'k' }, ok: 1 } });
    const [row] = (await t.db.execute(sql`SELECT after FROM activity_log ORDER BY seq DESC LIMIT 1`)) as unknown as { after: unknown }[];
    expect(row!.after).toEqual({ password: '[hidden]', nested: { recoveryKey: '[hidden]' }, ok: 1 });
  });

  it('detects an entry changed behind its back', async () => {
    // Only a database superuser can switch the guard off; the chain still shows the change.
    await t.db.execute(sql`ALTER TABLE activity_log DISABLE TRIGGER activity_log_no_update`);
    await t.db.execute(sql`UPDATE activity_log SET after = '{"i": 99}' WHERE entity_id = '2' AND action = 'test'`);
    await t.db.execute(sql`ALTER TABLE activity_log ENABLE TRIGGER activity_log_no_update`);
    const check = await verifyChain(t.db);
    expect(check.ok).toBe(false);
    expect(check.firstBadSeq).toBe(3);
  });
});
