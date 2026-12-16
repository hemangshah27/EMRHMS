import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import postgres from 'postgres';
import { SECTION } from '@avc/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { runMigrations } from '../db/index.js';
import { logActivity, type Actor } from '../audit/log.js';
import { decryptFile, readHeader, readKeyFile, recoveryKeyMatches, type BackupManifest, type KeyFile } from './crypto.js';
import { keyFilePath, runBackup } from './service.js';

export interface BackupFile {
  /** Folder it was found in: the backup folder or a copy folder (USB drive). */
  dir: string;
  fileName: string;
  bytes: number;
  manifest: BackupManifest | null;
  keyId: string | null;
  error: string | null;
}

function folders(config: Config): string[] {
  return [config.backupDir, ...config.backupCopyDirs].filter((d) => existsSync(d));
}

/** Every backup file in the backup folder and in copy folders, read from the files themselves (works on an empty database). */
export async function listBackupFiles(config: Config): Promise<BackupFile[]> {
  const out: BackupFile[] = [];
  for (const dir of folders(config)) {
    for (const f of await readdir(dir)) {
      if (!f.endsWith('.avcbak')) continue;
      const path = join(dir, f);
      try {
        const { header, size } = await readHeader(path);
        out.push({ dir, fileName: f, bytes: size, manifest: header.manifest, keyId: header.keyId, error: null });
      } catch (e) {
        out.push({ dir, fileName: f, bytes: (await stat(path)).size, manifest: null, keyId: null, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return out.sort((a, b) => (b.manifest?.createdAt ?? '').localeCompare(a.manifest?.createdAt ?? ''));
}

/** Only files inside the known backup folders may be opened. */
export function resolveBackupPath(config: Config, dir: string, fileName: string): string {
  const okDir = folders(config).find((d) => resolve(d) === resolve(dir));
  if (!okDir || basename(fileName) !== fileName || !fileName.endsWith('.avcbak')) throw new Error('Not a backup in the backup folders');
  const path = resolve(okDir, fileName);
  if (!path.startsWith(resolve(okDir) + sep)) throw new Error('Not a backup in the backup folders');
  return path;
}

function bin(config: Config, name: string) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return config.pgBinDir ? join(config.pgBinDir, exe) : exe;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', fail);
    p.on('close', (code) => (code === 0 ? ok() : fail(new Error(`${basename(cmd)} exited ${code}: ${err.trim().slice(0, 800)}`))));
  });
}

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

function pgConn(url: string) {
  const u = new URL(url);
  const env: NodeJS.ProcessEnv = {};
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const args = ['-h', u.hostname || 'localhost', '-p', u.port || '5432'];
  if (u.username) args.push('-U', decodeURIComponent(u.username));
  return { args, env, db: decodeURIComponent(u.pathname.slice(1)) };
}

async function decryptTo(path: string, config: Config, recoveryKey?: string) {
  const tmp = await mkdtemp(join(tmpdir(), 'avc-restore-'));
  const plain = join(tmp, 'db.dump');
  const keyFile = await readKeyFile(keyFilePath(config));
  const { header } = await readHeader(path);
  const key: { keyFile: KeyFile } | { recoveryKeyText: string } =
    recoveryKey ? { recoveryKeyText: recoveryKey } : keyFile && keyFile.keyId === header.keyId ? { keyFile } : (() => {
      throw new Error('This backup was made with another key: type the recovery key printed for it');
    })();
  const h = await decryptFile(path, plain, key);
  return { tmp, plain, manifest: h.manifest };
}

const COUNT_SQL = `SELECT
  (SELECT count(*) FROM patient)::int AS patients,
  (SELECT count(*) FROM visit)::int AS visits,
  (SELECT count(*) FROM bill)::int AS bills,
  (SELECT count(*) FROM app_user)::int AS users,
  (SELECT count(*) FROM activity_log)::int AS activity_entries`;

async function countsIn(url: string): Promise<Record<string, number>> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const tables = await sql`SELECT to_regclass('public.patient') IS NOT NULL AS m1`;
    const q = tables[0]?.m1 ? COUNT_SQL : `SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM activity_log)::int AS activity_entries`;
    const [r] = await sql.unsafe(q);
    return Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, Number(v)]));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * Full restore drill: restore the backup into a scratch database, count what is inside,
 * compare with the manifest, and drop the scratch copy. Live data is not touched.
 */
export async function restoreCheck(db: Db, config: Config, path: string, actor: Actor, recoveryKey?: string) {
  const { tmp, plain, manifest } = await decryptTo(path, config, recoveryKey);
  const c = pgConn(config.databaseUrl);
  const scratch = `${c.db}_restore_check`;
  const admin = postgres(config.databaseUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${scratch}"`);
    await admin.unsafe(`CREATE DATABASE "${scratch}"`);
    await run(bin(config, 'pg_restore'), [...c.args, '-d', scratch, '--no-owner', '--no-privileges', '--exit-on-error', plain], c.env);
    const counts = await countsIn(withDb(config.databaseUrl, scratch));
    const mismatches = Object.entries(manifest.counts)
      .filter(([k]) => k in counts && k !== 'activity_entries')
      .filter(([k, v]) => counts[k] !== v)
      .map(([k, v]) => `${k}: manifest ${v}, restored ${counts[k]}`);
    const ok = mismatches.length === 0;
    const result = { ok, createdAt: manifest.createdAt, counts, mismatches };
    await logActivity(db, actor, { action: 'backup.restore_check', entity: 'backup', entityId: basename(path), section: SECTION.backups, after: result });
    return result;
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${scratch}"`).catch(() => {});
    await admin.end({ timeout: 5 });
    await rm(tmp, { recursive: true, force: true });
  }
}

/**
 * Restore a backup over the live database. All or nothing (one transaction), and a safety
 * backup of the current data is taken first. The printed recovery key is required, so only
 * the owner can do it. Afterwards the database is brought up to this software version.
 */
export async function restoreLive(db: Db, config: Config, path: string, recoveryKey: string, actor: Actor) {
  const keyFile = await readKeyFile(keyFilePath(config));
  if (keyFile && !recoveryKeyMatches(keyFile, recoveryKey)) {
    // A backup from another installation (moving PCs) is allowed when its own recovery key opens it.
    const { header } = await readHeader(path);
    if (header.keyId === keyFile.keyId) throw new Error('That recovery key is not right');
  }
  const safety = keyFile ? await runBackup(db, config, 'manual', actor) : null;
  const { tmp, plain, manifest } = await decryptTo(path, config, recoveryKey);
  const c = pgConn(config.databaseUrl);
  try {
    await run(bin(config, 'pg_restore'), [...c.args, '-d', c.db, '--clean', '--if-exists', '--no-owner', '--no-privileges', '--single-transaction', '--exit-on-error', plain], c.env);
    await runMigrations(db);
    await logActivity(db, actor, {
      action: 'backup.restore',
      entity: 'backup',
      entityId: basename(path),
      section: SECTION.backups,
      after: { restoredFrom: manifest.createdAt, kind: manifest.kind, safetyBackup: safety?.fileName ?? null },
    });
    return { restoredFrom: manifest.createdAt, safetyBackup: safety?.fileName ?? null, counts: await countsIn(config.databaseUrl) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
