import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { CancelRequest, PatientInput, RegisterPatientRequest, SECTION, dobFromAge, type PatientInput as PatientInputT } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { bill, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { formatPatientNo, nextNumber, yy } from '../core/numbering.js';
import { orgCode } from '../core/org.js';
import { createVisit } from './visits.js';

function patientValues(p: PatientInputT) {
  return {
    name: p.name,
    nameLocal: p.nameLocal ?? null,
    sex: p.sex,
    dob: p.dob ?? dobFromAge(p.ageYears!),
    dobEstimated: !p.dob,
    mobile: p.mobile || null,
    altMobile: p.altMobile || null,
    address: p.address ?? null,
    city: p.city ?? null,
    bloodGroup: p.bloodGroup ?? null,
    referralType: p.referralType ?? null,
    referredBy: p.referredBy ?? null,
    payerType: p.payerType ?? null,
    occupation: p.occupation?.length ? p.occupation.join(',') : null,
    allergies: p.allergies ?? null,
    oldId: p.oldId ?? null,
    printLanguage: p.printLanguage,
  };
}

/** Possible duplicates: same mobile with the same name or birth date, or the same old ID. */
async function findDuplicates(db: DbOrTx, orgId: string, p: ReturnType<typeof patientValues>, exceptId?: string) {
  const conds = [];
  if (p.mobile) {
    conds.push(and(eq(patient.mobile, p.mobile), or(sql`lower(${patient.name}) = lower(${p.name})`, eq(patient.dob, p.dob))));
  }
  if (p.oldId) conds.push(eq(patient.oldId, p.oldId));
  if (!conds.length) return [];
  const rows = await db
    .select({ id: patient.id, patientNo: patient.patientNo, name: patient.name, mobile: patient.mobile, dob: patient.dob })
    .from(patient)
    .where(and(eq(patient.organisationId, orgId), isNull(patient.cancelledAt), or(...conds)))
    .limit(10);
  return rows.filter((r) => r.id !== exceptId);
}

export function patientRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Search by name (English or local script), patient ID, old ID or mobile. */
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/patients', { preHandler: requireAccess(SECTION.registration, 'view') }, async (req) => {
    const q = (req.query.q ?? '').trim();
    const limit = Math.min(Number(req.query.limit ?? 30), 100);
    const me = req.user!;
    const digits = q.replace(/\D/g, '');
    const where = and(
      eq(patient.organisationId, me.organisationId),
      isNull(patient.cancelledAt),
      q
        ? or(
            ilike(patient.name, `%${q}%`),
            ilike(patient.nameLocal, `%${q}%`),
            ilike(patient.patientNo, `%${q}%`),
            ilike(patient.oldId, `%${q}%`),
            digits.length >= 4 ? ilike(patient.mobile, `%${digits}%`) : undefined,
          )
        : undefined,
    );
    const rows = await ctx.db.select().from(patient).where(where).orderBy(desc(patient.createdAt)).limit(limit);
    return { patients: rows };
  });

  app.get<{ Params: { id: string } }>('/api/patients/:id', { preHandler: requireAccess(SECTION.registration, 'view') }, async (req) => {
    const [p] = await ctx.db.select().from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, req.user!.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    const visits = await ctx.db.select().from(visit).where(eq(visit.patientId, p.id)).orderBy(desc(visit.createdAt)).limit(100);
    const bills = await ctx.db.select().from(bill).where(eq(bill.patientId, p.id)).orderBy(desc(bill.createdAt)).limit(100);
    // DPDP: record who looked at which patient.
    await logActivity(ctx.db, actorOf(req), { action: 'patient.view', entity: 'patient', entityId: p.id, section: SECTION.registration });
    return { patient: p, visits, bills };
  });

  app.post('/api/patients', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req, reply) => {
    const body = parse(RegisterPatientRequest, req.body);
    if (!body.consent) throw new HttpError(400, 'The general consent (CF-GEN-01) must be explained and signed before registration');
    const me = req.user!;
    const values = patientValues(body.patient);
    if (!body.allowDuplicate) {
      const dups = await findDuplicates(ctx.db, me.organisationId, values);
      if (dups.length) return reply.status(409).send({ error: 'This patient may already be registered', duplicates: dups });
    }
    return ctx.db.transaction(async (tx) => {
      const year = yy();
      const n = await nextNumber(tx, me.organisationId, 'patient', year);
      const [p] = await tx
        .insert(patient)
        .values({
          ...values,
          organisationId: me.organisationId,
          branchId: me.branchId,
          patientNo: formatPatientNo(await orgCode(tx, me.organisationId), year, n),
          consentForm: 'CF-GEN-01',
          consentAt: new Date(),
          consentBy: me.id,
          createdBy: me.id,
          ...(values.occupation ? { occupationBy: me.id, occupationAt: new Date() } : {}),
        })
        .returning();
      await logActivity(tx, actorOf(req), { action: 'patient.create', entity: 'patient', entityId: p!.id, section: SECTION.registration, after: p });
      let v = null;
      if (body.startVisit) v = await createVisit(tx, req, { patientId: p!.id, ...body.startVisit });
      return { patient: p, visit: v };
    });
  });

  app.put<{ Params: { id: string } }>('/api/patients/:id', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const input = parse(PatientInput, req.body);
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      const [before] = await tx.select().from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
      if (!before) throw new HttpError(404, 'Patient not found');
      const values = patientValues(input);
      // Keep the exact birth date if only the age box was re-sent unchanged.
      if (!input.dob && before.dob && before.dobEstimated && input.ageYears != null) values.dob = before.dob;
      const occ = values.occupation !== before.occupation ? { occupationBy: me.id, occupationAt: new Date() } : {};
      const [after] = await tx.update(patient).set({ ...values, ...occ, updatedAt: new Date() }).where(eq(patient.id, before.id)).returning();
      await logActivity(tx, actorOf(req), { action: 'patient.update', entity: 'patient', entityId: before.id, section: SECTION.registration, before, after });
      return { patient: after };
    });
  });

  app.post<{ Params: { id: string } }>('/api/patients/:id/cancel', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const { reason } = parse(CancelRequest, req.body);
    const me = req.user!;
    const [p] = await ctx.db
      .update(patient)
      .set({ cancelledAt: new Date(), cancelReason: reason })
      .where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId), isNull(patient.cancelledAt)))
      .returning();
    if (!p) throw new HttpError(404, 'Patient not found');
    await logActivity(ctx.db, actorOf(req), { action: 'patient.cancel', entity: 'patient', entityId: p.id, section: SECTION.registration, after: { reason } });
    return { patient: p };
  });
}
