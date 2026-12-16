import type { FastifyInstance } from 'fastify';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import { listActivity, verifyChain } from '../audit/log.js';
import { requireAccess } from '../http.js';

export function activityRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { limit?: string; before?: string } }>('/api/activity', { preHandler: requireAccess(SECTION.activityLog, 'view') }, async (req) => ({
    entries: await listActivity(ctx.db, { limit: Number(req.query.limit ?? 100), beforeSeq: req.query.before ? Number(req.query.before) : undefined }),
  }));

  app.get('/api/activity/verify', { preHandler: requireAccess(SECTION.activityLog, 'view') }, async () => verifyChain(ctx.db));
}
