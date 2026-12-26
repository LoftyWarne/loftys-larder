import { parseArgs } from 'node:util';

import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { pino } from 'pino';

import { databaseUrlSchema } from '../src/config.ts';
import * as schema from '../src/db/schema/index.ts';
import { runDevSeeds, type DevSeedResult } from '../src/db/seeds/dev.ts';
import { runSeeds } from '../src/db/seeds/index.ts';
import { assertLocalDatabase } from '../src/db/seeds/local-database.ts';
import { SAMPLE_SIZES } from '../src/db/seeds/sample/index.ts';
import { makeWithTransaction } from '../src/db/withTransaction.ts';

// CLI entry. Domain code uses Fastify's request logger; this script lives
// outside that lifecycle, so a small standalone Pino instance is fine
// (AGENTS.md "Pino only; no `console.log`").
const log = pino({ level: process.env.LOG_LEVEL ?? 'info' });

const { values } = parseArgs({
  options: {
    reset: { type: 'boolean', default: false },
    size: { type: 'string', default: 'normal' },
  },
});
const size = SAMPLE_SIZES.find((option) => option === values.size);
if (!size) throw new Error(`--size must be ${SAMPLE_SIZES.join(' or ')}`);

// Only DATABASE_URL, so the e2e workspace can run this without the backend's
// other settings.
const databaseUrl = databaseUrlSchema.parse(process.env.DATABASE_URL);
assertLocalDatabase(databaseUrl);
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
const withTransaction = makeWithTransaction(
  drizzle(pool, { schema, casing: 'snake_case' }),
);

// A running server can be saving a health score as the reset empties the
// tables. Postgres ends the deadlock by cancelling one side; if that's this
// one, nothing was written, so try again.
async function seedHousehold(): Promise<DevSeedResult | null> {
  const attempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      return await runDevSeeds(withTransaction, { reset: values.reset, size });
    } catch (err) {
      if (!isDeadlock(err) || attempt >= attempts) throw err;
    }
  }
}

function isDeadlock(err: unknown): boolean {
  // Drizzle wraps the driver's error.
  const cause = err instanceof Error && err.cause ? err.cause : err;
  return cause instanceof pg.DatabaseError && cause.code === '40P01';
}

try {
  log.info('seed: starting');
  await runSeeds(withTransaction);
  const result = await seedHousehold();
  if (result === null) {
    log.info(
      'seed: complete. The household already has data, so it was left alone',
    );
  } else {
    log.info('seed: complete, with the sample household');
    if (result.cooks === 0) {
      log.warn(
        'seed: no accounts yet, so nobody is eating or cooking and there are no ratings or comments. Sign in, then run `pnpm --filter backend seed:reset`',
      );
    }
  }
} catch (err) {
  log.error({ err }, 'seed: failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
