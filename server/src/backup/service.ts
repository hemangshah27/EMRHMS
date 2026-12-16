import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, sql } from 'drizzle-orm';
import { SECTION } from '@avc/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { backupRun, masterPack } from '../db/schema.js';
import { logActivity, SYSTEM_ACTOR, type Actor } from '../audit/log.js';
import { decryptFile, encryptFile, readKeyFile, sha256File, type BackupManifest, type KeyFile } from './crypto.js';

export type BackupKind = 'daily' | 'monthly' | 'manual';

export function keyFilePath(config: Config): string {
  return join(config.dataDir, 'keys', 'backup-key.json');
}

function bin(config: Config, name: string): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return config.pgBinDir ? join(config.pgBinDir, exe) : exe;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim().slice(0, 500)}`))));
  });
}

/** pg tools read the password from PGPASSWORD; keep it off the command line. */
function pgArgs(databaseUrl: string): { args: string[]; env: NodeJS.ProcessEnv; dbName: string } {
  const u = new URL(databaseUrl);
  const env: NodeJS.ProcessEnv = {};
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const args = ['-h', u.hostname || 'localhost', '-p', u.port || '5432'];
  if (u.username) args.push('-U', decodeURIComponent(u.username));
  return { args, env, dbName: decodeURIComponent(u.pathname.replace(/^\//, '')) };
}

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
}

async function counts(db: Db): Promise<Record<string, number>> {
  const rows = (await db.execute(sql`
    SELECT
      (SELECT count(*) FROM app_user)::int AS users,
      (SELECT count(*) FROM activity_log)::int AS activity_entries,
      (SELECT count(*) FROM master_option)::int AS master_options,
      (SELECT count(*) FROM patient)::int AS patients,
      (SELECT count(*) FROM visit)::int AS visits,
      (SELECT count(*) FROM bill)::int AS bills
  `)) as unknown as Record<string, number>[];
  return rows[0] ?? {};
}

/**
 * Take one encrypted backup: pg_dump (custom format) to a temp file, encrypt it into the
 * backup folder, copy to any extra folders (USB drive) that exist, prune old files, log it.
 */
export async function runBackup(db: Db, config: Config, kind: BackupKind, actor: Actor = SYSTEM_ACTOR) {
  const keyFile = await readKeyFile(keyFilePath(config));
  if (!keyFile) throw new Error('Backups are not set up yet: finish first-run setup to create the backup key.');

  const [runRow] = await db.insert(backupRun).values({ kind, status: 'running', startedBy: actor.userId }).returning();
  const id = runRow!.id;
  const tmp = await mkdtemp(join(tmpdir(), 'avc-backup-'));
  try {
    await mkdir(config.backupDir, { recursive: true });
    const { args, env, dbName } = pgArgs(config.databaseUrl);
    const dump = join(tmp, 'db.dump');
    await run(bin(config, 'pg_dump'), [...args, '-d', dbName, '-Fc', '-Z', '6', '-f', dump], env);

    const [pack] = await db.select({ v: masterPack.version }).from(masterPack).where(eq(masterPack.isCurrent, true)).limit(1);
    const now = new Date();
    const manifest: BackupManifest = {
      createdAt: now.toISOString(),
      kind,
      appVersion: config.appVersion,
      mastersVersion: pack?.v ?? null,
      database: dbName,
      dumpSha256: await sha256File(dump),
      dumpBytes: (await stat(dump)).size,
      counts: await counts(db),
      files: [],
    };
    // Never reuse a name: two backups in the same second (e.g. the safety backup taken just
    // before a restore) must not overwrite each other.
    let fileName = `avc-${kind}-${stamp(now)}.avcbak`;
    for (let n = 2; existsSync(join(config.backupDir, fileName)); n++) fileName = `avc-${kind}-${stamp(now)}-${n}.avcbak`;
    const out = join(config.backupDir, fileName);
    await encryptFile(dump, out, keyFile, manifest);
    const fileSha = await sha256File(out);
    const bytes = (await stat(out)).size;

    const copies: string[] = [];
    for (const dir of config.backupCopyDirs) {
      if (!existsSync(dir)) continue; // USB drive not plugged in
      try {
        await copyFile(out, join(dir, fileName));
        copies.push(dir);
      } catch {
        /* a failed copy does not fail the backup; it shows in the copies list */
      }
    }

    const [done] = await db
      .update(backupRun)
      .set({ status: 'ok', finishedAt: new Date(), fileName, bytes, sha256: fileSha, manifest, copies })
      .where(eq(backupRun.id, id))
      .returning();
    await logActivity(db, actor, {
      action: 'backup.run',
      entity: 'backup',
      entityId: id,
      section: SECTION.backups,
      after: { kind, fileName, bytes, copies, mastersVersion: manifest.mastersVersion },
    });
    await prune(db, config);
    return done!;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.update(backupRun).set({ status: 'failed', finishedAt: new Date(), error: message }).where(eq(backupRun.id, id));
    await logActivity(db, actor, { action: 'backup.failed', entity: 'backup', entityId: id, section: SECTION.backups, after: { kind, error: message } });
    throw e;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/**
 * Restore drill (light): decrypt the backup to a temp file, check its checksum, and ask
 * pg_restore to read its table of contents. A full restore into a scratch database is M1.
 */
export async function verifyBackup(db: Db, config: Config, id: string, actor: Actor = SYSTEM_ACTOR) {
  const [row] = await db.select().from(backupRun).where(eq(backupRun.id, id));
  if (!row?.fileName) throw new Error('No such backup');
  const keyFile = (await readKeyFile(keyFilePath(config))) as KeyFile;
  const tmp = await mkdtemp(join(tmpdir(), 'avc-verify-'));
  let ok = false;
  let note = '';
  try {
    const plain = join(tmp, 'db.dump');
    await decryptFile(join(config.backupDir, row.fileName), plain, { keyFile });
    const toc = await run(bin(config, 'pg_restore'), ['--list', plain]);
    const tables = (toc.match(/ TABLE DATA /g) ?? []).length;
    ok = tables > 0;
    note = ok ? `Opened and checked: ${tables} tables` : 'Opened, but no table data found';
  } catch (e) {
    note = e instanceof Error ? e.message : String(e);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  const [updated] = await db
    .update(backupRun)
    .set({ verifiedAt: new Date(), verifyOk: ok, verifyNote: note })
    .where(eq(backupRun.id, id))
    .returning();
  await logActivity(db, actor, { action: 'backup.verify', entity: 'backup', entityId: id, section: SECTION.backups, after: { ok, note } });
  return updated!;
}

/** Keep the newest N daily and N monthly files; manual ones count as daily. */
export async function prune(db: Db, config: Config): Promise<string[]> {
  const removed: string[] = [];
  const runs = await db.select().from(backupRun).where(eq(backupRun.status, 'ok')).orderBy(desc(backupRun.startedAt));
  const keep = { daily: config.backupKeepDaily, manual: config.backupKeepDaily, monthly: config.backupKeepMonthly } as Record<string, number>;
  const seen: Record<string, number> = {};
  for (const r of runs) {
    const group = r.kind === 'monthly' ? 'monthly' : 'daily';
    seen[group] = (seen[group] ?? 0) + 1;
    if (seen[group]! > (keep[r.kind] ?? config.backupKeepDaily) && r.fileName) {
      await rm(join(config.backupDir, r.fileName), { force: true });
      await db.update(backupRun).set({ status: 'pruned' }).where(eq(backupRun.id, r.id));
      removed.push(r.fileName);
    }
  }
  // stray temp files from an interrupted run
  if (existsSync(config.backupDir)) {
    for (const f of await readdir(config.backupDir)) if (f.endsWith('.partial')) await rm(join(config.backupDir, f), { force: true });
  }
  return removed;
}

export async function lastSuccess(db: Db): Promise<Date | null> {
  const [r] = await db
    .select({ at: backupRun.finishedAt })
    .from(backupRun)
    .where(and(eq(backupRun.status, 'ok')))
    .orderBy(desc(backupRun.finishedAt))
    .limit(1);
  return r?.at ?? null;
}

/** A backup is overdue when the last good one is more than 26 hours old. */
export function isOverdue(last: Date | null, now = new Date()): boolean {
  return !last || now.getTime() - last.getTime() > 26 * 3600_000;
}

/**
 * What the scheduler should do now. A backup is due when none has run since the most recent
 * nightly slot (backupHour, server local time), so a night missed because the PC was off is
 * caught up at the next check. The first automatic backup of each month is kept as the monthly archive.
 */
export function dueJob(now: Date, lastAutomatic: Date | null, lastMonthly: Date | null, backupHour: number): BackupKind | null {
  const slot = new Date(now);
  slot.setHours(backupHour, 0, 0, 0);
  if (slot > now) slot.setDate(slot.getDate() - 1);
  if (lastAutomatic && lastAutomatic >= slot) return null;
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return !lastMonthly || lastMonthly < monthStart ? 'monthly' : 'daily';
}
