import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { masterItem } from '../db/schema.js';
import { HttpError, actorOf, parse, requireAccess, requireLogin } from '../http.js';
import { logActivity } from '../audit/log.js';
import { getSetting, putSetting } from './settings.js';

/**
 * Screen rules (CORE "Screen rules", RUL codes): per screen, section and field, switched on or off (or a
 * number set) in Settings > Rules. The masters give the list and the default; the clinic's choice is
 * kept in the settings table under "rules".
 */
export type Rule = { code: string; screen: string; section: string; field: string; rule: string; kind: 'switch' | 'number'; defaultValue: boolean | number; value: boolean | number };

/** Limits for number rules, so a typo cannot stop registration. */
const NUMBER_LIMITS: Record<string, [number, number]> = { 'RUL-002': [6, 15], 'RUL-003': [1, 999], 'RUL-011': [1, 600], 'RUL-012': [1, 600] };

export async function loadRules(db: DbOrTx): Promise<Rule[]> {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Screen rules')))
    .orderBy(asc(masterItem.rowNo));
  const saved = (await getSetting<Record<string, boolean | number>>(db, 'rules')) ?? {};
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    const kind = /number/i.test(String(d['Kind'] ?? '')) ? 'number' : 'switch';
    const def = kind === 'number' ? Number(d['Default'] ?? 0) : /^on$/i.test(String(d['Default'] ?? '').trim());
    const own = saved[r.code!];
    const value = kind === 'number' ? (typeof own === 'number' ? own : def) : typeof own === 'boolean' ? own : def;
    return { code: r.code!, screen: String(d['Screen code'] ?? ''), section: String(d['Section'] ?? ''), field: String(d['Field'] ?? ''), rule: String(d['Rule'] ?? ''), kind, defaultValue: def, value };
  });
}

/** The rule values by code, for checks in the routes. Unknown codes read as the fallback given. */
export async function ruleValues(db: DbOrTx) {
  const rules = await loadRules(db);
  const map = new Map(rules.map((r) => [r.code, r.value]));
  return {
    on: (code: string, fallback = false) => {
      const v = map.get(code);
      return typeof v === 'boolean' ? v : fallback;
    },
    num: (code: string, fallback: number) => {
      const v = map.get(code);
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    },
  };
}

const SaveRules = z.object({ values: z.record(z.string().regex(/^RUL-\d{3}$/), z.union([z.boolean(), z.number()])) });

export function ruleRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/rules', { preHandler: requireLogin }, async () => ({ rules: await loadRules(ctx.db) }));

  app.put('/api/rules', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const body = parse(SaveRules, req.body);
    const rules = await loadRules(ctx.db);
    const before = (await getSetting<Record<string, boolean | number>>(ctx.db, 'rules')) ?? {};
    const next: Record<string, boolean | number> = { ...before };
    for (const [code, v] of Object.entries(body.values)) {
      const r = rules.find((x) => x.code === code);
      if (!r) throw new HttpError(400, `Unknown rule ${code}`);
      if (r.kind === 'switch' && typeof v !== 'boolean') throw new HttpError(400, `${code} is on or off`);
      if (r.kind === 'number') {
        if (typeof v !== 'number' || !Number.isInteger(v)) throw new HttpError(400, `${code} needs a whole number`);
        const [lo, hi] = NUMBER_LIMITS[code] ?? [0, 100000];
        if (v < lo || v > hi) throw new HttpError(400, `${code}: give a number from ${lo} to ${hi}`);
      }
      next[code] = v;
    }
    await putSetting(ctx.db, 'rules', next);
    await logActivity(ctx.db, actorOf(req), { action: 'settings.rules', entity: 'setting', entityId: 'rules', section: SECTION.settings, before, after: next });
    return { rules: await loadRules(ctx.db) };
  });
}
