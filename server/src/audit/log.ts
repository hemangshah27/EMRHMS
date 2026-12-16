import { desc, lt, sql } from 'drizzle-orm';
import type { ActivityEntry } from '@avc/shared';
import type { DbOrTx } from '../db/index.js';
import { activityLog } from '../db/schema.js';

export interface Actor {
  userId: string | null;
  username: string | null;
  organisationId: string | null;
  branchId: string | null;
  workstation: string | null;
  ip: string | null;
}

export const SYSTEM_ACTOR: Actor = {
  userId: null,
  username: 'system',
  organisationId: null,
  branchId: null,
  workstation: null,
  ip: null,
};

export interface LogEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  section?: string | null;
  before?: unknown;
  after?: unknown;
}

/** Strip values that must never reach the log. */
function scrub(v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(scrub);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (/password|token|secret|recovery|datakey/i.test(k)) out[k] = '[hidden]';
    else out[k] = scrub(val);
  }
  return out;
}

/**
 * Append one entry. Call it inside the same transaction as the change it records,
 * so a change and its log entry are saved together or not at all.
 */
export async function logActivity(db: DbOrTx, actor: Actor, e: LogEntry): Promise<void> {
  await db.insert(activityLog).values({
    organisationId: actor.organisationId,
    branchId: actor.branchId,
    userId: actor.userId,
    username: actor.username,
    workstation: actor.workstation,
    ip: actor.ip,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    section: e.section ?? null,
    before: scrub(e.before ?? null),
    after: scrub(e.after ?? null),
  });
}

export async function listActivity(db: DbOrTx, opts: { limit?: number; beforeSeq?: number } = {}): Promise<ActivityEntry[]> {
  const rows = await db
    .select()
    .from(activityLog)
    .where(opts.beforeSeq ? lt(activityLog.seq, opts.beforeSeq) : undefined)
    .orderBy(desc(activityLog.seq))
    .limit(Math.min(opts.limit ?? 100, 500));
  return rows.map((r) => ({
    seq: r.seq,
    at: r.at.toISOString(),
    userId: r.userId,
    username: r.username,
    workstation: r.workstation,
    action: r.action,
    entity: r.entity,
    entityId: r.entityId,
    section: r.section,
    before: r.before,
    after: r.after,
    hash: r.hash,
  }));
}

export interface ChainCheck {
  ok: boolean;
  entries: number;
  firstBadSeq: number | null;
  reason: string | null;
}

/** Recompute every hash in order and confirm each entry points at the one before it. */
export async function verifyChain(db: DbOrTx): Promise<ChainCheck> {
  const rows = (await db.execute(sql`
    SELECT seq, prev_hash, hash,
           activity_log_row_hash(prev_hash, activity_log) AS recomputed,
           lag(hash) OVER (ORDER BY seq) AS previous
    FROM activity_log ORDER BY seq
  `)) as unknown as { seq: string | number; prev_hash: string; hash: string; recomputed: string; previous: string | null }[];
  const genesis = '0'.repeat(64);
  for (const r of rows) {
    const expectedPrev = r.previous ?? genesis;
    if (r.prev_hash !== expectedPrev) {
      return { ok: false, entries: rows.length, firstBadSeq: Number(r.seq), reason: 'link to the previous entry is broken (an entry was removed or reordered)' };
    }
    if (r.recomputed !== r.hash) {
      return { ok: false, entries: rows.length, firstBadSeq: Number(r.seq), reason: 'entry content does not match its hash (it was changed)' };
    }
  }
  return { ok: true, entries: rows.length, firstBadSeq: null, reason: null };
}
