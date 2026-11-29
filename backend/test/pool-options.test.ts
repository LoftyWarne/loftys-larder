import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { poolOptions, watchConnections } from '../src/db/index.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

describe('postgres pool options', () => {
  let testDb: TestDb | undefined;
  let pool: pg.Pool | undefined;
  const warn = vi.fn();

  beforeAll(async () => {
    // Only the container is used; these tests build their own pool.
    testDb = await startTestDb({ poolMax: 1, migrate: false });
    pool = new pg.Pool(poolOptions(testDb.container.getConnectionUri()));
    watchConnections(pool, { log: { warn } });
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    if (pool) {
      pool.on('error', () => undefined);
      await pool.end();
    }
    await stopTestDb(testDb);
  });

  it('logs only the request that queued when a burst hits a partly open pool', async () => {
    if (!pool) throw new Error('expected a pool');
    const partlyOpen = pool;
    // One idle connection, room for three more.
    await partlyOpen.query('select 1');
    expect(partlyOpen.totalCount).toBe(1);
    warn.mockClear();

    // Five checkouts in the same tick, as a tRPC batch makes them: the idle
    // connection and three new ones serve four, and the fifth waits.
    const held = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const client = await partlyOpen.connect();
        await new Promise((resolve) => setTimeout(resolve, 150));
        client.release();
      }),
    );
    expect(held).toHaveLength(5);

    const queued = warn.mock.calls.filter(
      (call) => call[1] === 'postgres checkout queued; pool was full',
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.[0]).toMatchObject({ timedOut: false });
  });

  it('fails a checkout that waits too long, rather than queueing it forever', async () => {
    if (!pool) throw new Error('expected a pool');
    const fullPool = pool;
    const held = await Promise.all(
      Array.from({ length: 4 }, () => fullPool.connect()),
    );
    try {
      expect(fullPool.totalCount).toBe(4);

      const started = Date.now();
      await expect(fullPool.connect()).rejects.toThrow(
        'timeout exceeded when trying to connect',
      );
      expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ timedOut: true }),
        'postgres checkout queued; pool was full',
      );
    } finally {
      for (const client of held) client.release();
    }

    const { rows } = await fullPool.query<{ ok: number }>('select 1 as ok');
    expect(rows).toEqual([{ ok: 1 }]);
  }, 15_000);
});
