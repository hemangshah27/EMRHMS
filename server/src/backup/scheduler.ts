import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { backupRun } from '../db/schema.js';
import { dueJob, keyFilePath, runBackup, verifyBackup } from './service.js';
import { readKeyFile } from './crypto.js';

async function lastOk(db: Db, kinds: string[]): Promise<Date | null> {
  const [r] = await db
    .select({ at: backupRun.startedAt })
    .from(backupRun)
    .where(and(inArray(backupRun.status, ['ok', 'pruned']), inArray(backupRun.kind, kinds)))
    .orderBy(desc(backupRun.startedAt))
    .limit(1);
  return r?.at ?? null;
}

/** One scheduler pass: nightly/monthly backup when due, and a monthly restore drill. */
export async function tick(db: Db, config: Config, log: FastifyBaseLogger, now = new Date()): Promise<void> {
  if (!(await readKeyFile(keyFilePath(config)))) return; // not set up yet
  const kind = dueJob(now, await lastOk(db, ['daily', 'monthly']), await lastOk(db, ['monthly']), config.backupHour);
  if (kind) {
    log.info({ kind }, 'scheduled backup starting');
    const r = await runBackup(db, config, kind);
    log.info({ file: r.fileName, bytes: r.bytes }, 'scheduled backup done');
  }

  const [lastVerified] = await db
    .select({ at: backupRun.verifiedAt })
    .from(backupRun)
    .where(isNotNull(backupRun.verifiedAt))
    .orderBy(desc(backupRun.verifiedAt))
    .limit(1);
  if (!lastVerified?.at || now.getTime() - lastVerified.at.getTime() > 30 * 24 * 3600_000) {
    const [latest] = await db.select().from(backupRun).where(eq(backupRun.status, 'ok')).orderBy(desc(backupRun.startedAt)).limit(1);
    if (latest) {
      const v = await verifyBackup(db, config, latest.id);
      log.info({ ok: v.verifyOk, note: v.verifyNote }, 'restore drill');
    }
  }
}

export function startScheduler(db: Db, config: Config, log: FastifyBaseLogger): () => void {
  let busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(db, config, log);
    } catch (e) {
      log.error({ err: e }, 'backup scheduler');
    } finally {
      busy = false;
    }
  };
  const first = setTimeout(go, 30_000);
  const timer = setInterval(go, 5 * 60_000);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
