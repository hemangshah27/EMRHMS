/**
 * M3 eye clinical assist: suggestions and checks for a visit, the doctor's answers, workups and
 * grading scales, the ICD-10 list, and the patient header and history.
 */
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import { assistDecision, headerNote, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, can, parse, requireAny, requireLogin } from '../http.js';
import { todayLocal } from '../core/numbering.js';
import { assistForVisit } from '../clinical/assist.js';
import { patientHistory } from '../clinical/history.js';
import { icd10, scaleDefs, workupDefs } from '../clinical/masters.js';

const CLINICAL = [SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests] as const;

const DecideRequest = z.object({
  key: z.string().min(2).max(120),
  decision: z.enum(['confirmed', 'dismissed']),
  note: z.string().trim().max(500).optional().nullable(),
});

const HeaderNoteRequest = z.object({
  key: z.string().min(3).max(200),
  note: z.string().trim().min(2).max(500),
});

export function clinicalRoutes(app: FastifyInstance, ctx: AppContext) {
  /** The ICD-10 eye list and its suggestion rules, from the OPH masters. */
  app.get('/api/lists/icd10', { preHandler: requireLogin }, async () => (await icd10(ctx.db)).data);

  /** Diagnosis workups with their items (values with unit and usual range) and the grading scales with criteria. */
  app.get('/api/lists/workups', { preHandler: requireLogin }, async () => ({ workups: await workupDefs(ctx.db), scales: await scaleDefs(ctx.db) }));

  /** Smart assist, forced checks and red flags for a visit, with the doctor's answers. */
  app.get<{ Params: { id: string } }>('/api/visits/:id/assist', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    const a = await assistForVisit(ctx.db, req.params.id, req.user!.organisationId);
    return { suggestions: a.suggestions, workups: a.workups, blockers: a.blockers };
  });

  /**
   * The doctor confirms or dismisses one suggestion. Needs edit access to "Diagnosis,
   * prescription and advice": the doctor always decides.
   */
  app.post<{ Params: { id: string } }>('/api/visits/:id/assist/decide', async (req) => {
    if (!req.user) throw new HttpError(401, 'Please sign in');
    if (!can(req.user, SECTION.diagnosisRx, 'edit')) throw new HttpError(403, 'Only a user who may edit diagnosis and prescription can confirm or dismiss');
    const body = parse(DecideRequest, req.body);
    const a = await assistForVisit(ctx.db, req.params.id, req.user.organisationId);
    const s = a.suggestions.find((x) => x.key === body.key);
    if (!s) throw new HttpError(404, 'This suggestion no longer applies; the screen will refresh');
    const [v] = await ctx.db.select({ patientId: visit.patientId }).from(visit).where(eq(visit.id, req.params.id));
    const [row] = await ctx.db
      .insert(assistDecision)
      .values({ visitId: req.params.id, patientId: v!.patientId, ruleKey: s.key, ruleCode: s.code, decision: body.decision, note: body.note ?? null, decidedBy: req.user.id, decidedByName: req.user.displayName })
      .returning();
    await logActivity(ctx.db, actorOf(req), {
      action: `assist.${body.decision}`,
      entity: 'visit',
      entityId: req.params.id,
      section: SECTION.diagnosisRx,
      after: { key: s.key, clue: s.clue, detail: s.detail, note: body.note ?? null },
    });
    return { decision: row };
  });

  /** Header strip and visit history of a patient; ?visit= shows them as at that visit. */
  app.get<{ Params: { id: string }; Querystring: { visit?: string } }>('/api/patients/:id/history', { preHandler: requireAny([...CLINICAL], 'view') }, async (req) => {
    return patientHistory(ctx.db, req.params.id, req.user!.organisationId, {
      asOfVisit: req.query.visit ?? null,
      showSero: can(req.user, SECTION.diagnosisRx, 'view'),
      today: todayLocal(),
    });
  });

  /** Clear a header flag or diagnosis with a note (HDR-04). It shows again when a newer value comes. */
  app.post<{ Params: { id: string } }>('/api/patients/:id/header-note', async (req) => {
    if (!req.user) throw new HttpError(401, 'Please sign in');
    if (!can(req.user, SECTION.diagnosisRx, 'edit')) throw new HttpError(403, 'Only a user who may edit diagnosis and prescription can clear a header item');
    const body = parse(HeaderNoteRequest, req.body);
    const [p] = await ctx.db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, req.user.organisationId)));
    if (!p) throw new HttpError(404, 'Patient not found');
    const [row] = await ctx.db.insert(headerNote).values({ patientId: p.id, itemKey: body.key, note: body.note, clearedBy: req.user.id, clearedByName: req.user.displayName }).returning();
    await logActivity(ctx.db, actorOf(req), { action: 'header.clear', entity: 'patient', entityId: p.id, section: SECTION.diagnosisRx, after: body });
    return { note: row };
  });
}
