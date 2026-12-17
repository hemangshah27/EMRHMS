import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION, VISIT_STATUS } from '@avc/shared';
import type { AppContext } from '../app.js';
import { appUser, patient, visit, visitArea } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess, requireAny, requireLogin } from '../http.js';
import { todayLocal } from '../core/numbering.js';
import { AREA, allAreas, areaList, moveToArea, timelineReport } from '../core/timeline.js';
import { ruleValues } from './rules.js';

const MOVERS = [
  SECTION.queue,
  SECTION.registration,
  SECTION.examination,
  SECTION.diagnosisRx,
  SECTION.visionRefraction,
  SECTION.eyeExam,
  SECTION.eyeTests,
  SECTION.billing,
] as const;
const MoveRequest = z.object({
  area: z
    .string()
    .regex(/^ARE-\d{2}$/)
    .nullable(),
});
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Days back used for the averages behind the expected wait. */
const EXPECTED_WAIT_DAYS = 30;
/** Minutes per patient with the doctor when the clinic has no timings yet. */
const FALLBACK_DOCTOR_MIN = 10;

/**
 * Patient timeline (Dec 2026): where each patient is now, start and end at each area, and the reports built on
 * it (RPT-24 OPD tracking / bottleneck, RPT-32 waiting badge, RPT-33 per staff, RPT-34 peak hours, RPT-35
 * expected wait, RPT-36 total visit time).
 */
export function timelineRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/areas', { preHandler: requireLogin }, async () => {
    const r = await ruleValues(ctx.db);
    return {
      areas: await areaList(ctx.db),
      waitAmber: r.num('RUL-011', 20),
      waitRed: r.num('RUL-012', 40),
      expectedWait: r.on('RUL-013', true),
    };
  });

  app.get<{ Params: { id: string } }>('/api/visits/:id/areas', { preHandler: requireAny([...MOVERS], 'view') }, async (req) => {
    const [v] = await ctx.db
      .select({ id: visit.id, createdAt: visit.createdAt })
      .from(visit)
      .where(and(eq(visit.id, req.params.id), eq(visit.organisationId, req.user!.organisationId)));
    if (!v) throw new HttpError(404, 'Visit not found');
    const stays = await ctx.db.select().from(visitArea).where(eq(visitArea.visitId, v.id)).orderBy(asc(visitArea.startedAt));
    return { arrived: v.createdAt, stays };
  });

  app.post<{ Params: { id: string } }>('/api/visits/:id/area', { preHandler: requireAny([...MOVERS], 'edit') }, async (req) => {
    const { area } = parse(MoveRequest, req.body);
    const me = req.user!;
    const [v] = await ctx.db
      .select()
      .from(visit)
      .where(and(eq(visit.id, req.params.id), eq(visit.organisationId, me.organisationId)));
    if (!v) throw new HttpError(404, 'Visit not found');
    if (v.status === VISIT_STATUS.cancelled) throw new HttpError(409, 'This visit is cancelled');
    if (area && !(await allAreas(ctx.db)).some((a) => a.code === area)) throw new HttpError(400, `${area} is not a patient area`);
    return ctx.db.transaction(async (tx) => {
      const row = await moveToArea(tx, {
        organisationId: me.organisationId,
        visitId: v.id,
        area,
        userId: me.id,
      });
      await logActivity(tx, actorOf(req), {
        action: 'visit.area',
        entity: 'visit',
        entityId: v.id,
        section: SECTION.queue,
        after: { area },
      });
      return { stay: row };
    });
  });

  /** RPT-35: rough expected wait for a patient added now: patients ahead x average minutes with the doctor. */
  app.get('/api/queue/expected-wait', { preHandler: requireAny([SECTION.queue, SECTION.registration], 'view') }, async (req) => {
    const me = req.user!;
    const today = todayLocal();
    const since = todayLocal(new Date(Date.now() - EXPECTED_WAIT_DAYS * 86400000));
    const todays = await ctx.db
      .select({
        id: visit.id,
        status: visit.status,
        doctorId: visit.doctorId,
      })
      .from(visit)
      .where(and(eq(visit.branchId, me.branchId), eq(visit.visitDate, today)));
    const ahead = todays.filter((v) => v.status === VISIT_STATUS.waiting || v.status === VISIT_STATUS.engaged).length;
    const doctors = Math.max(
      1,
      new Set(
        todays
          .filter((v) => v.status === VISIT_STATUS.engaged || v.status === VISIT_STATUS.completed)
          .map((v) => v.doctorId)
          .filter(Boolean),
      ).size,
    );
    const stays = await ctx.db
      .select({ startedAt: visitArea.startedAt, endedAt: visitArea.endedAt })
      .from(visitArea)
      .innerJoin(visit, eq(visit.id, visitArea.visitId))
      .where(and(eq(visit.branchId, me.branchId), eq(visitArea.area, AREA.doctor), gte(visit.visitDate, since)));
    const times = stays
      .filter((s) => s.endedAt)
      .map((s) => (s.endedAt!.getTime() - s.startedAt.getTime()) / 60000)
      .filter((m) => m > 0 && m < 180);
    const perPatient = times.length >= 5 ? times.reduce((a, b) => a + b, 0) / times.length : FALLBACK_DOCTOR_MIN;
    return {
      ahead,
      doctors,
      perPatientMin: Math.round(perPatient * 10) / 10,
      fromTimings: times.length >= 5,
      expectedMin: Math.round((ahead * perPatient) / doctors),
    };
  });

  /** RPT-24, 33, 34, 36 over a date range (default today). */
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/reports/timeline', { preHandler: requireAccess(SECTION.reports, 'view') }, async (req) => {
    const me = req.user!;
    const from = req.query.from && DATE.test(req.query.from) ? req.query.from : todayLocal();
    const to = req.query.to && DATE.test(req.query.to) ? req.query.to : from;
    const visits = await ctx.db
      .select({
        id: visit.id,
        createdAt: visit.createdAt,
        completedAt: visit.completedAt,
        status: visit.status,
        visitDate: visit.visitDate,
        patientNo: patient.patientNo,
        name: patient.name,
        doctorId: visit.doctorId,
      })
      .from(visit)
      .innerJoin(patient, eq(patient.id, visit.patientId))
      .where(and(eq(visit.branchId, me.branchId), gte(visit.visitDate, from), lte(visit.visitDate, to), ne(visit.status, VISIT_STATUS.cancelled)))
      .orderBy(asc(visit.createdAt));
    const ids = visits.map((v) => v.id);
    const stays = ids.length
      ? await ctx.db
          .select({
            visitId: visitArea.visitId,
            area: visitArea.area,
            startedAt: visitArea.startedAt,
            endedAt: visitArea.endedAt,
            startedBy: visitArea.startedBy,
          })
          .from(visitArea)
          .where(inArray(visitArea.visitId, ids))
      : [];
    // time with the doctor counts for the visit's doctor, whoever pressed Call in
    const doctorOf = new Map(visits.map((v) => [v.id, v.doctorId]));
    for (const s of stays) if (s.area === AREA.doctor) s.startedBy = doctorOf.get(s.visitId) ?? s.startedBy;
    const users = await ctx.db.select({ id: appUser.id, name: appUser.displayName }).from(appUser).where(eq(appUser.organisationId, me.organisationId));
    return {
      from,
      to,
      ...timelineReport(visits, stays, new Map(users.map((u) => [u.id, u.name])), await allAreas(ctx.db)),
    };
  });
}
