import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { SessionUser, Language } from '@avc/shared';
import type { DbOrTx } from '../db/index.js';
import { appUser, session, userGrant } from '../db/schema.js';

export const COOKIE = 'avc_sid';

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createSession(
  db: DbOrTx,
  userId: string,
  hours: number,
  meta: { workstation: string | null; ip: string | null },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + hours * 3600_000);
  await db.insert(session).values({ tokenHash: tokenHash(token), userId, expiresAt, ...meta });
  return { token, expiresAt };
}

export async function deleteSession(db: DbOrTx, token: string): Promise<void> {
  await db.delete(session).where(eq(session.tokenHash, tokenHash(token)));
}

export async function deleteUserSessions(db: DbOrTx, userId: string): Promise<void> {
  await db.delete(session).where(eq(session.userId, userId));
}

export async function purgeExpiredSessions(db: DbOrTx): Promise<void> {
  await db.delete(session).where(lt(session.expiresAt, new Date()));
}

export async function loadGrants(db: DbOrTx, userId: string) {
  const rows = await db.select().from(userGrant).where(eq(userGrant.userId, userId));
  return rows.map((g) => ({ section: g.section, view: g.canView || g.canEdit, edit: g.canEdit }));
}

/** Resolve a cookie token to an active user; slides the expiry forward. */
export async function resolveSession(db: DbOrTx, token: string, hours: number): Promise<SessionUser | null> {
  const th = tokenHash(token);
  const now = new Date();
  const [row] = await db
    .select({ s: session, u: appUser })
    .from(session)
    .innerJoin(appUser, eq(appUser.id, session.userId))
    .where(and(eq(session.tokenHash, th), gt(session.expiresAt, now)))
    .limit(1);
  if (!row || !row.u.active || !row.u.loginEnabled) return null;
  // Slide the expiry at most once a minute to keep writes low.
  if (now.getTime() - row.s.lastSeenAt.getTime() > 60_000) {
    await db
      .update(session)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + hours * 3600_000) })
      .where(eq(session.tokenHash, th));
  }
  return {
    id: row.u.id,
    username: row.u.username,
    displayName: row.u.displayName,
    language: row.u.language as Language,
    organisationId: row.u.organisationId,
    // an all-branches user (the owner) works in the branch picked for this session (RUL-131)
    branchId: (row.u.allBranches && row.s.branchId) || row.u.branchId,
    homeBranchId: row.u.branchId,
    allBranches: row.u.allBranches,
    grants: await loadGrants(db, row.u.id),
  };
}
