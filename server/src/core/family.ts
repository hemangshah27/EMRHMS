import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/index.js';
import { family, patient, visit } from '../db/schema.js';
import { HttpError } from '../http.js';

/** Relation of the main member to themself (CORE "Form lists" FRL). */
export const FRL_SELF = 'FRL-01';

/**
 * Attach a patient to the family of another patient. When that patient has no family yet, one is made with them
 * as the main member (their patient ID is the family's reference). Returns the family id.
 */
export async function attachToFamily(
  db: DbOrTx,
  p: {
    organisationId: string;
    patientId: string;
    withPatientId: string;
    relation: string;
    userId: string;
  },
) {
  if (p.patientId === p.withPatientId) throw new HttpError(400, 'Pick another patient of the family');
  if (p.relation === FRL_SELF) throw new HttpError(400, 'The main member is already in the family; pick how this patient is related to them');
  const [other] = await db
    .select({ id: patient.id, familyId: patient.familyId })
    .from(patient)
    .where(and(eq(patient.id, p.withPatientId), eq(patient.organisationId, p.organisationId), isNull(patient.cancelledAt)));
  if (!other) throw new HttpError(404, 'That family member was not found');
  let familyId = other.familyId;
  if (!familyId) {
    const [f] = await db
      .insert(family)
      .values({
        organisationId: p.organisationId,
        headPatientId: other.id,
        createdBy: p.userId,
      })
      .returning();
    familyId = f!.id;
    await db.update(patient).set({ familyId, familyRelation: FRL_SELF }).where(eq(patient.id, other.id));
  }
  await db.update(patient).set({ familyId, familyRelation: p.relation, updatedAt: new Date() }).where(eq(patient.id, p.patientId));
  return familyId;
}

/** Leave the family. The main member can leave only when nobody else is left in it. */
export async function leaveFamily(db: DbOrTx, organisationId: string, patientId: string) {
  const [me] = await db
    .select({ familyId: patient.familyId })
    .from(patient)
    .where(and(eq(patient.id, patientId), eq(patient.organisationId, organisationId)));
  if (!me?.familyId) return;
  const [f] = await db.select().from(family).where(eq(family.id, me.familyId));
  const others = await db
    .select({ id: patient.id })
    .from(patient)
    .where(and(eq(patient.familyId, me.familyId), ne(patient.id, patientId)));
  if (f?.headPatientId === patientId && others.length > 0) throw new HttpError(409, 'This is the main member of the family. Remove the others first.');
  await db.update(patient).set({ familyId: null, familyRelation: null, updatedAt: new Date() }).where(eq(patient.id, patientId));
  // a family of one is no family: the last member is set free too
  if (others.length === 1) await db.update(patient).set({ familyId: null, familyRelation: null }).where(eq(patient.id, others[0]!.id));
}

/** The family of a patient: main member first, with each member's last visit. */
export async function familyOf(db: DbOrTx, organisationId: string, patientId: string) {
  const [me] = await db
    .select({ familyId: patient.familyId })
    .from(patient)
    .where(and(eq(patient.id, patientId), eq(patient.organisationId, organisationId)));
  if (!me?.familyId) return null;
  const [f] = await db.select().from(family).where(eq(family.id, me.familyId));
  const members = await db
    .select({
      id: patient.id,
      patientNo: patient.patientNo,
      name: patient.name,
      sex: patient.sex,
      dob: patient.dob,
      mobile: patient.mobile,
      relation: patient.familyRelation,
    })
    .from(patient)
    .where(and(eq(patient.familyId, me.familyId), isNull(patient.cancelledAt)))
    .orderBy(asc(patient.createdAt));
  const last = members.length
    ? ((await db
        .select({
          patientId: visit.patientId,
          last: sql<string>`max(${visit.visitDate})`,
        })
        .from(visit)
        .where(
          and(
            inArray(
              visit.patientId,
              members.map((m) => m.id),
            ),
            ne(visit.status, 'VIS-11-005'),
          ),
        )
        .groupBy(visit.patientId)) as { patientId: string; last: string }[])
    : [];
  const lastBy = new Map(last.map((l) => [l.patientId, l.last]));
  const head = f?.headPatientId;
  return {
    id: me.familyId,
    headPatientId: head ?? null,
    members: members
      .map((m) => ({
        ...m,
        isHead: m.id === head,
        lastVisit: lastBy.get(m.id) ?? null,
      }))
      .sort((a, b) => Number(b.isHead) - Number(a.isHead)),
  };
}

/** Patients already on a mobile number, with their family's main member, for the reminder at registration. */
export async function onSameMobile(db: DbOrTx, organisationId: string, mobile: string, exceptId?: string) {
  const rows = await db
    .select({
      id: patient.id,
      patientNo: patient.patientNo,
      name: patient.name,
      sex: patient.sex,
      dob: patient.dob,
      address: patient.address,
      city: patient.city,
      altMobile: patient.altMobile,
      familyId: patient.familyId,
      familyRelation: patient.familyRelation,
      headPatientId: family.headPatientId,
    })
    .from(patient)
    .leftJoin(family, eq(family.id, patient.familyId))
    .where(and(eq(patient.organisationId, organisationId), eq(patient.mobile, mobile), isNull(patient.cancelledAt)))
    .orderBy(desc(patient.createdAt))
    .limit(20);
  return rows.filter((r) => r.id !== exceptId);
}
