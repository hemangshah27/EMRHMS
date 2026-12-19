import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { CancelRequest, FamilyLinkRequest, PatientInput, RegisterPatientRequest, SECTION, dobFromAge, normalizeMobile, phoneRule, type PatientInput as PatientInputT } from '@avc/shared';
import type { AppContext } from '../app.js';
import type { DbOrTx } from '../db/index.js';
import { bill, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { formatPatientNo, nextNumber, yy } from '../core/numbering.js';
import { orgCode } from '../core/org.js';
import { createVisit } from './visits.js';
import { ruleValues } from './rules.js';
import { attachToFamily, familyOf, leaveFamily, onSameMobile } from '../core/family.js';
import { recordMobileChange } from './frontdesk.js';
import { cleanPayerDetails, countryCodes, payerFields } from '../core/contact.js';

/**
 * Screen rules for patient details (Settings > Rules): mobile needed (RUL-001), digits without the country
 * code (RUL-002), default country code (RUL-003), country picker (RUL-087, CORE "Country codes"),
 * payer details (RUL-089) and their Required boxes (RUL-090). Numbers are kept without the country code.
 */
async function applyMobileRules(db: DbOrTx, values: ReturnType<typeof patientValues>) {
  const rules = await ruleValues(db);
  const digits = rules.num('RUL-002', 10);
  const cc = rules.num('RUL-003', 91);
  const picker = rules.on('RUL-087', true);
  const countries = picker ? await countryCodes(db) : [];
  if (!values.mobile && rules.on('RUL-001')) throw new HttpError(400, 'Mobile number is needed (Settings > Rules RUL-001)');
  for (const [k, ck] of [
    ['mobile', 'mobileCc'],
    ['altMobile', 'altMobileCc'],
  ] as const) {
    if (!picker || !values[k]) values[ck] = null;
    if (values[ck] && !countries.some((c) => c.code === values[ck])) throw new HttpError(400, `Unknown country code ${values[ck]}`);
    const r = phoneRule(values[ck], countries, cc, digits);
    const n = normalizeMobile(values[k], r.min, r.dial, r.max);
    if (!n.ok) throw new HttpError(400, k === 'altMobile' ? `Other mobile: ${n.error}` : n.error);
    values[k] = n.local;
  }
  if (rules.on('RUL-089', true) && values.payerType && values.payerType !== 'PAY-01') {
    const p = cleanPayerDetails(await payerFields(db), values.payerType, values.payerDetails, rules.on('RUL-090'));
    if (!p.ok) throw new HttpError(400, p.error);
    values.payerDetails = p.value;
  } else if (!values.payerType || values.payerType === 'PAY-01') values.payerDetails = null;
  // rule off: leave the saved payer details as they are
  else delete (values as Partial<typeof values>).payerDetails;
  return rules;
}

function patientValues(p: PatientInputT) {
  return {
    name: p.name,
    nameLocal: p.nameLocal ?? null,
    sex: p.sex,
    dob: p.dob ?? dobFromAge(p.ageYears!),
    dobEstimated: !p.dob,
    mobile: p.mobile || null,
    altMobile: p.altMobile || null,
    mobileCc: p.mobileCc || null,
    altMobileCc: p.altMobileCc || null,
    ...(p.email !== undefined && { email: p.email || null }),
    address: p.address ?? null,
    city: p.city ?? null,
    bloodGroup: p.bloodGroup ?? null,
    referralType: p.referralType ?? null,
    referredBy: p.referredBy ?? null,
    payerType: p.payerType ?? null,
    payerDetails: (p.payerDetails ?? null) as Record<string, string> | null,
    occupation: p.occupation?.length ? p.occupation.join(',') : null,
    allergies: p.allergies ?? null,
    riskNote: p.riskNote ?? null,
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
    const me = req.user!;
    const values = patientValues(body.patient);
    const rules = await applyMobileRules(ctx.db, values);
    if (!body.consent && rules.on('RUL-005', true)) throw new HttpError(400, 'The general consent (CF-GEN-01) must be explained and signed before registration');
    if (body.startVisit && rules.on('RUL-008') && !(body.startVisit.reasons?.length || body.startVisit.reason))
      throw new HttpError(400, "Tick the reason for visit before adding to today's queue (Settings > Rules RUL-008)");
    if (!body.allowDuplicate && rules.on('RUL-006', true)) {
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
          ...(body.consent ? { consentForm: 'CF-GEN-01', consentAt: new Date(), consentBy: me.id } : {}),
          createdBy: me.id,
          ...(values.occupation ? { occupationBy: me.id, occupationAt: new Date() } : {}),
        })
        .returning();
      await logActivity(tx, actorOf(req), { action: 'patient.create', entity: 'patient', entityId: p!.id, section: SECTION.registration, after: p });
      if (body.family) {
        await attachToFamily(tx, { organisationId: me.organisationId, patientId: p!.id, withPatientId: body.family.withPatientId, relation: body.family.relation, userId: me.id });
        await logActivity(tx, actorOf(req), { action: 'patient.family', entity: 'patient', entityId: p!.id, section: SECTION.registration, after: body.family });
      }
      let v = null;
      if (body.startVisit) v = await createVisit(tx, req, { patientId: p!.id, ...body.startVisit });
      const [saved] = await tx.select().from(patient).where(eq(patient.id, p!.id));
      return { patient: saved, visit: v };
    });
  });

  app.put<{ Params: { id: string } }>('/api/patients/:id', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const input = parse(PatientInput, req.body);
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      const [before] = await tx.select().from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
      if (!before) throw new HttpError(404, 'Patient not found');
      const values = patientValues(input);
      await applyMobileRules(tx, values);
      // Keep the exact birth date if only the age box was re-sent unchanged.
      if (!input.dob && before.dob && before.dobEstimated && input.ageYears != null) values.dob = before.dob;
      const occ = values.occupation !== before.occupation ? { occupationBy: me.id, occupationAt: new Date() } : {};
      const [after] = await tx.update(patient).set({ ...values, ...occ, updatedAt: new Date() }).where(eq(patient.id, before.id)).returning();
      await recordMobileChange(tx, me, before.id, before, values);
      await logActivity(tx, actorOf(req), { action: 'patient.update', entity: 'patient', entityId: before.id, section: SECTION.registration, before, after });
      return { patient: after };
    });
  });

  /** Family linking: patients already on this mobile number (a shared family number is not a duplicate). */
  app.get<{ Querystring: { mobile?: string; except?: string } }>('/api/patients/same-mobile', { preHandler: requireAccess(SECTION.registration, 'view') }, async (req) => {
    const rules = await ruleValues(ctx.db);
    const n = normalizeMobile(req.query.mobile ?? '', rules.num('RUL-002', 10), rules.num('RUL-003', 91));
    if (!n.ok || !n.local) return { patients: [] };
    return { patients: await onSameMobile(ctx.db, req.user!.organisationId, n.local, req.query.except) };
  });

  app.get<{ Params: { id: string } }>('/api/patients/:id/family', { preHandler: requireAccess(SECTION.registration, 'view') }, async (req) => ({
    family: await familyOf(ctx.db, req.user!.organisationId, req.params.id),
  }));

  app.post<{ Params: { id: string } }>('/api/patients/:id/family', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const body = parse(FamilyLinkRequest, req.body);
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      const [p] = await tx.select({ id: patient.id, familyId: patient.familyId }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
      if (!p) throw new HttpError(404, 'Patient not found');
      await attachToFamily(tx, { organisationId: me.organisationId, patientId: p.id, withPatientId: body.withPatientId, relation: body.relation, userId: me.id });
      await logActivity(tx, actorOf(req), { action: 'patient.family', entity: 'patient', entityId: p.id, section: SECTION.registration, before: { familyId: p.familyId }, after: body });
      return { family: await familyOf(tx, me.organisationId, p.id) };
    });
  });

  app.delete<{ Params: { id: string } }>('/api/patients/:id/family', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const me = req.user!;
    return ctx.db.transaction(async (tx) => {
      await leaveFamily(tx, me.organisationId, req.params.id);
      await logActivity(tx, actorOf(req), { action: 'patient.family.leave', entity: 'patient', entityId: req.params.id, section: SECTION.registration });
      return { family: null };
    });
  });

  /** Staff tick Verified once the patient got the WhatsApp confirmation (RUL-004); untick to undo. */
  app.post<{ Params: { id: string }; Body: { verified?: boolean } }>('/api/patients/:id/mobile-verified', { preHandler: requireAccess(SECTION.registration, 'edit') }, async (req) => {
    const me = req.user!;
    const [p] = await ctx.db.select().from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    if (req.body?.verified !== false && !p.mobile) throw new HttpError(400, 'This patient has no mobile number');
    const set = req.body?.verified === false ? { mobileVerifiedAt: null, mobileVerifiedBy: null, mobileVerifiedNumber: null } : { mobileVerifiedAt: new Date(), mobileVerifiedBy: me.id, mobileVerifiedNumber: p.mobile };
    const [after] = await ctx.db.update(patient).set(set).where(eq(patient.id, p.id)).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'patient.mobile-verified', entity: 'patient', entityId: p.id, section: SECTION.registration, before: { at: p.mobileVerifiedAt, number: p.mobileVerifiedNumber }, after: set });
    return { patient: after };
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
