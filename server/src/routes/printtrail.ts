import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import type { AppContext } from '../app.js';
import { appUser, bill, branch, department, doctorProfile, masterItem, organisation, patient, staffProfile, visit } from '../db/schema.js';
import { requireLogin, workstationOf } from '../http.js';
import { ruleValues } from './rules.js';

/**
 * Print trail (user 18 Dec 2026): every print and report carries, in very small type, who is responsible and who made
 * it: organisation, its head, branch, the treating doctor (name, qualification, reg. no.), the user who printed it
 * (name, username, designation), the PC, date and time, and what it is (patient ID, visit, bill no.). Page numbers
 * come from the print page. RUL-138 turns the trail on; RUL-139 puts the treating doctor's own details on prints.
 */
export function printTrailRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { kind?: string; id?: string; ref?: string } }>('/api/print/trail', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const rules = await ruleValues(ctx.db);
    const [org] = await ctx.db.select().from(organisation).where(eq(organisation.id, me.organisationId));
    const [br] = await ctx.db.select().from(branch).where(eq(branch.id, me.branchId));
    const [owner] = await ctx.db
      .select({ name: appUser.displayName })
      .from(appUser)
      .where(and(eq(appUser.organisationId, me.organisationId), eq(appUser.allBranches, true)))
      .orderBy(asc(appUser.createdAt))
      .limit(1);
    const det = (org?.details ?? {}) as Record<string, unknown>;

    // what is printed: a visit (case paper, prescriptions, estimate) or a bill
    const id = /^[0-9a-f-]{36}$/.test(String(req.query.id ?? '')) ? String(req.query.id) : null;
    let visitId: string | null = null;
    let ref = String(req.query.ref ?? '').slice(0, 120);
    if (id && req.query.kind === 'bill') {
      const [b] = await ctx.db.select({ billNo: bill.billNo, visitId: bill.visitId, patientNo: patient.patientNo }).from(bill).innerJoin(patient, eq(patient.id, bill.patientId)).where(and(eq(bill.id, id), eq(bill.organisationId, me.organisationId)));
      if (b) {
        visitId = b.visitId;
        ref = `Bill ${b.billNo} · Patient ${b.patientNo}`;
      }
    } else if (id && req.query.kind === 'visit') {
      visitId = id;
    }
    let doctorId: string | null = null;
    if (visitId) {
      const [v] = await ctx.db
        .select({ doctorId: visit.doctorId, date: visit.visitDate, queueNo: visit.queueNo, patientNo: patient.patientNo })
        .from(visit)
        .innerJoin(patient, eq(patient.id, visit.patientId))
        .where(and(eq(visit.id, visitId), eq(visit.organisationId, me.organisationId)));
      if (v) {
        doctorId = v.doctorId;
        if (req.query.kind === 'visit') ref = `Patient ${v.patientNo} · Visit ${v.date} #${v.queueNo}`;
        else ref = `${ref} · Visit ${v.date} #${v.queueNo}`;
      }
    }
    let doctor = null;
    if (doctorId) {
      const [d] = await ctx.db
        .select({ name: appUser.displayName, p: doctorProfile, dept: department.name })
        .from(appUser)
        .leftJoin(doctorProfile, eq(doctorProfile.userId, appUser.id))
        .leftJoin(department, eq(department.id, doctorProfile.departmentId))
        .where(eq(appUser.id, doctorId));
      if (d)
        doctor = {
          name: d.name,
          title: d.p?.title ?? null,
          qualification: d.p?.qualification ?? null,
          registrationNo: d.p?.registrationNo ?? null,
          council: d.p?.council ?? null,
          signatureLine: d.p?.signatureLine ?? null,
          department: d.dept ?? null,
          profile: Boolean(d.p),
        };
    }

    // who printed it: their designation (Z1 staff), else Doctor (Z1 doctor), else Owner / user
    const [st] = await ctx.db.select({ designation: staffProfile.designation }).from(staffProfile).where(eq(staffProfile.userId, me.id));
    const [dp] = await ctx.db.select({ userId: doctorProfile.userId }).from(doctorProfile).where(eq(doctorProfile.userId, me.id));
    let role = me.allBranches ? 'Owner / admin' : 'User';
    if (dp) role = 'Doctor';
    if (st) {
      const [r] = await ctx.db.select({ data: masterItem.data }).from(masterItem).where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Form lists'), eq(masterItem.code, st.designation)));
      role = String((r?.data as Record<string, unknown> | undefined)?.['Item'] ?? st.designation);
    }

    return {
      on: rules.on('RUL-138', true),
      doctorOnPrints: rules.on('RUL-139', true),
      organisation: { name: org?.name ?? '', legalName: (det['legalName'] as string) ?? null, registrationNo: (det['registrationNo'] as string) ?? null, gstin: (det['gstin'] as string) ?? null, head: owner?.name ?? null },
      branch: { name: br?.name ?? '', code: br?.code ?? null },
      doctor,
      by: { name: me.displayName, username: me.username, role },
      workstation: workstationOf(req),
      at: new Date().toISOString(),
      ref,
    };
  });
}
