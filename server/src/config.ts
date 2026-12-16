import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export interface Config {
  databaseUrl: string;
  host: string;
  port: number;
  /** Folder for runtime data: backup key, backups, temporary files. Never inside git. */
  dataDir: string;
  backupDir: string;
  /** Extra folders (an external USB drive) that get a copy of each daily backup, if present. */
  backupCopyDirs: string[];
  /** Folder with pg_dump / pg_restore; empty = use PATH. */
  pgBinDir: string;
  /** Hour (0-23, server local time) of the nightly backup. */
  backupHour: number;
  backupKeepDaily: number;
  backupKeepMonthly: number;
  sessionHours: number;
  secureCookies: boolean;
  mastersSourceDir: string;
  clientDistDir: string;
  appVersion: string;
  /** Run the backup scheduler inside the server process. */
  scheduler: boolean;
}

function int(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && v !== undefined && v !== '' ? n : d;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.AVC_DATA_DIR ?? join(repoRoot, 'data'));
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://avc:avc@localhost:5432/avc_dev',
    host: env.HOST ?? '127.0.0.1',
    port: int(env.PORT, 8080),
    dataDir,
    backupDir: resolve(env.AVC_BACKUP_DIR ?? join(dataDir, 'backups')),
    backupCopyDirs: (env.AVC_BACKUP_COPY_DIRS ?? '')
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter(Boolean),
    pgBinDir: env.AVC_PG_BIN ?? '',
    backupHour: int(env.AVC_BACKUP_HOUR, 21),
    backupKeepDaily: int(env.AVC_BACKUP_KEEP_DAILY, 30),
    backupKeepMonthly: int(env.AVC_BACKUP_KEEP_MONTHLY, 12),
    sessionHours: int(env.AVC_SESSION_HOURS, 12),
    secureCookies: env.AVC_SECURE_COOKIES === '1',
    mastersSourceDir: resolve(env.AVC_MASTERS_DIR ?? join(repoRoot, 'masters', 'source')),
    clientDistDir: resolve(env.AVC_CLIENT_DIST ?? join(repoRoot, 'client', 'dist')),
    appVersion: env.npm_package_version ?? '0.0.1',
    scheduler: env.AVC_SCHEDULER !== '0',
  };
}
