import type { FastifyInstance } from 'fastify';
import { desc } from 'drizzle-orm';
import { SECTION } from '@avc/shared';
import type { AppContext } from '../app.js';
import { backupRun } from '../db/schema.js';
import { isOverdue, keyFilePath, lastSuccess, runBackup, verifyBackup } from '../backup/service.js';
import { readKeyFile, recoveryKeyMatches } from '../backup/crypto.js';
import { actorOf, HttpError, requireAccess } from '../http.js';
import { logActivity } from '../audit/log.js';
import { listBackupFiles, resolveBackupPath, restoreCheck, restoreLive } from '../backup/restore.js';

export function backupRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/backups', { preHandler: requireAccess(SECTION.backups, 'view') }, async () => {
    const runs = await ctx.db.select().from(backupRun).orderBy(desc(backupRun.startedAt)).limit(100);
    const last = await lastSuccess(ctx.db);
    const key = await readKeyFile(keyFilePath(ctx.config));
    return {
      configured: Boolean(key),
      keyId: key?.keyId ?? null,
      backupDir: ctx.config.backupDir,
      copyDirs: ctx.config.backupCopyDirs,
      schedule: { hour: ctx.config.backupHour, keepDaily: ctx.config.backupKeepDaily, keepMonthly: ctx.config.backupKeepMonthly },
      lastSuccessAt: last?.toISOString() ?? null,
      overdue: isOverdue(last),
      runs,
    };
  });

  app.post('/api/backups/run', { preHandler: requireAccess(SECTION.backups, 'edit') }, async (req) => {
    try {
      return { run: await runBackup(ctx.db, ctx.config, 'manual', actorOf(req)) };
    } catch (e) {
      throw new HttpError(500, e instanceof Error ? e.message : 'Backup failed');
    }
  });

  app.post<{ Params: { id: string } }>('/api/backups/:id/verify', { preHandler: requireAccess(SECTION.backups, 'edit') }, async (req) => ({
    run: await verifyBackup(ctx.db, ctx.config, req.params.id, actorOf(req)),
  }));

  /** Lets the owner confirm the printed recovery key is the right one, without revealing it. */
  app.post<{ Body: { recoveryKey?: string } }>(
    '/api/backups/check-recovery-key',
    { preHandler: requireAccess(SECTION.backups, 'edit'), config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req) => {
      const key = await readKeyFile(keyFilePath(ctx.config));
      if (!key) throw new HttpError(409, 'Backups are not set up');
      const ok = recoveryKeyMatches(key, String(req.body?.recoveryKey ?? ''));
      await logActivity(ctx.db, actorOf(req), { action: 'backup.recovery_key_check', entity: 'backup_key', entityId: key.keyId, section: SECTION.backups, after: { ok } });
      return { ok };
    },
  );

  /** Restore wizard: backup files found in the backup folder and on the USB drive. */
  app.get('/api/backups/files', { preHandler: requireAccess(SECTION.backups, 'view') }, async () => ({ files: await listBackupFiles(ctx.config) }));

  app.post<{ Body: { dir?: string; fileName?: string; recoveryKey?: string } }>(
    '/api/backups/restore-check',
    { preHandler: requireAccess(SECTION.backups, 'edit') },
    async (req) => {
      try {
        const path = resolveBackupPath(ctx.config, String(req.body?.dir ?? ''), String(req.body?.fileName ?? ''));
        return await restoreCheck(ctx.db, ctx.config, path, actorOf(req), req.body?.recoveryKey || undefined);
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : 'Restore check failed');
      }
    },
  );

  app.post<{ Body: { dir?: string; fileName?: string; recoveryKey?: string; confirm?: string } }>(
    '/api/backups/restore',
    { preHandler: requireAccess(SECTION.backups, 'edit'), config: { rateLimit: { max: 3, timeWindow: '1 minute' } } },
    async (req) => {
      if (req.body?.confirm !== 'RESTORE') throw new HttpError(400, 'Type RESTORE to confirm');
      if (!req.body?.recoveryKey) throw new HttpError(400, 'The printed recovery key is needed to restore');
      try {
        const path = resolveBackupPath(ctx.config, String(req.body.dir ?? ''), String(req.body.fileName ?? ''));
        return await restoreLive(ctx.db, ctx.config, path, req.body.recoveryKey, actorOf(req));
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : 'Restore failed');
      }
    },
  );
}
