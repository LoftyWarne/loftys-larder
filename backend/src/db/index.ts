import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';

import { loadConfig } from '../config.ts';
import * as schema from './schema/index.ts';
import {
  makeWithTransaction,
  type WithTransaction,
} from './withTransaction.ts';

// Pool max committed at 10 in docs/measurements.md (FEAT-08). Revisit triggers
// in DEC-71. `min` left at pg-pool's default (0) so cold-start cost stays on
// the Node + Fastify boot path (cross-cutting concern #18).
const POOL_MAX = 10;

type Schema = typeof schema;

export type Db = NodePgDatabase<Schema>;

interface DbSingleton {
  pool: pg.Pool;
  db: Db;
  withTransaction: WithTransaction;
}

let singleton: DbSingleton | undefined;

// Lazy so importing this module is side-effect-free: tests that only need
// `makeWithTransaction` or schema metadata don't need the production env vars
// set, and the pool only opens when something actually wants the singleton.
export function getDb(
  log: Pick<FastifyBaseLogger, 'warn'>,
  options: Omit<ConnectionErrorHooks, 'log'> = {},
): DbSingleton {
  if (singleton) return singleton;
  const config = loadConfig();
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: POOL_MAX,
  });
  watchConnectionErrors(pool, { log, ...options });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  singleton = { pool, db, withTransaction: makeWithTransaction(db) };
  return singleton;
}

export type ConnectionState = 'idle' | 'checkedOut';

export interface ConnectionErrorContext {
  state: ConnectionState;
  // The request holding the connection; undefined while it sits idle.
  reqId: string | undefined;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
}

type ConnectCallback = (
  err: Error | undefined,
  client: pg.PoolClient | undefined,
  done: (release?: unknown) => void,
) => void;

export interface ConnectionErrorHooks {
  log: Pick<FastifyBaseLogger, 'warn'>;
  report?: (err: Error, context: ConnectionErrorContext) => void;
  currentReqId?: () => string | undefined;
}

// A dropped connection fires `'error'` on its client. pg-pool only listens
// while the client is idle: it removes its listener on checkout, and
// `db.transaction()` holds a client checked out until commit or rollback.
// With no listener Node treats the event as uncaught and the process exits,
// taking every other in-flight request with it. One listener for the client's
// whole life covers both states. The query in flight still rejects, so the
// request fails on its own, and pg-pool discards the dead client on release.
export function watchConnectionErrors(
  pool: pg.Pool,
  hooks: ConnectionErrorHooks,
): void {
  // Present while checked out, holding the borrowing request's reqId.
  const checkedOut = new WeakMap<pg.PoolClient, string | undefined>();

  // The reqId is read when a request asks for a connection, not at 'acquire':
  // pg-pool hands a queued request its connection from inside the releasing
  // request's call, so 'acquire' runs as the wrong request whenever the pool
  // is full. `pool.query` also goes through `connect`.
  const connect = pool.connect.bind(pool) as (
    callback: ConnectCallback,
  ) => void;
  const borrow = (callback: ConnectCallback): void => {
    const reqId = hooks.currentReqId?.();
    connect((err, client, done) => {
      if (client) checkedOut.set(client, reqId);
      callback(err, client, done);
    });
  };
  pool.connect = ((callback?: ConnectCallback) => {
    if (callback) {
      borrow(callback);
      return undefined;
    }
    return new Promise<pg.PoolClient>((resolve, reject) => {
      borrow((err, client) => {
        if (client) resolve(client);
        else reject(err ?? new Error('pg-pool returned no client'));
      });
    });
  }) as pg.Pool['connect'];

  pool.on('acquire', (client) => {
    checkedOut.set(client, undefined);
  });
  pool.on('release', (_err, client) => {
    checkedOut.delete(client);
  });

  pool.on('connect', (client) => {
    let reported = false;
    client.on('error', (err) => {
      // A terminated backend sends its FATAL, then the socket closes and pg
      // emits "Connection terminated unexpectedly": one drop, two events.
      if (reported) return;
      reported = true;
      const context: ConnectionErrorContext = {
        state: checkedOut.has(client) ? 'checkedOut' : 'idle',
        reqId: checkedOut.get(client),
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount,
      };
      hooks.log.warn(
        { err, ...context },
        'postgres connection errored; pool discarded it',
      );
      hooks.report?.(err, context);
    });
  });

  // pg-pool also re-emits an idle client's error on the pool. The client
  // listener above has already logged it, but the pool still needs a listener
  // or Node treats the re-emit as uncaught.
  pool.on('error', () => undefined);
}

export { CURRENT_HOUSEHOLD_ID } from '../config.ts';
