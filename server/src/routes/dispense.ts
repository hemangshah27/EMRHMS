import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { BILL_KIND, BILL_STATUS, DISPENSE_STATUS, PaymentRequest, SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { bill, billItem, masterOption, medicineDispense, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { formatBillNo, nextNumber, todayLocal, yy } from '../core/numbering.js';
import { orgCode } from '../core/org.js';
import { addPayment, billDetail } from './billing.js';
import { ruleValues } from './rules.js';

/**
 * Medicines given at the desk (user request 17 Dec 2026, RUL-105). The prescription works out quantity and
 * price per line (@avc/shared dispense.ts); each line has a "given here" tick. Only ticked lines go on the
 * medicine bill; an unticked line (bought outside) costs nothing and leaves stock alone. Stock rows are
 * written with the bill and leave stock only when the bill is paid in full.
 */

/** The bill is paid: its medicines leave stock. */
export async function stockOut(db: DbOrTx, billId: string) {
  await db
    .update(medicineDispense)
    .set({ status: DISPENSE_STATUS.out, outAt: new Date() })
    .where(and(eq(medicineDispense.billId, billId), eq(medicineDispense.status, DISPENSE_STATUS.billed)));
}

/** The bill is cancelled: medicines not yet out are dropped, medicines already out come back into stock. */
export async function cancelDispense(db: DbOrTx, billId: string) {
  await db.update(medicineDispense).set({ status: DISPENSE_STATUS.void }).where(and(eq(medicineDispense.billId, billId), eq(medicineDispense.status, DISPENSE_STATUS.billed)));
  await db.update(medicineDispense).set({ status: DISPENSE_STATUS.returned }).where(and(eq(medicineDispense.billId, billId), eq(medicineDispense.status, DISPENSE_STATUS.out)));
}

const Line = z.object({
  entryId: z.string().max(40).nullable().optional(),
  medCode: z.string().regex(/^RX-01-[\w]+$/),
  /** "6 tablets", "1 bottle (5 ml each)" */
  text: z.string().trim().max(80),
  qty: z.number().positive().max(100000),
  unit: z.string().trim().min(1).max(20),
  packs: z.number().min(0).max(100000).nullable().optional(),
  pieces: z.number().min(0).max(1000000).nullable().optional(),
  /** line amount in rupees (editable at the desk) */
  amount: z.number().min(0).max(1000000),
});
const MedicineBill = z.object({
  lines: z.array(Line).min(1).max(40),
  payment: PaymentRequest.nullable().optional(),
});

async function visitOf(db: DbOrTx, id: string, orgId: string) {
  const [v] = await db.select({ id: visit.id, patientId: visit.patientId }).from(visit).where(and(eq(visit.id, id), eq(visit.organisationId, orgId)));
  if (!v) throw new HttpError(404, 'Visit not found');
  return v;
}

/** Medicine bills of a visit (not cancelled), with the lines each one gave. */
async function visitMedicineBills(db: DbOrTx, visitId: string, orgId: string) {
  const bills = await db
    .select()
    .from(bill)
    .where(and(eq(bill.visitId, visitId), eq(bill.organisationId, orgId), eq(bill.kind, BILL_KIND.medicines), ne(bill.status, BILL_STATUS.cancelled)))
    .orderBy(asc(bill.createdAt));
  const rows = bills.length ? await db.select().from(medicineDispense).where(inArray(medicineDispense.billId, bills.map((b) => b.id))) : [];
  return bills.map((b) => ({ bill: b, lines: rows.filter((r) => r.billId === b.id) }));
}

export function dispenseRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Params: { id: string } }>('/api/visits/:id/medicine-bills', { preHandler: requireAccess(SECTION.diagnosisRx, 'view') }, async (req) => {
    const v = await visitOf(ctx.db, req.params.id, req.user!.organisationId);
    return { bills: await visitMedicineBills(ctx.db, v.id, req.user!.organisationId) };
  });

  /** Make the medicine bill for the ticked lines, with an optional payment (receipt) in the same step. */
  app.post<{ Params: { id: string } }>('/api/visits/:id/medicine-bill', { preHandler: requireAccess(SECTION.billing, 'edit') }, async (req) => {
    const body = parse(MedicineBill, req.body);
    const me = req.user!;
    if (!(await ruleValues(ctx.db)).on('RUL-105', true)) throw new HttpError(400, 'Medicines are not given at the desk (Settings > Rules RUL-105)');
    return ctx.db.transaction(async (tx) => {
      const v = await visitOf(tx, req.params.id, me.organisationId);
      const [p] = await tx.select().from(patient).where(eq(patient.id, v.patientId));
      const names = new Map(
        (await tx.select({ code: masterOption.optionCode, label: masterOption.labelEn }).from(masterOption).where(and(eq(masterOption.fieldCode, 'RX-01'), inArray(masterOption.optionCode, body.lines.map((l) => l.medCode))))).map(
          (o) => [o.code, o.label],
        ),
      );
      for (const l of body.lines) if (!names.has(l.medCode)) throw new HttpError(400, `${l.medCode} is not a medicine`);
      // a line already on a medicine bill of this visit is not billed twice
      const done = new Set((await visitMedicineBills(tx, v.id, me.organisationId)).flatMap((b) => b.lines.map((l) => l.entryId)).filter(Boolean));
      const twice = body.lines.find((l) => l.entryId && done.has(l.entryId));
      if (twice) throw new HttpError(409, `${names.get(twice.medCode)} is already on a medicine bill for this visit`);

      const amounts = body.lines.map((l) => Math.round(l.amount * 100));
      const total = amounts.reduce((n, a) => n + a, 0);
      const year = yy();
      const n = await nextNumber(tx, me.organisationId, 'bill', year);
      const [b] = await tx
        .insert(bill)
        .values({
          organisationId: me.organisationId,
          branchId: me.branchId,
          billNo: formatBillNo(await orgCode(tx, me.organisationId), year, n),
          patientId: v.patientId,
          visitId: v.id,
          billDate: todayLocal(),
          payerType: p?.payerType ?? null,
          subtotalPaise: total,
          discountType: null,
          discountPaise: 0,
          totalPaise: total,
          status: total === 0 ? BILL_STATUS.settled : BILL_STATUS.pending,
          createdBy: me.id,
          kind: BILL_KIND.medicines,
        })
        .returning();
      await tx.insert(billItem).values(
        body.lines.map((l, position) => {
          const amount = amounts[position]!;
          // 10 tablets at Rs 2 print as qty 10, rate 2; a quantity or rate that does not divide evenly prints as 1 x amount
          const whole = Number.isInteger(l.qty) && l.qty > 0 && amount % l.qty === 0;
          const what = whole ? l.text.replace(/^[\d.½]+\s*/, '') : l.text;
          return { billId: b!.id, position, code: l.medCode, description: `${names.get(l.medCode)} (${what})`, qty: whole ? l.qty : 1, ratePaise: whole ? amount / l.qty : amount, amountPaise: amount };
        }),
      );
      await tx.insert(medicineDispense).values(
        body.lines.map((l, i) => ({
          organisationId: me.organisationId,
          visitId: v.id,
          billId: b!.id,
          entryId: l.entryId ?? null,
          medCode: l.medCode,
          qty: l.qty,
          unit: l.unit,
          packs: l.packs ?? null,
          pieces: l.pieces ?? null,
          amountPaise: amounts[i]!,
          status: DISPENSE_STATUS.billed,
          createdBy: me.id,
        })),
      );
      if (total === 0) await stockOut(tx, b!.id);
      else if (body.payment) await addPayment(tx, b!, body.payment, me.id);
      const detail = await billDetail(tx, b!.id, me.organisationId);
      await logActivity(tx, actorOf(req), { action: 'bill.medicines', entity: 'bill', entityId: b!.id, section: SECTION.billing, after: { bill: detail.bill, items: detail.items, payments: detail.payments } });
      return detail;
    });
  });
}
