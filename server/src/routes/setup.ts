import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { ACCESS_SECTIONS, FirstRunSetupRequest } from '@avc/shared';
import type { AppContext } from '../app.js';
import { appUser, branch, organisation, userGrant } from '../db/schema.js';
import { hashPassword } from '../auth/password.js';
import { logActivity } from '../audit/log.js';
import { HttpError, parse, workstationOf } from '../http.js';
import { createKeys, readKeyFile, writeKeyFile } from '../backup/crypto.js';
import { keyFilePath } from '../backup/service.js';

export async function isSetupDone(ctx: AppContext): Promise<boolean> {
  const [r] = (await ctx.db.execute(sql`SELECT EXISTS (SELECT 1 FROM app_user) AS done`)) as unknown as { done: boolean }[];
  return Boolean(r?.done);
}

/**
 * First run: create the organisation, the first branch, the admin user (all tick boxes),
 * and the backup key. The recovery key is returned once, to be printed and kept safe.
 */
export function setupRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/setup/status', async () => ({ setupDone: await isSetupDone(ctx) }));

  app.post('/api/setup', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(FirstRunSetupRequest, req.body);
    const passwordHash = await hashPassword(body.admin.password);
    const keyPath = keyFilePath(ctx.config);
    const existingKey = await readKeyFile(keyPath);
    const keys = existingKey ? null : createKeys();

    const result = await ctx.db.transaction(async (tx) => {
      // Only one setup, even if two browsers submit at once.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('first_run_setup'))`);
      const [exists] = (await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM app_user) AS done`)) as unknown as { done: boolean }[];
      if (exists?.done) throw new HttpError(409, 'Setup is already done');

      const [org] = await tx.insert(organisation).values({ code: body.organisationCode, name: body.organisationName }).returning();
      const [br] = await tx.insert(branch).values({ organisationId: org!.id, name: body.branchName, code: 'MAIN' }).returning();
      const [admin] = await tx
        .insert(appUser)
        .values({
          organisationId: org!.id,
          branchId: br!.id,
          username: body.admin.username,
          displayName: body.admin.displayName,
          passwordHash,
          allBranches: true,
        })
        .returning();
      await tx.insert(userGrant).values(ACCESS_SECTIONS.map((s) => ({ userId: admin!.id, section: s.code, canView: true, canEdit: true })));

      const actor = {
        userId: admin!.id,
        username: admin!.username,
        organisationId: org!.id,
        branchId: br!.id,
        workstation: workstationOf(req),
        ip: req.ip,
      };
      await logActivity(tx, actor, {
        action: 'setup.first_run',
        entity: 'organisation',
        entityId: org!.id,
        after: { organisation: body.organisationName, code: body.organisationCode, branch: body.branchName, admin: body.admin.username, backupKeyCreated: Boolean(keys) },
      });
      return { organisationId: org!.id, adminId: admin!.id };
    });

    // Write the key only after the database work succeeded.
    if (keys) await writeKeyFile(keyPath, keys.keyFile);
    return {
      ...result,
      recoveryKey: keys?.recoveryKeyText ?? null,
      recoveryKeyNote: keys
        ? 'Print this recovery key and keep it somewhere safe, away from the server PC. Without it a backup cannot be opened on another PC. It is shown only once.'
        : 'A backup key already existed on this server and was kept.',
    };
  });
}
