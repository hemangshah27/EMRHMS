import type { FastifyInstance } from 'fastify';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { CASE_PAPER, SECTION, prefetchFields, sectionFields } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, masterField, masterItem, masterModule, masterOption, userGrant } from '../db/schema.js';
import { HttpError, requireLogin } from '../http.js';

export async function enabledModules(db: DbOrTx): Promise<string[]> {
  const rows = await db.select({ c: masterModule.code }).from(masterModule).where(eq(masterModule.enabled, true));
  return rows.length ? rows.map((r) => r.c) : ['CORE'];
}

/** A code list from a CORE "Core lists" style sheet, e.g. RFT referral types. */
async function coreList(db: DbOrTx, listCode: string) {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists'), sql`${masterItem.data}->>'List code' = ${listCode}`))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => ({ code: r.code!, label: String((r.data as Record<string, unknown>)['Item'] ?? r.code) }));
}

/**
 * Lists every signed-in user needs to fill a form. Options are limited to Active options of
 * the modules switched on here; retired options stay readable through /api/lists/labels.
 */
export function listRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/lists/casepaper', { preHandler: requireLogin }, async () => {
    const modules = await enabledModules(ctx.db);
    const fieldCodes = [...new Set(CASE_PAPER.flatMap(sectionFields).map((f) => f.field))];
    const fields = await ctx.db.select().from(masterField).where(inArray(masterField.fieldCode, fieldCodes));
    const options = await ctx.db
      .select({ code: masterOption.optionCode, field: masterOption.fieldCode, label: masterOption.labelEn, module: masterOption.module })
      .from(masterOption)
      .where(and(inArray(masterOption.fieldCode, prefetchFields()), inArray(masterOption.module, modules), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
    return { layout: CASE_PAPER, fields, options, modules };
  });

  app.get<{ Querystring: { field?: string; q?: string; limit?: string } }>('/api/lists/options', { preHandler: requireLogin }, async (req) => {
    const { field, q } = req.query;
    if (!field) throw new HttpError(400, 'Give a field code');
    const modules = await enabledModules(ctx.db);
    const options = await ctx.db
      .select({ code: masterOption.optionCode, field: masterOption.fieldCode, label: masterOption.labelEn, module: masterOption.module })
      .from(masterOption)
      .where(
        and(
          eq(masterOption.fieldCode, field),
          inArray(masterOption.module, modules),
          eq(masterOption.status, 'Active'),
          q ? or(ilike(masterOption.labelEn, `%${q}%`), ilike(masterOption.optionCode, `${q}%`)) : undefined,
        ),
      )
      .orderBy(q ? sql`position(lower(${q}) in lower(${masterOption.labelEn}))` : asc(masterOption.optionCode), asc(masterOption.labelEn))
      .limit(Math.min(Number(req.query.limit ?? 30), 200));
    return { options };
  });

  /** Labels for codes already saved (including retired options), for showing old records. */
  app.post<{ Body: { codes?: string[] } }>('/api/lists/labels', { preHandler: requireLogin }, async (req) => {
    const codes = (req.body?.codes ?? []).slice(0, 2000);
    if (!codes.length) return { labels: {} };
    const rows = await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn, status: masterOption.status }).from(masterOption).where(inArray(masterOption.optionCode, codes));
    const items = await ctx.db
      .select({ code: masterItem.code, data: masterItem.data })
      .from(masterItem)
      .where(and(inArray(masterItem.code, codes), eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Core lists')));
    const labels: Record<string, string> = {};
    for (const r of rows) labels[r.code] = r.label;
    for (const i of items) if (i.code) labels[i.code] ??= String((i.data as Record<string, unknown>)['Item'] ?? i.code);
    return { labels };
  });

  /** Small lists for registration, queue and billing. */
  app.get('/api/lists/core', { preHandler: requireLogin }, async () => {
    const modules = await enabledModules(ctx.db);
    const opt = (field: string) =>
      ctx.db
        .select({ code: masterOption.optionCode, label: masterOption.labelEn })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, field), inArray(masterOption.module, modules), eq(masterOption.status, 'Active')))
        .orderBy(asc(masterOption.optionCode));
    // Doctors: active users who may edit diagnosis and prescription.
    const doctors = await ctx.db
      .select({ id: appUser.id, name: appUser.displayName })
      .from(appUser)
      .innerJoin(userGrant, and(eq(userGrant.userId, appUser.id), eq(userGrant.section, SECTION.diagnosisRx), eq(userGrant.canEdit, true)))
      .where(eq(appUser.active, true))
      .orderBy(asc(appUser.displayName));
    return {
      referralTypes: await coreList(ctx.db, 'RFT'),
      payerTypes: await coreList(ctx.db, 'PAY'),
      appointmentStatuses: await coreList(ctx.db, 'APS'),
      visitReasons: await opt('VIS-01'),
      visitModes: await opt('VIS-10'),
      visitStatuses: await opt('VIS-11'),
      paymentMethods: await opt('BL-02'),
      discountTypes: await opt('BL-03'),
      billStatuses: await opt('BL-04'),
      doctors,
    };
  });
}
