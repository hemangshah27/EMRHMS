import type { FastifyInstance } from 'fastify';
import { and, asc, eq, ilike, or, sql, inArray } from 'drizzle-orm';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import { masterField, masterItem, masterModule, masterOption, masterPack } from '../db/schema.js';
import { loadMastersFromSource } from '../masters/load.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, requireAccess } from '../http.js';

export async function mastersStatus(ctx: AppContext) {
  const [pack] = await ctx.db.select().from(masterPack).where(eq(masterPack.isCurrent, true)).limit(1);
  const [db] = (await ctx.db.execute(sql`
    SELECT (SELECT count(*) FROM master_item)::int AS rows,
           (SELECT count(*) FROM master_item WHERE code IS NOT NULL)::int AS coded_rows,
           (SELECT count(*) FROM master_option WHERE in_current_pack)::int AS options,
           (SELECT count(*) FROM master_field WHERE in_current_pack)::int AS fields,
           (SELECT count(*) FROM master_module)::int AS modules,
           (SELECT count(*) FROM master_code_map)::int AS code_map
  `)) as unknown as { rows: number; coded_rows: number; options: number; fields: number; modules: number; code_map: number }[];
  const counts = (pack?.counts ?? {}) as Record<string, number>;
  // Second half of the gate: what is in the database matches the pack that was checked.
  const dbMatches =
    !!pack &&
    !!db &&
    db.rows === counts.rows &&
    db.coded_rows === counts.codedRows &&
    db.options === counts.options &&
    db.fields === counts.fields &&
    db.modules === counts.modules &&
    db.code_map === counts.codeMap;
  const gate = pack?.gate as { passed: boolean; checkedCodes: number; errors: number; warnings: number } | undefined;
  return {
    pack: pack
      ? { version: pack.version, loadedAt: pack.loadedAt.toISOString(), builtAt: pack.builtAt.toISOString(), changes: pack.changes }
      : null,
    gate: gate ? { passed: gate.passed && dbMatches, checkedCodes: gate.checkedCodes, errors: gate.errors, warnings: gate.warnings, databaseMatchesPack: dbMatches } : null,
    counts: { pack: counts, database: db ?? null },
  };
}

export function masterRoutes(app: FastifyInstance, ctx: AppContext) {
  const view = { preHandler: requireAccess(SECTION.masters, 'view') };

  app.get('/api/masters/status', view, async () => mastersStatus(ctx));

  app.get('/api/masters/modules', view, async () => {
    const mods = await ctx.db.select().from(masterModule).orderBy(asc(masterModule.layer), asc(masterModule.code));
    const optionCounts = (await ctx.db.execute(sql`SELECT module, count(*)::int AS n FROM master_option GROUP BY module`)) as unknown as { module: string; n: number }[];
    const itemCounts = (await ctx.db.execute(sql`SELECT module, count(*)::int AS n FROM master_item GROUP BY module`)) as unknown as { module: string; n: number }[];
    return {
      modules: mods.map((m) => ({
        ...m,
        options: optionCounts.find((c) => c.module === m.code)?.n ?? 0,
        rows: itemCounts.find((c) => c.module === m.code)?.n ?? 0,
      })),
    };
  });

  app.get<{ Querystring: { module?: string } }>('/api/masters/sheets', view, async (req) => {
    const rows = (await ctx.db.execute(sql`
      SELECT module, sheet, code_column, rows FROM master_sheet
      ${req.query.module ? sql`WHERE module = ${req.query.module}` : sql``}
      ORDER BY module, sheet`)) as unknown as { module: string; sheet: string; code_column: string | null; rows: number }[];
    return { sheets: rows };
  });

  app.get<{ Querystring: { module: string; sheet: string; q?: string; limit?: string; offset?: string } }>('/api/masters/items', view, async (req) => {
    const { module, sheet, q } = req.query;
    if (!module || !sheet) throw new HttpError(400, 'module and sheet are needed');
    const limit = Math.min(Number(req.query.limit ?? 100), 500);
    const offset = Number(req.query.offset ?? 0);
    const where = and(
      eq(masterItem.module, module),
      eq(masterItem.sheet, sheet),
      q ? or(ilike(masterItem.code, `%${q}%`), sql`${masterItem.data}::text ILIKE ${'%' + q + '%'}`) : undefined,
    );
    const items = await ctx.db.select().from(masterItem).where(where).orderBy(asc(masterItem.rowNo)).limit(limit).offset(offset);
    const [total] = (await ctx.db.select({ n: sql<number>`count(*)::int` }).from(masterItem).where(where)) as { n: number }[];
    const [meta] = (await ctx.db.execute(sql`SELECT headers, code_column FROM master_sheet WHERE module = ${module} AND sheet = ${sheet}`)) as unknown as {
      headers: string[];
      code_column: string | null;
    }[];
    return { headers: meta?.headers ?? [], codeColumn: meta?.code_column ?? null, total: total?.n ?? 0, items };
  });

  app.get<{ Querystring: { module?: string; section?: string } }>('/api/masters/fields', view, async (req) => {
    const { module, section } = req.query;
    const fields = await ctx.db
      .select()
      .from(masterField)
      .where(
        and(
          section ? eq(masterField.sectionCode, section) : undefined,
          module ? sql`${module} = ANY(${masterField.modules})` : undefined,
        ),
      )
      .orderBy(asc(masterField.fieldCode));
    return { fields };
  });

  /** Options for a field, filtered to the modules this clinic has switched on. */
  app.get<{ Querystring: { field?: string; q?: string; all?: string; limit?: string } }>('/api/masters/options', view, async (req) => {
    const { field, q } = req.query;
    if (!field && !q) throw new HttpError(400, 'Give a field code or a search');
    const enabled = (await ctx.db.select({ c: masterModule.code }).from(masterModule).where(eq(masterModule.enabled, true))).map((r) => r.c);
    const options = await ctx.db
      .select()
      .from(masterOption)
      .where(
        and(
          field ? eq(masterOption.fieldCode, field) : undefined,
          q ? or(ilike(masterOption.labelEn, `%${q}%`), ilike(masterOption.optionCode, `%${q}%`)) : undefined,
          req.query.all === '1' ? undefined : and(inArray(masterOption.module, enabled.length ? enabled : ['CORE'])),
        ),
      )
      .orderBy(asc(masterOption.optionCode))
      .limit(Math.min(Number(req.query.limit ?? 200), 1000));
    return { options };
  });

  /** Find any code anywhere in the masters, with the old codes that map to it. */
  app.get<{ Params: { code: string } }>('/api/masters/code/:code', view, async (req) => {
    const code = req.params.code.trim().toUpperCase();
    const items = await ctx.db.select().from(masterItem).where(eq(masterItem.code, code));
    const option = await ctx.db.select().from(masterOption).where(eq(masterOption.optionCode, code));
    const field = await ctx.db.select().from(masterField).where(eq(masterField.fieldCode, code));
    const mapped = (await ctx.db.execute(sql`SELECT * FROM master_code_map WHERE old_code = ${code} OR new_code = ${code}`)) as unknown[];
    return { code, items, option: option[0] ?? null, field: field[0] ?? null, codeMap: mapped };
  });

  app.post('/api/masters/reload', { preHandler: requireAccess(SECTION.masters, 'edit') }, async (req) => {
    const r = await loadMastersFromSource(ctx.db, ctx.config.mastersSourceDir, actorOf(req), { force: true });
    return { version: r.version, changes: r.changes, gate: { passed: r.gate.passed, errors: r.gate.errors, warnings: r.gate.warnings, checkedCodes: r.gate.checkedCodes } };
  });

  app.put<{ Params: { code: string }; Body: { enabled: boolean } }>('/api/masters/modules/:code', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const code = req.params.code;
    if (code === 'CORE') throw new HttpError(400, 'The core module is always on');
    const enabled = Boolean(req.body?.enabled);
    const [m] = await ctx.db.update(masterModule).set({ enabled }).where(eq(masterModule.code, code)).returning();
    if (!m) throw new HttpError(404, 'No such module');
    await logActivity(ctx.db, actorOf(req), { action: 'module.switch', entity: 'module', entityId: code, section: SECTION.settings, after: { enabled } });
    return { module: m };
  });
}
