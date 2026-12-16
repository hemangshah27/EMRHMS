import { loadConfig } from '../config.js';
import { connect } from '../db/index.js';
import { runBackup, verifyBackup } from '../backup/service.js';

const config = loadConfig();
const d = connect(config.databaseUrl, { max: 2 });
const r = await runBackup(d.db, config, 'manual');
console.log(`Backup written: ${r.fileName} (${r.bytes} bytes)`);
const v = await verifyBackup(d.db, config, r.id);
console.log(`Check: ${v.verifyOk ? 'OK' : 'FAILED'} - ${v.verifyNote}`);
await d.close();
