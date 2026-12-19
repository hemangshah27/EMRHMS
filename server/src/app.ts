import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import { COOKIE, resolveSession } from './auth/session.js';
import { HttpError } from './http.js';
import { setupRoutes } from './routes/setup.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { masterRoutes } from './routes/masters.js';
import { activityRoutes } from './routes/activity.js';
import { backupRoutes } from './routes/backups.js';
import { healthRoutes } from './routes/health.js';
import { patientRoutes } from './routes/patients.js';
import { visitRoutes } from './routes/visits.js';
import { listRoutes } from './routes/lists.js';
import { appointmentRoutes } from './routes/appointments.js';
import { billingRoutes } from './routes/billing.js';
import { settingsRoutes } from './routes/settings.js';
import { clinicalRoutes } from './routes/clinical.js';
import { registryRoutes } from './routes/registry.js';
import { followUpRoutes } from './routes/followup.js';
import { flagRoutes } from './routes/flags.js';
import { printRoutes } from './routes/prints.js';
import { vitalsRoutes } from './routes/vitals.js';
import { frontDeskRoutes } from './routes/frontdesk.js';
import { moneyRoutes } from './routes/money.js';
import { medicineRoutes } from './routes/medicines.js';
import { dispenseRoutes } from './routes/dispense.js';
import { orgSetupRoutes } from './routes/orgsetup.js';
import { printTrailRoutes } from './routes/printtrail.js';
import { keyRoutes } from './routes/keys.js';
import { ruleRoutes } from './routes/rules.js';
import { timelineRoutes } from './routes/timeline.js';
import { templateRoutes } from './routes/templates.js';

export interface AppContext {
  db: Db;
  config: Config;
}

export async function buildApp(ctx: AppContext, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: false,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[COOKIE];
    req.user = token ? await resolveSession(ctx.db, token, ctx.config.sessionHours) : null;
  });

  // Basic hardening headers; the app is served on the clinic LAN only.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'SAMEORIGIN'); // same-origin frames: side-by-side case papers
    reply.header('Referrer-Policy', 'no-referrer');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.message, details: err.details });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.status(429).send({ error: 'Too many tries. Please wait a minute and try again.' });
    if (status && status < 500) return reply.status(status).send({ error: err instanceof Error ? err.message : 'Request refused' });
    req.log.error({ err }, 'request failed');
    return reply.status(500).send({ error: 'Something went wrong on the server' });
  });

  setupRoutes(app, ctx);
  authRoutes(app, ctx);
  userRoutes(app, ctx);
  masterRoutes(app, ctx);
  activityRoutes(app, ctx);
  backupRoutes(app, ctx);
  healthRoutes(app, ctx);
  patientRoutes(app, ctx);
  visitRoutes(app, ctx);
  listRoutes(app, ctx);
  appointmentRoutes(app, ctx);
  billingRoutes(app, ctx);
  settingsRoutes(app, ctx);
  keyRoutes(app, ctx);
  ruleRoutes(app, ctx);
  timelineRoutes(app, ctx);
  templateRoutes(app, ctx);
  clinicalRoutes(app, ctx);
  registryRoutes(app, ctx);
  flagRoutes(app, ctx);
  printRoutes(app, ctx);
  vitalsRoutes(app, ctx);
  frontDeskRoutes(app, ctx);
  moneyRoutes(app, ctx);
  medicineRoutes(app, ctx);
  dispenseRoutes(app, ctx);
  followUpRoutes(app, ctx);
  orgSetupRoutes(app, ctx);
  printTrailRoutes(app, ctx);

  // In production the server also serves the built browser app.
  if (existsSync(ctx.config.clientDistDir)) {
    await app.register(fastifyStatic, { root: ctx.config.clientDistDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/')) return reply.sendFile('index.html');
      return reply.status(404).send({ error: 'Not found' });
    });
  }

  return app;
}
