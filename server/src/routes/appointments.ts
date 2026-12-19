import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, lt, notInArray, sql } from 'drizzle-orm';
import { APPOINTMENT_STATUS, AppointmentRequest, AppointmentStatusRequest, SECTION } from '@avc/shared';
import { soleDoctorId } from './lists.js';
import type { AppContext } from '../app.js';
import { appUser, appointment, patient } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, requireAccess } from '../http.js';
import { createVisit } from './visits.js';
import { ruleValues } from './rules.js';
import { closedDaySet, doctorDays, doctorsWithSittings } from '../core/schedule.js';
import type { DbOrTx } from '../db/index.js';

const OUTSIDE = 'OUTSIDE_SITTING';

/**
 * Why a booking does not fit the doctor's timetable (Z1 Timings), or null when it fits. A doctor with no sittings
 * at all is not checked, so a clinic that has not set timings books as before. The message starts with
 * OUTSIDE_SITTING so the screen can ask "Book anyway?".
 */
export async function outsideSitting(db: DbOrTx, q: { doctorId: string; branchId: string; startAt: Date }): Promise<string | null> {
  if (!(await doctorsWithSittings(db, [q.doctorId])).has(q.doctorId)) return null;
  const d = q.startAt;
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if ((await closedDaySet(db))(date)) return `${OUTSIDE}: the clinic is closed on this day.`;
  const days = await doctorDays(db, { doctorId: q.doctorId, branchId: q.branchId, from: date, to: date, includeClosed: true });
  if (!days.length) return `${OUTSIDE}: the doctor does not sit on this day in this branch.`;
  const s = days.find((x) => time >= x.from && time < x.to);
  if (!s) return `${OUTSIDE}: the doctor sits ${days.map((x) => `${x.from} to ${x.to}`).join(' and ')} on this day; ${time} is outside.`;
  if (s.maxPatients != null) {
    const start = new Date(`${date}T${s.from}:00`);
    const end = new Date(`${date}T${s.to}:00`);
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(and(eq(appointment.doctorId, q.doctorId), eq(appointment.branchId, q.branchId), gte(appointment.startAt, start), lt(appointment.startAt, end), notInArray(appointment.status, ['APS-05', 'APS-06'])));
    if ((n?.n ?? 0) >= s.maxPatients) return `${OUTSIDE}: this sitting already has ${n!.n} of its ${s.maxPatients} patients.`;
  }
  return null;
}

export function appointmentRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Appointments of one day (server local date). */
  app.get<{ Querystring: { date?: string } }>('/api/appointments', { preHandler: requireAccess(SECTION.queue, 'view') }, async (req) => {
    const me = req.user!;
    const day = req.query.date ? new Date(`${req.query.date}T00:00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
    const next = new Date(day.getTime() + 24 * 3600_000);
    const rows = await ctx.db
      .select({ appointment, patientNo: patient.patientNo, patientName: patient.name, doctorName: appUser.displayName })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(appUser, eq(appUser.id, appointment.doctorId))
      .where(and(eq(appointment.branchId, me.branchId), gte(appointment.startAt, day), lt(appointment.startAt, next)))
      .orderBy(asc(appointment.startAt));
    return { appointments: rows };
  });

  /**
   * Upcoming appointments for the registration screen: today first, then the following dates,
   * for the next month; when that is more than 50, only the next week.
   */
  app.get('/api/appointments/upcoming', { preHandler: requireAccess(SECTION.queue, 'view') }, async (req) => {
    const me = req.user!;
    const day = new Date(new Date().setHours(0, 0, 0, 0));
    const list = (days: number) =>
      ctx.db
        .select({ appointment, patientNo: patient.patientNo, patientName: patient.name, doctorName: appUser.displayName })
        .from(appointment)
        .leftJoin(patient, eq(patient.id, appointment.patientId))
        .leftJoin(appUser, eq(appUser.id, appointment.doctorId))
        .where(and(eq(appointment.branchId, me.branchId), gte(appointment.startAt, day), lt(appointment.startAt, new Date(day.getTime() + days * 24 * 3600_000))))
        .orderBy(asc(appointment.startAt));
    let days = 30;
    let rows = await list(days);
    if (rows.length > 50) {
      days = 7;
      rows = await list(days);
    }
    return { days, appointments: rows };
  });

  app.post('/api/appointments', { preHandler: requireAccess(SECTION.queue, 'edit') }, async (req) => {
    const body = parse(AppointmentRequest, req.body);
    const me = req.user!;
    const doctorId = body.doctorId ?? (await soleDoctorId(ctx.db, me.branchId));
    // RUL-133: a booking outside the doctor's sitting, on a closed day or over their most patients asks once
    if (doctorId && !body.outside && (await ruleValues(ctx.db)).on('RUL-133', true)) {
      const why = await outsideSitting(ctx.db, { doctorId, branchId: me.branchId, startAt: new Date(body.startAt) });
      if (why) throw new HttpError(409, why);
    }
    const [a] = await ctx.db
      .insert(appointment)
      .values({
        organisationId: me.organisationId,
        branchId: me.branchId,
        patientId: body.patientId ?? null,
        name: body.name ?? null,
        mobile: body.mobile || null,
        doctorId,
        startAt: new Date(body.startAt),
        minutes: body.minutes,
        reason: body.reason ?? null,
        note: body.note ?? null,
        createdBy: me.id,
      })
      .returning();
    await logActivity(ctx.db, actorOf(req), { action: 'appointment.create', entity: 'appointment', entityId: a!.id, section: SECTION.queue, after: a });
    return { appointment: a };
  });

  app.post<{ Params: { id: string } }>('/api/appointments/:id/status', { preHandler: requireAccess(SECTION.queue, 'edit') }, async (req) => {
    const { status } = parse(AppointmentStatusRequest, req.body);
    if (!Object.values(APPOINTMENT_STATUS).includes(status as never)) throw new HttpError(400, 'Unknown appointment status');
    const [before] = await ctx.db.select().from(appointment).where(and(eq(appointment.id, req.params.id), eq(appointment.organisationId, req.user!.organisationId)));
    if (!before) throw new HttpError(404, 'Appointment not found');
    const [after] = await ctx.db.update(appointment).set({ status }).where(eq(appointment.id, before.id)).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'appointment.status', entity: 'appointment', entityId: before.id, section: SECTION.queue, before: { status: before.status }, after: { status } });
    return { appointment: after };
  });

  /** Patient has arrived: put them in today's queue. */
  app.post<{ Params: { id: string } }>('/api/appointments/:id/arrive', { preHandler: requireAccess(SECTION.queue, 'edit') }, async (req) => {
    const [a] = await ctx.db.select().from(appointment).where(and(eq(appointment.id, req.params.id), eq(appointment.organisationId, req.user!.organisationId)));
    if (!a) throw new HttpError(404, 'Appointment not found');
    if (!a.patientId) throw new HttpError(409, 'Register the patient first, then link them to this appointment');
    const v = await ctx.db.transaction((tx) => createVisit(tx, req, { patientId: a.patientId!, reason: a.reason, doctorId: a.doctorId, appointmentId: a.id }));
    return { visit: v };
  });

  app.post<{ Params: { id: string }; Body: { patientId?: string } }>('/api/appointments/:id/link', { preHandler: requireAccess(SECTION.queue, 'edit') }, async (req) => {
    const patientId = req.body?.patientId;
    if (!patientId) throw new HttpError(400, 'Pick a patient');
    const [p] = await ctx.db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, patientId), eq(patient.organisationId, req.user!.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    const [a] = await ctx.db
      .update(appointment)
      .set({ patientId })
      .where(and(eq(appointment.id, req.params.id), eq(appointment.organisationId, req.user!.organisationId)))
      .returning();
    if (!a) throw new HttpError(404, 'Appointment not found');
    await logActivity(ctx.db, actorOf(req), { action: 'appointment.link', entity: 'appointment', entityId: a.id, section: SECTION.queue, after: { patientId } });
    return { appointment: a };
  });
}
