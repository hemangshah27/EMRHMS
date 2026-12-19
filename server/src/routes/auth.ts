import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { LoginRequest } from '@avc/shared';
import type { AppContext } from '../app.js';
import { appUser } from '../db/schema.js';
import { dummyHash, verifyPassword } from '../auth/password.js';
import { COOKIE, createSession, deleteSession, resolveSession } from '../auth/session.js';
import { logActivity } from '../audit/log.js';
import { HttpError, actorOf, parse, workstationOf } from '../http.js';

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(LoginRequest, req.body);
    const [u] = await ctx.db.select().from(appUser).where(eq(appUser.username, body.username)).limit(1);
    const ok = u ? await verifyPassword(u.passwordHash, body.password) : (await verifyPassword(await dummyHash(), body.password), false);
    const base = { workstation: workstationOf(req), ip: req.ip };
    if (!u || !ok || !u.active || !u.loginEnabled) {
      await logActivity(ctx.db, { userId: u?.id ?? null, username: body.username, organisationId: u?.organisationId ?? null, branchId: u?.branchId ?? null, ...base }, {
        action: 'login.failed',
        entity: 'user',
        entityId: u?.id ?? null,
        after: { reason: !u ? 'unknown user' : !u.active ? 'user inactive' : !u.loginEnabled ? 'no login (listed only)' : 'wrong password' },
      });
      throw new HttpError(401, 'Wrong username or password');
    }
    const s = await createSession(ctx.db, u.id, ctx.config.sessionHours, base);
    await ctx.db.update(appUser).set({ lastLoginAt: new Date() }).where(eq(appUser.id, u.id));
    await logActivity(ctx.db, { userId: u.id, username: u.username, organisationId: u.organisationId, branchId: u.branchId, ...base }, { action: 'login', entity: 'user', entityId: u.id });
    reply.setCookie(COOKIE, s.token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: ctx.config.secureCookies,
      expires: s.expiresAt,
    });
    return { user: await resolveSession(ctx.db, s.token, ctx.config.sessionHours) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) {
      if (req.user) await logActivity(ctx.db, actorOf(req), { action: 'logout', entity: 'user', entityId: req.user.id });
      await deleteSession(ctx.db, token);
    }
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => ({ user: req.user }));
}
