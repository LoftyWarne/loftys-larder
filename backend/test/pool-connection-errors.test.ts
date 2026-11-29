import { AsyncLocalStorage } from 'node:async_hooks';

import { sql } from 'drizzle-orm';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { watchConnections } from '../src/db/index.ts';
import { makeWithTransaction } from '../src/db/withTransaction.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

describe('postgres connection errors', () => {
  let testDb: TestDb | undefined;
  const warn = vi.fn();
  const DROPPED = 'postgres connection errored; pool discarded it';
  const QUEUED = 'postgres checkout queued; pool was full';
  const warnings = (message: string): unknown[][] =>
    warn.mock.calls.filter((call) => call[1] === message);
  const report = vi.fn();
  const requests = new AsyncLocalStorage<string>();
  // pg emits a dropped client's last 'error' just before 'end', so awaiting
  // 'end' means every error event for that client has already fired.
  let newestClientEnded: Promise<void> = Promise.resolve();

  beforeAll(async () => {
    // One connection, so a query after a termination can only succeed if the
    // pool threw the dead connection away and opened a new one.
    testDb = await startTestDb({ poolMax: 1, migrate: false });
    testDb.pool.on('connect', (client) => {
      newestClientEnded = new Promise((resolve) => {
        client.once('end', () => {
          resolve();
        });
      });
    });
    watchConnections(testDb.pool, {
      log: { warn },
      report,
      currentReqId: () => requests.getStore(),
    });
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    await stopTestDb(testDb);
  });

  beforeEach(() => {
    warn.mockClear();
    report.mockClear();
  });

  function requireTestDb(): TestDb {
    if (!testDb) throw new Error('expected a test database');
    return testDb;
  }

  async function terminateBackend(pid: number): Promise<void> {
    const admin = new pg.Client({
      connectionString: requireTestDb().container.getConnectionUri(),
    });
    await admin.connect();
    try {
      await admin.query('select pg_terminate_backend($1)', [pid]);
    } finally {
      await admin.end();
    }
  }

  async function backendPid(
    run: (query: string) => Promise<{ rows: { pid: number }[] }>,
  ): Promise<number> {
    const { rows } = await run('select pg_backend_pid() as pid');
    const pid = rows[0]?.pid;
    if (pid === undefined) throw new Error('expected a backend pid');
    return pid;
  }

  async function expectPoolRecovered(): Promise<void> {
    const after = await requireTestDb().pool.query<{ ok: number }>(
      'select 1 as ok',
    );
    expect(after.rows).toEqual([{ ok: 1 }]);
  }

  it('logs and recovers when Postgres terminates an idle pooled connection', async () => {
    const { pool } = requireTestDb();
    const pid = await backendPid((q) => pool.query(q));

    await terminateBackend(pid);
    await newestClientEnded;

    expect(warnings(DROPPED)).toHaveLength(1);
    expect(warnings(DROPPED)[0]).toMatchObject([
      { err: { code: '57P01' }, state: 'idle', reqId: undefined },
      DROPPED,
    ]);
    expect(report).toHaveBeenCalledOnce();
    expect(report.mock.calls[0]).toMatchObject([
      { code: '57P01' },
      { state: 'idle', reqId: undefined },
    ]);
    await expectPoolRecovered();
  });

  it('fails only the transaction when Postgres terminates a checked-out connection', async () => {
    const withTransaction = makeWithTransaction(requireTestDb().db);

    const transaction = requests.run('req-checked-out', () =>
      withTransaction(async (tx) => {
        const pid = await backendPid((q) => tx.execute(sql.raw(q)));
        await terminateBackend(pid);
        await newestClientEnded;
        await tx.execute(sql`select 1`);
      }),
    );

    // Drizzle's rollback on the dead connection throws, masking the drop.
    await expect(transaction).rejects.toThrow('Failed query: rollback');
    expect(warnings(DROPPED)).toHaveLength(1);
    expect(warnings(DROPPED)[0]).toMatchObject([
      { state: 'checkedOut', reqId: 'req-checked-out' },
      DROPPED,
    ]);
    expect(report).toHaveBeenCalledOnce();
    expect(report.mock.calls[0]?.[1]).toMatchObject({
      state: 'checkedOut',
      reqId: 'req-checked-out',
    });
    await expectPoolRecovered();
  });

  it('fails only the transaction when Postgres terminates a connection mid-query', async () => {
    const withTransaction = makeWithTransaction(requireTestDb().db);

    const transaction = requests.run('req-mid-query', () =>
      withTransaction(async (tx) => {
        const pid = await backendPid((q) => tx.execute(sql.raw(q)));
        const sleeping = tx.execute(sql`select pg_sleep(10)`);
        // Handled before the termination, which can reject it straight away.
        sleeping.catch(() => undefined);
        await terminateBackend(pid);
        await sleeping;
      }),
    );

    await expect(transaction).rejects.toThrow('Failed query: rollback');
    await newestClientEnded;
    expect(warnings(DROPPED)).toHaveLength(1);
    expect(warnings(DROPPED)[0]?.[0]).toMatchObject({
      state: 'checkedOut',
      reqId: 'req-mid-query',
    });
    await expectPoolRecovered();
  });

  it('fails only the query when Postgres terminates a plain pool query mid-flight', async () => {
    const { pool } = requireTestDb();
    const pid = await backendPid((q) => pool.query(q));

    // Handled before the termination, which can reject it straight away.
    const failure = requests
      .run('req-plain-query', () => pool.query('select pg_sleep(10)'))
      .then(
        () => new Error('expected the query to fail'),
        (err: unknown) => err,
      );
    await terminateBackend(pid);

    expect(await failure).toMatchObject({ code: '57P01' });
    await newestClientEnded;
    // pool.query releases the client with the query's error and ends it
    // itself, so pg never emits 'error': the failed query is the only signal.
    expect(warnings(DROPPED)).toHaveLength(0);
    await expectPoolRecovered();
  });

  it('tags the request that borrowed the connection, not the one that released it', async () => {
    const { pool, db } = requireTestDb();
    const withTransaction = makeWithTransaction(db);

    let markHolding = (): void => undefined;
    const holding = new Promise<void>((resolve) => {
      markHolding = resolve;
    });
    let letGo = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      letGo = resolve;
    });

    const first = requests.run('req-releasing', () =>
      withTransaction(async (tx) => {
        await tx.execute(sql`select 1`);
        markHolding();
        await released;
      }),
    );
    await holding;

    // Queues behind the first transaction for the pool's only connection.
    const second = requests.run('req-borrowing', () =>
      withTransaction(async (tx) => {
        const pid = await backendPid((q) => tx.execute(sql.raw(q)));
        await terminateBackend(pid);
        await newestClientEnded;
        await tx.execute(sql`select 1`);
      }),
    );
    await vi.waitFor(() => {
      expect(pool.waitingCount).toBe(1);
    });
    letGo();

    await first;
    await expect(second).rejects.toThrow('Failed query: rollback');
    expect(warnings(DROPPED)).toHaveLength(1);
    expect(warnings(DROPPED)[0]?.[0]).toMatchObject({
      state: 'checkedOut',
      reqId: 'req-borrowing',
    });
    await expectPoolRecovered();
  });

  it('logs a checkout that queued behind a busy connection, with the waiting request', async () => {
    const { db } = requireTestDb();
    const withTransaction = makeWithTransaction(db);

    let markHolding = (): void => undefined;
    const holding = new Promise<void>((resolve) => {
      markHolding = resolve;
    });
    const holder = requests.run('req-holding', () =>
      withTransaction(async (tx) => {
        await tx.execute(sql`select 1`);
        markHolding();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }),
    );
    await holding;
    const waiter = requests.run('req-waiting', () =>
      withTransaction(async (tx) => {
        await tx.execute(sql`select 1`);
      }),
    );

    await Promise.all([holder, waiter]);
    expect(warnings(QUEUED)).toHaveLength(1);
    expect(warnings(QUEUED)[0]?.[0]).toMatchObject({
      reqId: 'req-waiting',
      timedOut: false,
      waitingCount: 0,
    });
    const logged = warnings(QUEUED)[0]?.[0] as { waitedMs: number };
    expect(logged.waitedMs).toBeGreaterThanOrEqual(100);
  });

  it('logs queueing on a warm pool when requests arrive together, as a tRPC batch does', async () => {
    const { db } = requireTestDb();
    const withTransaction = makeWithTransaction(db);
    // Leave the pool's only connection open and idle.
    await expectPoolRecovered();

    // Both ask in the same tick: the first gets the idle connection, the
    // second waits for it.
    const first = requests.run('req-first', () =>
      withTransaction(async (tx) => {
        await tx.execute(sql`select 1`);
        await new Promise((resolve) => setTimeout(resolve, 150));
      }),
    );
    const second = requests.run('req-second', () =>
      withTransaction(async (tx) => {
        await tx.execute(sql`select 1`);
      }),
    );

    await Promise.all([first, second]);
    expect(warnings(QUEUED)).toHaveLength(1);
    expect(warnings(QUEUED)[0]?.[0]).toMatchObject({ reqId: 'req-second' });
  });
});
