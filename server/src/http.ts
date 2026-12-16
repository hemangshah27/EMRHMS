import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AccessAction, AccessSectionCode, SessionUser } from '@avc/shared';
import type { ZodType } from 'zod';
import type { Actor } from './audit/log.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function parse<T>(schema: ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new HttpError(400, 'Please check the form', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export function workstationOf(req: FastifyRequest): string | null {
  const w = req.headers['x-workstation'];
  const v = Array.isArray(w) ? w[0] : w;
  return v ? v.slice(0, 64) : null;
}

export function actorOf(req: FastifyRequest): Actor {
  return {
    userId: req.user?.id ?? null,
    username: req.user?.username ?? null,
    organisationId: req.user?.organisationId ?? null,
    branchId: req.user?.branchId ?? null,
    workstation: workstationOf(req),
    ip: req.ip ?? null,
  };
}

export function can(user: SessionUser | null, section: AccessSectionCode, action: AccessAction): boolean {
  const g = user?.grants.find((x) => x.section === section);
  if (!g) return false;
  return action === 'edit' ? g.edit : g.view || g.edit;
}

/** Route guard: must be signed in, and must have the tick box for this section. */
export function requireAccess(section: AccessSectionCode, action: AccessAction) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.user) throw new HttpError(401, 'Please sign in');
    if (!can(req.user, section, action)) throw new HttpError(403, `You do not have ${action} access to this section`);
  };
}

export async function requireLogin(req: FastifyRequest) {
  if (!req.user) throw new HttpError(401, 'Please sign in');
}

/** Route guard: signed in and has the action on at least one of the sections. */
export function requireAny(sections: AccessSectionCode[], action: AccessAction) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.user) throw new HttpError(401, 'Please sign in');
    if (!sections.some((s) => can(req.user, s, action))) throw new HttpError(403, `You do not have ${action} access to this section`);
  };
}
