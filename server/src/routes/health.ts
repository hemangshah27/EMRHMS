import type { FastifyInstance } from 'fastify';
import { statfs } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { HealthReport } from '@avc/shared';
import type { AppContext } from '../app.js';
import { isSetupDone } from './setup.js';
import { mastersStatus } from './masters.js';
import { isOverdue, keyFilePath, lastSuccess } from '../backup/service.js';
import { readKeyFile } from '../backup/crypto.js';
import { requireLogin } from '../http.js';

export function healthRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Public and small: is the server up. */
  app.get('/api/health', async () => {
    let dbOk = true;
    try {
      await ctx.db.execute(sql`SELECT 1`);
    } catch {
      dbOk = false;
    }
    return { ok: dbOk, version: ctx.config.appVersion };
  });

  /** For signed-in staff: database size, masters, last backup, disk space. */
  app.get('/api/status', { preHandler: requireLogin }, async (): Promise<HealthReport> => {
    const [size] = (await ctx.db.execute(sql`SELECT pg_database_size(current_database())::bigint AS bytes`)) as unknown as { bytes: string }[];
    const m = await mastersStatus(ctx);
    const last = await lastSuccess(ctx.db);
    let freeBytes: number | null = null;
    try {
      const s = await statfs(ctx.config.dataDir);
      freeBytes = s.bavail * s.bsize;
    } catch {
      /* data folder not created yet */
    }
    const configured = Boolean(await readKeyFile(keyFilePath(ctx.config)));
    return {
      ok: true,
      version: ctx.config.appVersion,
      database: { ok: true, sizeBytes: size ? Number(size.bytes) : null },
      masters: {
        packVersion: m.pack?.version ?? null,
        loadedAt: m.pack?.loadedAt ?? null,
        gatePassed: m.gate?.passed ?? null,
        counts: (m.counts.database as Record<string, number> | null) ?? {},
      },
      backup: { configured, lastSuccessAt: last?.toISOString() ?? null, overdue: configured && isOverdue(last) },
      disk: { freeBytes },
      setupDone: await isSetupDone(ctx),
    };
  });
}
