import type { WithTransaction } from '../withTransaction.ts';
import {
  clearHousehold,
  isHouseholdEmpty,
  seedSampleHousehold,
  type SampleSize,
} from './sample/index.ts';

// Apart from `index.ts`, so the production seed never bundles the sample data.

export interface DevSeedResult {
  // How many accounts there were to eat, cook, rate and comment.
  cooks: number;
}

// Fills an empty household and leaves one in use alone, so `pnpm dev` never
// mixes sample data into a cook's own. `reset` empties it first. Returns null
// if it left the household alone.
export async function runDevSeeds(
  withTransaction: WithTransaction,
  { reset = false, size }: { reset?: boolean; size?: SampleSize } = {},
): Promise<DevSeedResult | null> {
  return await withTransaction(async (tx) => {
    if (reset) await clearHousehold(tx);
    else if (!(await isHouseholdEmpty(tx))) return null;
    return { cooks: await seedSampleHousehold(tx, size) };
  });
}
