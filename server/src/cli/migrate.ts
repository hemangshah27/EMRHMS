import { loadConfig } from '../config.js';
import { connect, runMigrations } from '../db/index.js';

const config = loadConfig();
const d = connect(config.databaseUrl, { max: 1 });
await runMigrations(d.db);
console.log('Database is up to date.');
await d.close();
