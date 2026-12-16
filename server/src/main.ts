import { loadConfig } from './config.js';
import { connect, runMigrations } from './db/index.js';
import { buildApp } from './app.js';
import { loadMastersFromSource } from './masters/load.js';
import { SYSTEM_ACTOR } from './audit/log.js';
import { startScheduler } from './backup/scheduler.js';
import { purgeExpiredSessions } from './auth/session.js';

const config = loadConfig();
const database = connect(config.databaseUrl);
await runMigrations(database.db);

const app = await buildApp({ db: database.db, config }, { logger: true });

// Load the master pack on start; skipped quickly when the same version is already loaded.
try {
  const r = await loadMastersFromSource(database.db, config.mastersSourceDir, SYSTEM_ACTOR);
  app.log.info({ version: r.version, skipped: r.skipped, checkedCodes: r.gate.checkedCodes }, r.skipped ? 'masters already current' : 'masters loaded');
} catch (e) {
  app.log.error({ err: e }, 'masters were not loaded');
}
await purgeExpiredSessions(database.db);

const stopScheduler = config.scheduler ? startScheduler(database.db, config, app.log) : () => {};

const shutdown = async () => {
  stopScheduler();
  await app.close();
  await database.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
