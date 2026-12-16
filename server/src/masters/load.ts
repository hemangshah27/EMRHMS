import { clearClinicalMasters } from '../clinical/masters.js';
import { eq, notInArray, and, sql } from 'drizzle-orm';
import { buildMasterPack, runGate, resolveModuleFile, type GateResult, type MasterPack } from '@avc/masters';
import { existsSync } from 'node:fs';
import type { Db, Tx } from '../db/index.js';
import {
  chargeRate,
  masterCodeMap,
  masterField,
  masterItem,
  masterModule,
  masterOption,
  masterPack,
  masterPrefix,
  masterSheet,
} from '../db/schema.js';
import { logActivity, type Actor } from '../audit/log.js';
import { SECTION } from '@avc/shared';

export interface LoadResult {
  version: string;
  skipped: boolean;
  gate: GateResult;
  changes: MasterChanges;
  counts: Record<string, number>;
}

export interface MasterChanges {
  optionsAdded: number;
  optionsRenamed: number;
  optionsStatusChanged: number;
  optionsNoLongerInPack: number;
  fieldsAdded: number;
  /** A few examples of each change, for the activity log and the screen. */
  examples: { code: string; change: string; from?: string; to?: string }[];
}

async function chunked<T>(rows: T[], size: number, fn: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

/** Modules a new installation switches on until licences arrive (M5): core plus the eye clinic. */
export const DEFAULT_ENABLED_MODULES = ['CORE', 'OPH', 'OPT'];

/**
 * Apply a master pack. Codes are permanent: options and fields are upserted, never deleted.
 * An item missing from a newer pack is marked in_current_pack = false and keeps its code.
 * The raw sheet rows, sheet list, prefixes and code map are replaced by the pack's copy.
 */
export async function applyMasterPack(
  db: Db,
  pack: MasterPack,
  gate: GateResult,
  actor: Actor,
  opts: { force?: boolean } = {},
): Promise<LoadResult> {
  if (!gate.passed) {
    throw new Error(`Master pack ${pack.version} failed the gate with ${gate.errors} errors; not loaded.`);
  }
  const counts = gate.summary;

  const [current] = await db.select().from(masterPack).where(eq(masterPack.isCurrent, true)).limit(1);
  const empty: MasterChanges = { optionsAdded: 0, optionsRenamed: 0, optionsStatusChanged: 0, optionsNoLongerInPack: 0, fieldsAdded: 0, examples: [] };
  if (current?.version === pack.version && !opts.force) {
    return { version: pack.version, skipped: true, gate, changes: empty, counts };
  }

  return db.transaction(async (tx) => {
    const changes = await diffOptions(tx, pack);
    const existingFields = new Set((await tx.select({ c: masterField.fieldCode }).from(masterField)).map((r) => r.c));
    changes.fieldsAdded = pack.fields.filter((f) => !existingFields.has(f.fieldCode)).length;

    // modules: keep each clinic's on/off choice
    const known = new Set((await tx.select({ c: masterModule.code }).from(masterModule)).map((r) => r.c));
    for (const m of pack.modules) {
      const values = {
        layer: m.layer,
        name: m.name,
        phase: m.phase,
        file: m.file,
        dependsOn: m.dependsOn,
        covers: m.covers,
        prefixes: m.prefixes,
      };
      if (known.has(m.code)) await tx.update(masterModule).set(values).where(eq(masterModule.code, m.code));
      else await tx.insert(masterModule).values({ code: m.code, ...values, enabled: DEFAULT_ENABLED_MODULES.includes(m.code) });
    }
    await tx.update(masterModule).set({ enabled: true }).where(eq(masterModule.code, 'CORE'));

    await tx.delete(masterPrefix);
    await chunked(pack.prefixes, 1000, (c) => tx.insert(masterPrefix).values(c).onConflictDoNothing());

    await tx.delete(masterCodeMap);
    await chunked(pack.codeMap, 2000, (c) => tx.insert(masterCodeMap).values(c));

    await tx.delete(masterSheet);
    await tx.delete(masterItem);
    await chunked(
      pack.sheets.map((s) => ({ module: s.module, sheet: s.sheet, headers: s.headers, codeColumn: s.codeColumn, rows: s.rows.length })),
      500,
      (c) => tx.insert(masterSheet).values(c),
    );
    const items = pack.sheets.flatMap((s) => s.rows.map((r) => ({ module: s.module, sheet: s.sheet, rowNo: r.rowNo, code: r.code, data: r.data })));
    await chunked(items, 1000, (c) => tx.insert(masterItem).values(c));

    await chunked(pack.fields, 1000, (c) =>
      tx
        .insert(masterField)
        .values(c.map((f) => ({ ...f, ownerModule: f.owner, inCurrentPack: true })))
        .onConflictDoUpdate({
          target: masterField.fieldCode,
          set: {
            sectionCode: sql`excluded.section_code`,
            section: sql`excluded.section`,
            field: sql`excluded.field`,
            howRecorded: sql`excluded.how_recorded`,
            eye: sql`excluded.eye`,
            ownerModule: sql`excluded.owner_module`,
            notes: sql`excluded.notes`,
            modules: sql`excluded.modules`,
            inCurrentPack: true,
          },
        }),
    );
    const fieldCodes = pack.fields.map((f) => f.fieldCode);
    if (fieldCodes.length) await tx.update(masterField).set({ inCurrentPack: false }).where(notInArray(masterField.fieldCode, fieldCodes));

    await chunked(pack.options, 1000, (c) =>
      tx
        .insert(masterOption)
        .values(
          c.map((o) => ({
            optionCode: o.optionCode,
            fieldCode: o.fieldCode,
            labelEn: o.label,
            source: o.source,
            subArea: o.subArea,
            status: o.status,
            module: o.module,
            fieldOwner: o.fieldOwner,
            inCurrentPack: true,
          })),
        )
        .onConflictDoUpdate({
          target: masterOption.optionCode,
          set: {
            fieldCode: sql`excluded.field_code`,
            labelEn: sql`excluded.label_en`,
            source: sql`excluded.source`,
            subArea: sql`excluded.sub_area`,
            status: sql`excluded.status`,
            module: sql`excluded.module`,
            fieldOwner: sql`excluded.field_owner`,
            inCurrentPack: true,
            updatedAt: sql`now()`,
          },
        }),
    );
    const optionCodes = pack.options.map((o) => o.optionCode);
    if (optionCodes.length) {
      await tx
        .update(masterOption)
        .set({ inCurrentPack: false })
        .where(and(eq(masterOption.local, false), notInArray(masterOption.optionCode, optionCodes)));
    }

    // Starting price list from the masters' "Billing rates" sheets; a clinic's own rates are kept.
    const rates = pack.sheets
      .filter((x) => x.sheet === 'Billing rates')
      .flatMap((x) => x.rows)
      .map((r) => ({ code: r.data['Eye master code'], rate: r.data['Rate (Rs)'] }))
      .filter((r): r is { code: string; rate: number | string | null } => typeof r.code === 'string' && optionCodes.includes(r.code))
      .map((r) => ({ code: r.code, ratePaise: r.rate == null || r.rate === '' || isNaN(Number(r.rate)) ? null : Math.round(Number(r.rate) * 100) }));
    if (rates.length) await tx.insert(chargeRate).values(rates).onConflictDoNothing();

    await tx.update(masterPack).set({ isCurrent: false });
    const gateStored = { ...gate, problems: gate.problems.slice(0, 500) };
    await tx
      .insert(masterPack)
      .values({
        version: pack.version,
        sourceHash: pack.sourceHash,
        builtAt: new Date(pack.builtAt),
        loadedBy: actor.userId,
        gatePassed: gate.passed,
        gate: gateStored,
        changes,
        counts,
        isCurrent: true,
      })
      .onConflictDoUpdate({
        target: masterPack.version,
        set: { loadedAt: sql`now()`, loadedBy: actor.userId, gate: gateStored, changes, counts, isCurrent: true },
      });

    await logActivity(tx, actor, {
      action: 'masters.load',
      entity: 'master_pack',
      entityId: pack.version,
      section: SECTION.masters,
      before: current ? { version: current.version } : null,
      after: { version: pack.version, counts, changes, gatePassed: gate.passed, checkedCodes: gate.checkedCodes },
    });

    return { version: pack.version, skipped: false, gate, changes, counts };
  });
}

async function diffOptions(tx: Tx, pack: MasterPack): Promise<MasterChanges> {
  const rows = await tx
    .select({ code: masterOption.optionCode, label: masterOption.labelEn, status: masterOption.status, local: masterOption.local })
    .from(masterOption);
  const before = new Map(rows.map((r) => [r.code, r]));
  const c: MasterChanges = { optionsAdded: 0, optionsRenamed: 0, optionsStatusChanged: 0, optionsNoLongerInPack: 0, fieldsAdded: 0, examples: [] };
  const note = (e: MasterChanges['examples'][number]) => {
    if (c.examples.length < 50) c.examples.push(e);
  };
  const inPack = new Set<string>();
  for (const o of pack.options) {
    inPack.add(o.optionCode);
    const b = before.get(o.optionCode);
    if (!b) {
      c.optionsAdded++;
      continue;
    }
    if (b.label !== o.label) {
      c.optionsRenamed++;
      note({ code: o.optionCode, change: 'renamed', from: b.label, to: o.label });
    }
    if (b.status !== o.status) {
      c.optionsStatusChanged++;
      note({ code: o.optionCode, change: 'status', from: b.status, to: o.status });
    }
  }
  for (const r of rows) {
    if (!r.local && !inPack.has(r.code)) {
      c.optionsNoLongerInPack++;
      note({ code: r.code, change: 'not in pack' });
    }
  }
  return c;
}

/** Read masters/source, run the gate and apply the pack. */
export async function loadMastersFromSource(db: Db, sourceDir: string, actor: Actor, opts: { force?: boolean } = {}) {
  const pack = await buildMasterPack(sourceDir);
  const gate = runGate(pack, { fileExists: (f) => existsSync(resolveModuleFile(sourceDir, f)) });
  const r = await applyMasterPack(db, pack, gate, actor, opts);
  clearClinicalMasters();
  return r;
}
