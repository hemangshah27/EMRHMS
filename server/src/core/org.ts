import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../db/index.js';
import { organisation } from '../db/schema.js';

export async function orgCode(db: DbOrTx, organisationId: string): Promise<string> {
  const [o] = await db.select({ code: organisation.code }).from(organisation).where(eq(organisation.id, organisationId));
  if (!o) throw new Error('Organisation not found');
  return o.code;
}
