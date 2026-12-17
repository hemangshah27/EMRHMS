import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ObservationValue, SECTION, VISIT_STATUS } from '@avc/shared';
import type { AppContext } from '../app.js';
import { appUser, caseTemplate, observation, patient, visit } from '../db/schema.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, can, parse, requireAny, requireLogin } from '../http.js';
import { findLayout } from './visits.js';
import { ruleValues } from './rules.js';

const CLINICAL = [SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests] as const;
const Entries = z.array(z.object({ values: z.array(ObservationValue).max(50) })).max(200);
const SaveTemplate = z.object({
  name: z.string().trim().min(2, 'Give the template a name').max(120),
  sections: z.record(z.string().max(20), Entries),
  /** true = for the whole clinic, false = only for me */
  shared: z.boolean().default(true),
});

/**
 * Section toolbar (Dec 2026): copy a section from a past visit or another patient, and case paper templates
 * (save the filled sections under a name, apply them to any patient). Switched in Settings > Rules RUL-014..017.
 */
export function templateRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Past visits of a patient that have this section filled, newest first, with the values. */
  app.get<{ Params: { id: string; key: string }; Querystring: { except?: string } }>(
    '/api/patients/:id/sections/:key/past',
    { preHandler: requireAny([...CLINICAL], 'view') },
    async (req) => {
      const me = req.user!;
      const layout = findLayout(req.params.key);
      if (!layout) throw new HttpError(404, 'Unknown section');
      const [p] = await ctx.db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, req.params.id), eq(patient.organisationId, me.organisationId)));
      if (!p) throw new HttpError(404, 'Patient not found');
      const rows = await ctx.db
        .select({ obs: observation, visitDate: visit.visitDate, by: appUser.displayName })
        .from(observation)
        .innerJoin(visit, eq(visit.id, observation.visitId))
        .leftJoin(appUser, eq(appUser.id, observation.performedBy))
        .where(
          and(
            eq(observation.patientId, p.id),
            eq(observation.section, layout.key),
            isNull(observation.cancelledAt),
            ne(visit.status, VISIT_STATUS.cancelled),
            req.query.except ? ne(visit.id, req.query.except) : undefined,
          ),
        )
        .orderBy(desc(visit.visitDate), asc(observation.position));
      const byVisit = new Map<string, { visitId: string; visitDate: string; by: string | null; observations: (typeof rows)[number]['obs'][] }>();
      for (const r of rows) {
        const v = byVisit.get(r.obs.visitId) ?? { visitId: r.obs.visitId, visitDate: r.visitDate, by: r.by, observations: [] };
        v.observations.push(r.obs);
        byVisit.set(r.obs.visitId, v);
      }
      if (req.query.except) {
        // copying from another patient is a look at their record: keep it in the access log
        const [cur] = await ctx.db.select({ patientId: visit.patientId }).from(visit).where(eq(visit.id, req.query.except));
        if (cur && cur.patientId !== p.id) await logActivity(ctx.db, actorOf(req), { action: 'section.copy-look', entity: 'patient', entityId: p.id, section: SECTION.examination, after: { key: layout.key, into: req.query.except } });
      }
      return { visits: [...byVisit.values()].slice(0, 10) };
    },
  );

  /** Templates I can use: the clinic's shared ones and my own. ?section= keeps those that fill that section. */
  app.get<{ Querystring: { section?: string } }>('/api/templates', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const rows = await ctx.db
      .select({ t: caseTemplate, by: appUser.displayName })
      .from(caseTemplate)
      .leftJoin(appUser, eq(appUser.id, caseTemplate.createdBy))
      .where(and(eq(caseTemplate.organisationId, me.organisationId), isNull(caseTemplate.retiredAt), or(isNull(caseTemplate.ownerId), eq(caseTemplate.ownerId, me.id))))
      .orderBy(desc(caseTemplate.useCount), asc(caseTemplate.name));
    const list = rows
      .map((r) => ({ id: r.t.id, name: r.t.name, sections: r.t.sections as Record<string, { values: unknown[] }[]>, shared: !r.t.ownerId, mine: r.t.createdBy === me.id, by: r.by, useCount: r.t.useCount }))
      .filter((t) => !req.query.section || t.sections[req.query.section]);
    return { templates: list };
  });

  app.post('/api/templates', { preHandler: requireAny([...CLINICAL], 'edit') }, async (req) => {
    const me = req.user!;
    const rules = await ruleValues(ctx.db);
    if (!rules.on('RUL-016', true)) throw new HttpError(403, 'Templates are switched off (Settings > Rules RUL-016)');
    const body = parse(SaveTemplate, req.body);
    const sections: Record<string, { values: unknown[] }[]> = {};
    for (const [key, entries] of Object.entries(body.sections)) {
      const layout = findLayout(key);
      if (!layout) throw new HttpError(400, `Unknown section ${key}`);
      if (!can(me, layout.access, 'view')) throw new HttpError(403, `No access to ${layout.title}`);
      for (const e of entries) for (const v of e.values) if (!layout.fields.has(v.field)) throw new HttpError(400, `${v.field} does not belong to ${layout.title}`);
      const kept = entries.filter((e) => e.values.length);
      if (kept.length) sections[key] = kept;
    }
    if (!Object.keys(sections).length) throw new HttpError(400, 'Nothing filled to save as a template');
    const shared = body.shared && rules.on('RUL-017', true);
    const [row] = await ctx.db
      .insert(caseTemplate)
      .values({ organisationId: me.organisationId, name: body.name, sections, ownerId: shared ? null : me.id, createdBy: me.id })
      .returning();
    await logActivity(ctx.db, actorOf(req), { action: 'template.create', entity: 'case_template', entityId: row!.id, section: SECTION.examination, after: { name: row!.name, sections: Object.keys(sections) } });
    return { template: row };
  });

  /** A template was applied: count it, so the most used come first. */
  app.post<{ Params: { id: string } }>('/api/templates/:id/used', { preHandler: requireLogin }, async (req) => {
    await ctx.db
      .update(caseTemplate)
      .set({ useCount: sql`${caseTemplate.useCount} + 1` })
      .where(and(eq(caseTemplate.id, req.params.id), eq(caseTemplate.organisationId, req.user!.organisationId)));
    return { ok: true };
  });

  /** Retire a template (its maker, or anyone with settings access). Never deleted. */
  app.delete<{ Params: { id: string } }>('/api/templates/:id', { preHandler: requireLogin }, async (req) => {
    const me = req.user!;
    const [t] = await ctx.db.select().from(caseTemplate).where(and(eq(caseTemplate.id, req.params.id), eq(caseTemplate.organisationId, me.organisationId)));
    if (!t) throw new HttpError(404, 'Template not found');
    if (t.createdBy !== me.id && !can(me, SECTION.settings, 'edit')) throw new HttpError(403, 'Only its maker or an administrator can remove this template');
    await ctx.db.update(caseTemplate).set({ retiredAt: new Date() }).where(eq(caseTemplate.id, t.id));
    await logActivity(ctx.db, actorOf(req), { action: 'template.retire', entity: 'case_template', entityId: t.id, section: SECTION.examination, before: { name: t.name } });
    return { ok: true };
  });
}
