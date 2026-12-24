import { asc, sql } from 'drizzle-orm';

import type { Db } from '../../src/db/index.ts';
import { modelUsage } from '../../src/db/schema/model-usage.ts';

export async function usageRows(db: Db) {
  return db.select().from(modelUsage).orderBy(asc(modelUsage.id));
}

// Runs `action` while no usage row can be saved, because the table really
// isn't there.
export async function withoutUsageTable<T>(
  db: Db,
  action: () => Promise<T>,
): Promise<T> {
  await db.execute(sql`alter table model_usage rename to model_usage_away`);
  try {
    return await action();
  } finally {
    await db.execute(sql`alter table model_usage_away rename to model_usage`);
  }
}
