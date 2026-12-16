import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildMasterPack, resolveModuleFile } from './build.js';
import { runGate } from './gate.js';
import { DEFAULT_SOURCE_DIR } from './index.js';

const [cmd = 'check', dirArg] = process.argv.slice(2);
const sourceDir = dirArg ?? DEFAULT_SOURCE_DIR;

const t0 = Date.now();
const pack = await buildMasterPack(sourceDir);
const gate = runGate(pack, { fileExists: (f) => existsSync(resolveModuleFile(sourceDir, f)) });

console.log(`Master pack ${pack.version} (read in ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
for (const [k, v] of Object.entries(gate.summary)) console.log(`  ${k.padEnd(12)} ${v}`);
const kinds = new Map<string, number>();
for (const p of gate.problems) kinds.set(`${p.level} ${p.kind}`, (kinds.get(`${p.level} ${p.kind}`) ?? 0) + 1);
for (const [k, v] of kinds) console.log(`  ${k}: ${v}`);
for (const p of gate.problems.filter((x) => x.level === 'error').slice(0, 50)) console.log(`  ERROR ${p.message}`);
console.log(gate.passed ? `GATE PASSED: ${gate.checkedCodes} codes match the module index.` : `GATE FAILED: ${gate.errors} errors.`);

if (cmd === 'pack') {
  const out = join(sourceDir, '..', 'pack');
  await mkdir(out, { recursive: true });
  const file = join(out, `${pack.version}.json`);
  await writeFile(file, JSON.stringify(pack));
  await writeFile(join(out, `${pack.version}.gate.json`), JSON.stringify(gate, null, 2));
  console.log(`Wrote ${file}`);
}
process.exit(gate.passed ? 0 : 1);
