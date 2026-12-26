import { sql } from 'drizzle-orm';

import type { Tx } from '../withTransaction.ts';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOCAL_NAME = /_(dev|e2e)$/;
// Testcontainers' default name, for the seed's own tests.
const TEST_CONTAINER_NAME = 'test';

// The sample seed can wipe a household, so it only runs against a local
// development database. The name is checked as well as the host, because
// `flyctl proxy` puts the production database on localhost.
export function assertLocalDatabase(databaseUrl: string): void {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  // node-postgres lets `?host=` override the host in the URL.
  const isLocal =
    LOCAL_HOSTS.has(url.hostname) && !url.searchParams.has('host');
  if (!isLocal || !LOCAL_NAME.test(name)) {
    throw new Error(
      `The sample seed only runs on a local database named *_dev or *_e2e, not "${name}" on "${url.hostname}".`,
    );
  }
}

// The same check on the open connection, made by the wipe itself, so a caller
// that skips the one above still can't empty the production database.
export async function assertWipeable(tx: Tx): Promise<void> {
  const result = await tx.execute<{ name: string }>(
    sql`select current_database() as name`,
  );
  const name = result.rows[0]?.name ?? '';
  if (name !== TEST_CONTAINER_NAME && !LOCAL_NAME.test(name)) {
    throw new Error(`Refusing to wipe the database "${name}".`);
  }
}
