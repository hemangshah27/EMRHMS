import { AREA, touchArea } from '../core/timeline.js';
import { ruleValues } from './rules.js';
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { BILL_STATUS, CancelRequest, CreateBillRequest, DISCOUNT, PaymentRequest, SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { appUser, bill, billItem, masterOption, patient, payment, visit, visitCharge } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { formatBillNo, formatReceiptNo, nextNumber, todayLocal, yy } from '../core/numbering.js';
import { orgCode } from '../core/org.js';
import { approveDiscount, packageOf } from './money.js';
import { cancelDispense, stockOut } from './dispense.js';

const paise = (rupees: number) => Math.round(rupees * 100);

/** Subtotal, discount and total in paise. Exported for tests. */
export function computeTotals(items: { qty: number; rate: number }[], discount?: { type: string; value: number } | null) {
  const subtotal = items.reduce((n, i) => n + i.qty * paise(i.rate), 0);
  let disc = 0;
  if (discount && discount.type === DISCOUNT.fixed) disc = paise(discount.value);
  if (discount && discount.type === DISCOUNT.percent) {
    if (discount.value > 100) throw new HttpError(400, 'Discount cannot be more than 100%');
    disc = Math.round((subtotal * discount.value) / 100);
  }
  if (disc > subtotal) throw new HttpError(400, 'Discount cannot be more than the bill');
  return { subtotal, discount: disc, total: subtotal - disc };
}

export async function addPayment(
  db: DbOrTx,
  b: { id: string; organisationId: string; totalPaise: number; paidPaise: number },
  p: { method: string; amount: number; reference?: string | null },
  userId: string,
) {
  const amount = paise(p.amount);
  if (amount <= 0) return null;
  if (b.paidPaise + amount > b.totalPaise) throw new HttpError(400, 'Payment is more than the amount due');
  const [m] = await db.select().from(masterOption).where(and(eq(masterOption.optionCode, p.method), eq(masterOption.fieldCode, 'BL-02')));
  if (!m) throw new HttpError(400, 'Unknown payment method');
  const year = yy();
  const n = await nextNumber(db, b.organisationId, 'receipt', year);
  const [row] = await db
    .insert(payment)
    .values({ billId: b.id, receiptNo: formatReceiptNo(await orgCode(db, b.organisationId), year, n), method: p.method, amountPaise: amount, reference: p.reference ?? null, receivedBy: userId })
    .returning();
  const paid = b.paidPaise + amount;
  await db.update(bill).set({ paidPaise: paid, status: paid >= b.totalPaise ? BILL_STATUS.settled : BILL_STATUS.pending }).where(eq(bill.id, b.id));
  // medicines given at the desk leave stock only once their bill is paid in full (RUL-105)
  if (paid >= b.totalPaise) await stockOut(db, b.id);
  return row!;
}

export async function billDetail(db: DbOrTx, id: string, orgId: string) {
  const [b] = await db.select().from(bill).where(and(eq(bill.id, id), eq(bill.organisationId, orgId)));
  if (!b) throw new HttpError(404, 'Bill not found');
  const items = await db.select().from(billItem).where(eq(billItem.billId, b.id)).orderBy(asc(billItem.position));
  const payments = await db.select().from(payment).where(eq(payment.billId, b.id)).orderBy(asc(payment.receivedAt));
  const [p] = await db.select().from(patient).where(eq(patient.id, b.patientId));
  const [by] = b.createdBy ? await db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, b.createdBy)) : [];
  return { bill: b, items, payments, patient: p, createdByName: by?.name ?? null };
}

export function billingRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { date?: string; patientId?: string } }>('/api/bills', { preHandler: requireAccess(SECTION.billing, 'view') }, async (req) => {
    const me = req.user!;
    const rows = await ctx.db
      .select({ bill, patientNo: patient.patientNo, patientName: patient.name })
      .from(bill)
      .innerJoin(patient, eq(patient.id, bill.patientId))
      .where(
        and(
          eq(bill.organisationId, me.organisationId),
          req.query.patientId ? eq(bill.patientId, req.query.patientId) : eq(bill.billDate, req.query.date ?? todayLocal()),
        ),
      )
      .orderBy(desc(bill.createdAt));
    return { bills: rows };
  });

  app.get<{ Params: { id: string } }>('/api/bills/:id', { preHandler: requireAccess(SECTION.billing, 'view') }, async (req) => billDetail(ctx.db, req.params.id, req.user!.organisationId));

  app.post('/api/bills', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    const body = parse(CreateBillRequest, req.body);
    const me = req.user!;
    if (body.discount && body.discount.value > 0 && !body.discount.reason?.trim() && (await ruleValues(ctx.db)).on('RUL-009', true))
      throw new HttpError(400, 'Give a reason for the discount (Settings > Rules RUL-009)');
    return ctx.db.transaction(async (tx) => {
      const [p] = await tx.select().from(patient).where(and(eq(patient.id, body.patientId), eq(patient.organisationId, me.organisationId)));
      if (!p) throw new HttpError(404, 'Patient not found');
      if (body.visitId) {
        const [v] = await tx.select({ patientId: visit.patientId }).from(visit).where(eq(visit.id, body.visitId));
        if (!v || v.patientId !== p.id) throw new HttpError(400, 'That visit is not this patient\'s');
      }
      const services = await tx
        .select({ code: masterOption.optionCode, label: masterOption.labelEn })
        .from(masterOption)
        .where(and(eq(masterOption.fieldCode, 'BL-01'), inArray(masterOption.optionCode, body.items.map((i) => i.code))));
      const label = new Map(services.map((s) => [s.code, s.label]));
      for (const i of body.items) if (!label.has(i.code)) throw new HttpError(400, `${i.code} is not a billing service`);
      const t = computeTotals(body.items, body.discount);
      // RUL-083 / RUL-084: a discount above the limit needs an approver's PIN
      const approvedBy = await approveDiscount(tx, me.organisationId, t.subtotal, t.discount, body.discount?.approvalPin);
      if (body.packageId) await packageOf(tx, me.organisationId, body.packageId);

      const year = yy();
      const n = await nextNumber(tx, me.organisationId, 'bill', year);
      const [b] = await tx
        .insert(bill)
        .values({
          organisationId: me.organisationId,
          branchId: me.branchId,
          billNo: formatBillNo(await orgCode(tx, me.organisationId), year, n),
          patientId: p.id,
          visitId: body.visitId ?? null,
          billDate: todayLocal(),
          payerType: body.payerType ?? p.payerType ?? null,
          subtotalPaise: t.subtotal,
          discountType: body.discount?.type ?? DISCOUNT.none,
          discountValue: body.discount ? String(body.discount.value) : null,
          discountPaise: t.discount,
          discountReason: body.discount?.reason ?? null,
          totalPaise: t.total,
          status: t.total === 0 ? BILL_STATUS.settled : BILL_STATUS.pending,
          createdBy: me.id,
          packageId: body.packageId ?? null,
          discountApprovedBy: approvedBy,
        })
        .returning();
      await tx.insert(billItem).values(
        body.items.map((i, position) => ({
          billId: b!.id,
          position,
          code: i.code,
          description: i.description ?? label.get(i.code)!,
          qty: i.qty,
          ratePaise: paise(i.rate),
          amountPaise: i.qty * paise(i.rate),
        })),
      );
      if (body.payment) await addPayment(tx, b!, body.payment, me.id);
      // procedures marked on the visit by the optometrist or doctor are now billed
      if (body.visitId) {
        const codes = body.items.map((i) => i.code);
        await tx
          .update(visitCharge)
          .set({ billId: b!.id })
          .where(and(eq(visitCharge.visitId, body.visitId), isNull(visitCharge.billId), inArray(visitCharge.serviceCode, codes)));
      }
      // patient timeline: saving the bill ends the time at billing (started when the bill screen opened)
      if (body.visitId) await touchArea(tx, { organisationId: me.organisationId, visitId: body.visitId, area: AREA.billing, userId: me.id });
      const detail = await billDetail(tx, b!.id, me.organisationId);
      await logActivity(tx, actorOf(req), { action: 'bill.create', entity: 'bill', entityId: b!.id, section: SECTION.billing, after: { bill: detail.bill, items: detail.items, payments: detail.payments } });
      return detail;
    });
  });

  app.post<{ Params: { id: string } }>('/api/bills/:id/payments', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    const body = parse(PaymentRequest, req.body);
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM bill WHERE id = ${req.params.id} FOR UPDATE`);
      const { bill: b } = await billDetail(tx, req.params.id, me.organisationId);
      if (b.status === BILL_STATUS.cancelled) throw new HttpError(409, 'This bill was cancelled');
      const pay = await addPayment(tx, b, body, me.id);
      await logActivity(tx, actorOf(req), { action: 'bill.payment', entity: 'bill', entityId: b.id, section: SECTION.billing, after: pay });
      return billDetail(tx, b.id, me.organisationId);
    });
  });

  /** Bills are never deleted: a cancelled bill keeps its number, items and reason. */
  app.post<{ Params: { id: string } }>('/api/bills/:id/cancel', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    const { reason } = parse(CancelRequest, req.body);
    const me = req.user!;
    const { bill: b } = await billDetail(ctx.db, req.params.id, me.organisationId);
    if (b.status === BILL_STATUS.cancelled) throw new HttpError(409, 'Already cancelled');
    await ctx.db.update(bill).set({ status: BILL_STATUS.cancelled, cancelledAt: new Date(), cancelledBy: me.id, cancelReason: reason }).where(eq(bill.id, b.id));
    // procedures from the visit wait for a new bill again
    await ctx.db.update(visitCharge).set({ billId: null }).where(eq(visitCharge.billId, b.id));
    await cancelDispense(ctx.db, b.id);
    await logActivity(ctx.db, actorOf(req), {
      action: 'bill.cancel',
      entity: 'bill',
      entityId: b.id,
      section: SECTION.billing,
      before: { status: b.status, paidPaise: b.paidPaise },
      after: { status: BILL_STATUS.cancelled, reason, refundDuePaise: b.paidPaise },
    });
    return billDetail(ctx.db, b.id, me.organisationId);
  });

  /** Day summary: visits, new patients, billed, collected by payment method. */
  app.get<{ Querystring: { date?: string } }>('/api/reports/day', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const me = req.user!;
    const date = req.query.date ?? todayLocal();
    const [s] = (await ctx.db.execute(sql`
      SELECT
        (SELECT count(*) FROM visit WHERE branch_id = ${me.branchId} AND visit_date = ${date} AND status <> 'VIS-11-005')::int AS visits,
        (SELECT count(*) FROM patient WHERE branch_id = ${me.branchId} AND created_at::date = ${date}::date AND cancelled_at IS NULL)::int AS new_patients,
        (SELECT count(*) FROM bill WHERE branch_id = ${me.branchId} AND bill_date = ${date} AND status <> 'BL-04-004')::int AS bills,
        (SELECT coalesce(sum(total_paise), 0) FROM bill WHERE branch_id = ${me.branchId} AND bill_date = ${date} AND status <> 'BL-04-004')::bigint AS billed_paise,
        (SELECT coalesce(sum(total_paise - paid_paise), 0) FROM bill WHERE branch_id = ${me.branchId} AND bill_date = ${date} AND status = 'BL-04-002')::bigint AS due_paise
    `)) as unknown as Record<string, number | string>[];
    const byMethod = (await ctx.db.execute(sql`
      SELECT p.method, mo.label_en AS label, count(*)::int AS n, sum(p.amount_paise)::bigint AS paise
      FROM payment p JOIN bill b ON b.id = p.bill_id LEFT JOIN master_option mo ON mo.option_code = p.method
      WHERE b.branch_id = ${me.branchId} AND p.received_at::date = ${date}::date AND b.status <> 'BL-04-004'
      GROUP BY p.method, mo.label_en ORDER BY p.method
    `)) as unknown as { method: string; label: string; n: number; paise: string }[];
    return {
      date,
      visits: Number(s?.visits ?? 0),
      newPatients: Number(s?.new_patients ?? 0),
      bills: Number(s?.bills ?? 0),
      billedPaise: Number(s?.billed_paise ?? 0),
      duePaise: Number(s?.due_paise ?? 0),
      collected: byMethod.map((m) => ({ method: m.method, label: m.label, count: m.n, paise: Number(m.paise) })),
    };
  });
}
