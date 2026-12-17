import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { BILL_STATUS, SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, bill, billItem, billPackage, chargeRate, chargeRateChange, dayClose, masterOption, patient, userGrant } from '../db/schema.js';
import { HttpError, actorOf, can, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { logActivity } from '../audit/log.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { ruleValues } from './rules.js';
import { todayLocal } from '../core/numbering.js';

/**
 * Money (PR C, Dec 2026). Each part has its switch in Settings > Rules: dated price list (RUL-081),
 * packages and schemes (RUL-082), discount approval by PIN above a limit (RUL-083, RUL-084), day close-out
 * (RUL-085), pending dues on the patient screens (RUL-086). Reports RPT-38 revenue and RPT-39 close-out.
 */

// ------------------------------------------------------------------ dated price list (RUL-081)

/** Copy every rate change whose start date has come into the price list. Cheap when nothing is waiting. */
export async function applyDueRates(db: DbOrTx, today = todayLocal()) {
  const due = await db
    .select()
    .from(chargeRateChange)
    .where(and(isNull(chargeRateChange.appliedAt), isNull(chargeRateChange.droppedAt), lte(chargeRateChange.fromDate, today)))
    .orderBy(asc(chargeRateChange.fromDate), asc(chargeRateChange.setAt));
  for (const c of due) {
    await db
      .insert(chargeRate)
      .values({ code: c.code, ratePaise: c.ratePaise, active: c.active, updatedBy: c.setBy })
      .onConflictDoUpdate({ target: chargeRate.code, set: { ratePaise: c.ratePaise, active: c.active, updatedAt: new Date(), updatedBy: c.setBy } });
    await db.update(chargeRateChange).set({ appliedAt: new Date() }).where(eq(chargeRateChange.id, c.id));
  }
  return due.length;
}

/** Rate changes waiting for their start date, by service code. */
export async function upcomingRates(db: DbOrTx) {
  const rows = await db
    .select()
    .from(chargeRateChange)
    .where(and(isNull(chargeRateChange.appliedAt), isNull(chargeRateChange.droppedAt)))
    .orderBy(asc(chargeRateChange.fromDate));
  return new Map(rows.map((r) => [r.code, { rate: r.ratePaise == null ? null : r.ratePaise / 100, active: r.active, fromDate: r.fromDate, by: r.setByName }]));
}

// ------------------------------------------------------------------ dues (RUL-086)

/** Unpaid amount of each patient's bills that are not cancelled (bills of today included). */
export async function duesOf(db: DbOrTx, organisationId: string, patientIds: string[], exceptBillId?: string) {
  const out = new Map<string, { paise: number; bills: { id: string; billNo: string; billDate: string; duePaise: number }[] }>();
  if (!patientIds.length) return out;
  const rows = await db
    .select({ id: bill.id, billNo: bill.billNo, billDate: bill.billDate, patientId: bill.patientId, total: bill.totalPaise, paid: bill.paidPaise })
    .from(bill)
    .where(and(eq(bill.organisationId, organisationId), inArray(bill.patientId, patientIds), eq(bill.status, BILL_STATUS.pending), exceptBillId ? ne(bill.id, exceptBillId) : undefined))
    .orderBy(asc(bill.billDate));
  for (const r of rows) {
    const due = r.total - r.paid;
    if (due <= 0) continue;
    const o = out.get(r.patientId) ?? { paise: 0, bills: [] };
    o.paise += due;
    o.bills.push({ id: r.id, billNo: r.billNo, billDate: r.billDate, duePaise: due });
    out.set(r.patientId, o);
  }
  return out;
}

// ------------------------------------------------------------------ discount approval (RUL-083, RUL-084)

/**
 * A discount above the limit (RUL-084, % of the bill) needs the PIN of a user with Settings edit access
 * (RUL-083). Returns the approver's id, null when no approval is needed; throws when the PIN is missing or wrong.
 */
export async function approveDiscount(db: DbOrTx, organisationId: string, subtotalPaise: number, discountPaise: number, pin: string | null | undefined) {
  const rules = await ruleValues(db);
  if (!rules.on('RUL-083', false) || discountPaise <= 0 || subtotalPaise <= 0) return null;
  const limit = rules.num('RUL-084', 10);
  if ((discountPaise * 100) / subtotalPaise <= limit) return null;
  if (!pin) throw new HttpError(403, `A discount above ${limit}% needs an approver's PIN (Settings > Rules RUL-083)`);
  const approvers = await db
    .select({ id: appUser.id, hash: appUser.approvePinHash })
    .from(appUser)
    .innerJoin(userGrant, and(eq(userGrant.userId, appUser.id), eq(userGrant.section, SECTION.settings), eq(userGrant.canEdit, true)))
    .where(and(eq(appUser.organisationId, organisationId), eq(appUser.active, true), isNotNull(appUser.approvePinHash)));
  for (const a of approvers) if (await verifyPassword(a.hash!, pin)) return a.id;
  throw new HttpError(403, 'That PIN is not an approver\'s PIN');
}

// ------------------------------------------------------------------ requests
const PackageItem = z.object({ code: z.string().regex(/^[A-Z]{2,4}-\d{2}-\d{3}$/), qty: z.number().int().min(1).max(100), rate: z.number().min(0).max(10_000_000) });
const PackageRequest = z.object({ name: z.string().trim().min(2).max(120), items: z.array(PackageItem).min(1).max(40), active: z.boolean().default(true) });
const PinRequest = z.object({ pin: z.string().regex(/^\d{4,8}$/, 'The PIN is 4 to 8 digits') });
const CloseRequest = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  /** rupees counted per BL-02 payment method */
  counted: z.record(z.string().regex(/^BL-02-\d{3}$/), z.number().min(0).max(100_000_000)),
  note: z.string().trim().max(500).optional().nullable(),
});

async function needRule(db: DbOrTx, code: string) {
  if (!(await ruleValues(db)).on(code, true)) throw new HttpError(403, `Switched off in Settings > Rules (${code})`);
}

/** Receipts of a day per payment method (bills not cancelled), in paise. */
async function expectedFor(db: DbOrTx, branchId: string, date: string) {
  const rows = (await db.execute(sql`
    SELECT p.method, mo.label_en AS label, count(*)::int AS n, sum(p.amount_paise)::bigint AS paise
    FROM payment p JOIN bill b ON b.id = p.bill_id LEFT JOIN master_option mo ON mo.option_code = p.method
    WHERE b.branch_id = ${branchId} AND p.received_at::date = ${date}::date AND b.status <> ${BILL_STATUS.cancelled}
    GROUP BY p.method, mo.label_en ORDER BY p.method
  `)) as unknown as { method: string; label: string | null; n: number; paise: string }[];
  return rows.map((r) => ({ method: r.method, label: r.label ?? r.method, count: r.n, paise: Number(r.paise) }));
}

export function moneyRoutes(app: FastifyInstance, ctx: AppContext) {
  // ---------------------------------------------------------------- price list history (RUL-081)
  app.get<{ Params: { code: string } }>('/api/settings/rates/:code/history', { preHandler: requireLogin }, async (req) => {
    const rows = await ctx.db.select().from(chargeRateChange).where(eq(chargeRateChange.code, req.params.code)).orderBy(desc(chargeRateChange.fromDate), desc(chargeRateChange.setAt)).limit(50);
    return { changes: rows.map((r) => ({ ...r, rate: r.ratePaise == null ? null : r.ratePaise / 100 })) };
  });

  // ---------------------------------------------------------------- packages (RUL-082)
  app.get<{ Querystring: { all?: string } }>('/api/packages', { preHandler: requireLogin }, async (req) => {
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-082', true)) return { on: false, packages: [] };
    const rows = await ctx.db
      .select()
      .from(billPackage)
      .where(and(eq(billPackage.organisationId, req.user!.organisationId), req.query.all ? undefined : eq(billPackage.active, true)))
      .orderBy(asc(billPackage.name));
    const codes = [...new Set(rows.flatMap((r) => r.items.map((i) => i.code)))];
    const labels = codes.length ? await ctx.db.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(inArray(masterOption.optionCode, codes)) : [];
    const label = new Map(labels.map((l) => [l.code, l.label]));
    return {
      on: true,
      packages: rows.map((r) => ({
        ...r,
        items: r.items.map((i) => ({ code: i.code, label: label.get(i.code) ?? i.code, qty: i.qty, rate: i.ratePaise / 100 })),
        totalPaise: r.items.reduce((n, i) => n + i.qty * i.ratePaise, 0),
      })),
    };
  });

  const savePackage = async (req: FastifyRequest, id?: string) => {
    await needRule(ctx.db, 'RUL-082');
    const body = parse(PackageRequest, req.body);
    const me = req.user!;
    const svc = await ctx.db
      .select({ code: masterOption.optionCode })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'BL-01'), inArray(masterOption.optionCode, body.items.map((i) => i.code))));
    const ok = new Set(svc.map((s) => s.code));
    for (const i of body.items) if (!ok.has(i.code)) throw new HttpError(400, `${i.code} is not a billing service`);
    const items = body.items.map((i) => ({ code: i.code, qty: i.qty, ratePaise: Math.round(i.rate * 100) }));
    if (id) {
      const [row] = await ctx.db
        .update(billPackage)
        .set({ name: body.name, items, active: body.active, updatedAt: new Date() })
        .where(and(eq(billPackage.id, id), eq(billPackage.organisationId, me.organisationId)))
        .returning();
      if (!row) throw new HttpError(404, 'Package not found');
      await logActivity(ctx.db, actorOf(req), { action: 'package.update', entity: 'bill_package', entityId: row.id, section: SECTION.settings, after: body });
      return { package: row };
    }
    const [row] = await ctx.db.insert(billPackage).values({ organisationId: me.organisationId, name: body.name, items, active: body.active, createdBy: me.id }).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'package.create', entity: 'bill_package', entityId: row!.id, section: SECTION.settings, after: body });
    return { package: row };
  };
  app.post('/api/packages', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => savePackage(req));
  app.put<{ Params: { id: string } }>('/api/packages/:id', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => savePackage(req, req.params.id));

  // ---------------------------------------------------------------- approval PIN (RUL-083)
  app.get('/api/me/approve-pin', { preHandler: requireLogin }, async (req) => {
    const rules = await ruleValues(ctx.db);
    const [u] = await ctx.db.select({ hash: appUser.approvePinHash }).from(appUser).where(eq(appUser.id, req.user!.id));
    return { on: rules.on('RUL-083', false), limit: rules.num('RUL-084', 10), mayApprove: can(req.user!, SECTION.settings, 'edit'), hasPin: !!u?.hash };
  });
  app.put('/api/me/approve-pin', { preHandler: requireAccess(SECTION.settings, 'edit') }, async (req) => {
    const { pin } = parse(PinRequest, req.body);
    await ctx.db.update(appUser).set({ approvePinHash: await hashPassword(pin), updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    await logActivity(ctx.db, actorOf(req), { action: 'user.approve-pin', entity: 'user', entityId: req.user!.id, section: SECTION.settings });
    return { hasPin: true };
  });
  app.delete('/api/me/approve-pin', { preHandler: requireLogin }, async (req) => {
    await ctx.db.update(appUser).set({ approvePinHash: null, updatedAt: new Date() }).where(eq(appUser.id, req.user!.id));
    await logActivity(ctx.db, actorOf(req), { action: 'user.approve-pin.remove', entity: 'user', entityId: req.user!.id, section: SECTION.settings });
    return { hasPin: false };
  });

  // ---------------------------------------------------------------- dues (RUL-086)
  app.get<{ Params: { id: string }; Querystring: { except?: string } }>(
    '/api/patients/:id/dues',
    { preHandler: requireAny([SECTION.registration, SECTION.queue, SECTION.billing, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam], 'view') },
    async (req) => {
      const rules = await ruleValues(ctx.db);
      if (!rules.on('RUL-086', true)) return { on: false, paise: 0, bills: [] };
      const d = (await duesOf(ctx.db, req.user!.organisationId, [req.params.id], req.query.except)).get(req.params.id);
      return { on: true, paise: d?.paise ?? 0, bills: d?.bills ?? [] };
    },
  );

  // ---------------------------------------------------------------- day close-out (RUL-085)
  app.get<{ Querystring: { date?: string } }>('/api/close', { preHandler: requireAccess(SECTION.billing, 'view') }, async (req) => {
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-085', true)) return { on: false };
    const me = req.user!;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date ?? '') ? req.query.date! : todayLocal();
    const expected = await expectedFor(ctx.db, me.branchId, date);
    const methods = await ctx.db
      .select({ code: masterOption.optionCode, label: masterOption.labelEn })
      .from(masterOption)
      .where(and(eq(masterOption.fieldCode, 'BL-02'), eq(masterOption.status, 'Active')))
      .orderBy(asc(masterOption.optionCode));
    const closes = await ctx.db.select().from(dayClose).where(and(eq(dayClose.branchId, me.branchId), eq(dayClose.closeDate, date))).orderBy(desc(dayClose.at));
    return { on: true, date, expected, methods, closes };
  });

  app.post('/api/close', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    await needRule(ctx.db, 'RUL-085');
    const body = parse(CloseRequest, req.body);
    const me = req.user!;
    const date = body.date ?? todayLocal();
    if (date > todayLocal()) throw new HttpError(400, 'A day can be closed only on or after that day');
    const exp = await expectedFor(ctx.db, me.branchId, date);
    const expected = Object.fromEntries(exp.map((e) => [e.method, e.paise]));
    const counted = Object.fromEntries(Object.entries(body.counted).map(([k, v]) => [k, Math.round(v * 100)]));
    const methods = new Set([...Object.keys(expected), ...Object.keys(counted)]);
    let difference = 0;
    for (const m of methods) difference += (counted[m] ?? 0) - (expected[m] ?? 0);
    const anyOff = [...methods].some((m) => (counted[m] ?? 0) !== (expected[m] ?? 0));
    if (anyOff && !body.note?.trim()) throw new HttpError(400, 'The count does not match the receipts: write a note on the difference');
    const [row] = await ctx.db
      .insert(dayClose)
      .values({ organisationId: me.organisationId, branchId: me.branchId, closeDate: date, expected, counted, differencePaise: difference, note: body.note ?? null, byId: me.id, byName: me.displayName })
      .returning();
    await logActivity(ctx.db, actorOf(req), { action: 'day.close', entity: 'day_close', entityId: row!.id, section: SECTION.billing, after: { date, expected, counted, difference, note: body.note } });
    return { close: row };
  });

  // ---------------------------------------------------------------- reports (RPT-38, RPT-39)
  const range = (q: { from?: string; to?: string }) => {
    const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to! : todayLocal();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from! : `${to.slice(0, 8)}01`;
    return { from, to };
  };

  app.get<{ Querystring: { from?: string; to?: string } }>('/api/reports/revenue', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const me = req.user!;
    const { from, to } = range(req.query);
    const live = and(eq(bill.organisationId, me.organisationId), ne(bill.status, BILL_STATUS.cancelled), gte(bill.billDate, from), lte(bill.billDate, to));
    const byService = await ctx.db
      .select({ code: billItem.code, label: sql<string>`coalesce(${masterOption.labelEn}, min(${billItem.description}))`, qty: sql<number>`sum(${billItem.qty})::int`, paise: sql<number>`sum(${billItem.amountPaise})::bigint` })
      .from(billItem)
      .innerJoin(bill, eq(bill.id, billItem.billId))
      .leftJoin(masterOption, eq(masterOption.optionCode, billItem.code))
      .where(live)
      .groupBy(billItem.code, masterOption.labelEn)
      .orderBy(sql`sum(${billItem.amountPaise}) desc`);
    const byPatient = await ctx.db
      .select({
        patientId: bill.patientId,
        name: patient.name,
        patientNo: patient.patientNo,
        bills: sql<number>`count(*)::int`,
        billedPaise: sql<number>`sum(${bill.totalPaise})::bigint`,
        paidPaise: sql<number>`sum(${bill.paidPaise})::bigint`,
      })
      .from(bill)
      .innerJoin(patient, eq(patient.id, bill.patientId))
      .where(live)
      .groupBy(bill.patientId, patient.name, patient.patientNo)
      .orderBy(sql`sum(${bill.totalPaise}) desc`)
      .limit(100);
    const [tot] = await ctx.db
      .select({
        bills: sql<number>`count(*)::int`,
        subtotal: sql<number>`coalesce(sum(${bill.subtotalPaise}), 0)::bigint`,
        discount: sql<number>`coalesce(sum(${bill.discountPaise}), 0)::bigint`,
        total: sql<number>`coalesce(sum(${bill.totalPaise}), 0)::bigint`,
        paid: sql<number>`coalesce(sum(${bill.paidPaise}), 0)::bigint`,
      })
      .from(bill)
      .where(live);
    const n = (v: unknown) => Number(v ?? 0);
    return {
      from,
      to,
      totals: { bills: n(tot?.bills), subtotalPaise: n(tot?.subtotal), discountPaise: n(tot?.discount), totalPaise: n(tot?.total), paidPaise: n(tot?.paid), duePaise: n(tot?.total) - n(tot?.paid) },
      byService: byService.map((r) => ({ ...r, paise: n(r.paise) })),
      byPatient: byPatient.map((r) => ({ ...r, billedPaise: n(r.billedPaise), paidPaise: n(r.paidPaise) })),
    };
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/api/reports/close', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const me = req.user!;
    const { from, to } = range(req.query);
    const rows = await ctx.db
      .select()
      .from(dayClose)
      .where(and(eq(dayClose.branchId, me.branchId), gte(dayClose.closeDate, from), lte(dayClose.closeDate, to)))
      .orderBy(desc(dayClose.closeDate), desc(dayClose.at));
    return { from, to, closes: rows };
  });
}

/** For the bill: package rates replace list rates only when the bill came from that package. */
export async function packageOf(db: DbOrTx, organisationId: string, id: string) {
  const [p] = await db.select().from(billPackage).where(and(eq(billPackage.id, id), eq(billPackage.organisationId, organisationId)));
  if (!p) throw new HttpError(400, 'Unknown package');
  return p;
}

