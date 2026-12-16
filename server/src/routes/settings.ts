import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { LetterheadSettings, RatesRequest, SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appSetting, chargeRate, masterOption, organisation } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { actorOf, parse, requireAccess, requireLogin } from '../http.js';
import { enabledModules } from './lists.js';

export async function getSetting<T>(db: DbOrTx, key: string): Promise<T | null> {
  const [r] = await db.select().from(appSetting).where(eq(appSetting.key, key));
  return (r?.value as T) ?? null;
}

export async function putSetting(db: DbOrTx, key: string, value: unknown) {
  await db
    .insert(appSetting)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: new Date() } });
}

export function settingsRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Letterhead for prints. Falls back to the organisation name until it is filled in. */
  app.get('/api/settings/letterhead', { preHandler: requireLogin }, async (req) => {
    const saved = await getSetting<LetterheadSettings>(ctx.db, 'letterhead');
    if (saved) return { letterhead: saved };
    const [o] = await ctx.db.select().from(organisation).where(eq(organisation.id, req.user!.organisationId));
    return { letterhead: { clinicName: o?.name ?? '' } };
  });

  app.put('/api/settings/letterhead', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const body = parse(LetterheadSettings, req.body);
    const before = await getSetting(ctx.db, 'letterhead');
    await putSetting(ctx.db, 'letterhead', body);
    await logActivity(ctx.db, actorOf(req), { action: 'settings.letterhead', entity: 'setting', entityId: 'letterhead', section: SECTION.settings, before, after: body });
    return { letterhead: body };
  });

  /** Price list: every billing service (BL-01) of the modules switched on, with this clinic's rate. */
  app.get('/api/settings/rates', { preHandler: requireLogin }, async () => {
    const modules = await enabledModules(ctx.db);
    const services = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn, module: masterOption.module, status: masterOption.status })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'BL-01'), inArray(masterOption.module, modules)))
      .orderBy(asc(masterOption.optionCode));
    const rates = await ctx.db.select().from(chargeRate);
    const by = new Map(rates.map((r) => [r.code, r]));
    return {
      services: services.map((s) => ({
        ...s,
        rate: by.get(s.code)?.ratePaise != null ? by.get(s.code)!.ratePaise! / 100 : null,
        active: s.status === 'Active' && (by.get(s.code)?.active ?? true),
      })),
    };
  });

  app.put('/api/settings/rates', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const body = parse(RatesRequest, req.body);
    const me = req.user!;
    const changed: unknown[] = [];
    await ctx.db.transaction(async (tx) => {
      const existing = new Map((await tx.select().from(chargeRate)).map((r) => [r.code, r]));
      for (const r of body.rates) {
        const ratePaise = r.rate == null ? null : Math.round(r.rate * 100);
        const old = existing.get(r.code);
        if (old && old.ratePaise === ratePaise && old.active === r.active) continue;
        await tx
          .insert(chargeRate)
          .values({ code: r.code, ratePaise, active: r.active, updatedBy: me.id })
          .onConflictDoUpdate({ target: chargeRate.code, set: { ratePaise, active: r.active, updatedAt: new Date(), updatedBy: me.id } });
        changed.push({ code: r.code, from: old ? { rate: old.ratePaise, active: old.active } : null, to: { rate: ratePaise, active: r.active } });
      }
      if (changed.length) await logActivity(tx, actorOf(req), { action: 'settings.rates', entity: 'setting', entityId: 'rates', section: SECTION.settings, after: changed });
    });
    return { changed: changed.length };
  });
}
