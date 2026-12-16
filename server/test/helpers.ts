import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { loadConfig, type Config } from '../src/config.js';
import { connect, runMigrations, type Database } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { loadMastersFromSource } from '../src/masters/load.js';
import { SYSTEM_ACTOR } from '../src/audit/log.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://avc:avc@localhost:5432/avc_test';

/** Fresh schema, migrations, masters loaded, and an app with its own data folder. */
export async function freshApp(opts: { masters?: boolean } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'avc-test-'));
  const config: Config = { ...loadConfig({ ...process.env, DATABASE_URL: TEST_DB, AVC_DATA_DIR: dataDir }), scheduler: false };
  const database: Database = connect(config.databaseUrl, { max: 4 });
  await database.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await database.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await database.db.execute(sql`DROP SEQUENCE IF EXISTS activity_log_seq`);
  await database.db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(database.db);
  if (opts.masters !== false) await loadMastersFromSource(database.db, config.mastersSourceDir, SYSTEM_ACTOR);
  const app = await buildApp({ db: database.db, config });
  return { app, db: database.db, sql: database.sql, config, close: async () => (await app.close(), await database.close()) };
}

export const SETUP = {
  organisationName: 'Test Eye Clinic',
  organisationCode: 'TST',
  branchName: 'Main',
  admin: { username: 'admin', displayName: 'Dr Admin', password: 'secret-pass-1' },
};

export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const set = res.headers['set-cookie'];
  const first = Array.isArray(set) ? set[0] : String(set);
  return first.split(';')[0]!;
}
