import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPool, resetHouseholdData } from './db.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const SECOND_COOK_ID = 'sample-second-cook';

// Replaces the household's data with the sample household `pnpm dev` uses, for
// the UX walkthrough. Accounts stay. It runs the backend's own command, as
// `prepare-db` does for migrations, so this workspace imports nothing from it.
// Specs that check behaviour seed only what they need, with `./db.ts`.
//
// Everyone with an account becomes a diner, a cook and a rater, so the second
// cook is added or removed first.
export async function seedSampleHousehold({
  size = 'normal',
  secondCook = false,
}: {
  size?: 'normal' | 'large';
  secondCook?: boolean;
} = {}): Promise<void> {
  // The command would otherwise fall back to backend/.env, the dev database.
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_e2e')) {
    throw new Error('DATABASE_URL must name the e2e database');
  }
  await removeSecondCook();
  if (secondCook) {
    await getPool().query(
      `insert into users (id, name, email) values ($1, 'Robin', 'robin@example.com')`,
      [SECOND_COOK_ID],
    );
  }
  const result = spawnSync(
    'pnpm',
    [
      '--filter',
      '@loftys-larder/backend',
      'run',
      'seed:reset',
      `--size=${size}`,
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    },
  );
  if (result.status !== 0) {
    throw new Error(`seed:reset failed:\n${result.stdout}${result.stderr}`);
  }
}

// Empties the household too, because its ratings hold on to the account.
export async function removeSecondCook(): Promise<void> {
  await resetHouseholdData();
  await getPool().query(`delete from users where id = $1`, [SECOND_COOK_ID]);
}
