export * from './types.js';
export { buildMasterPack, resolveModuleFile, sameSheet, pickCodeColumn, INDEX_FILE } from './build.js';
export { runGate, matchPrefix, summarise } from './gate.js';
export { readWorkbook, normaliseCell } from './xlsx.js';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/** masters/source in this repository. */
export const DEFAULT_SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'source');
