// One-off: turns the reviewed proposals.json into the body of a custom Drizzle
// migration.
//
//   pnpm --filter backend exec tsx scripts/step-amounts/write-migration.ts \
//     <proposals.json> <migration.sql>

import { readFileSync, writeFileSync } from 'node:fs';

import { z } from 'zod';

import { stepAmountsMigrationSql } from './migration-sql.ts';

const proposalsSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    before: z.string(),
    after: z.string().min(1),
  }),
);

const [inputPath, outputPath] = process.argv.slice(2);
if (inputPath === undefined || outputPath === undefined) {
  throw new Error('usage: write-migration.ts <proposals.json> <migration.sql>');
}
const rewrites = proposalsSchema.parse(
  JSON.parse(readFileSync(inputPath, 'utf8')),
);
writeFileSync(outputPath, stepAmountsMigrationSql(rewrites));
process.stderr.write(`${String(rewrites.length)} rewrites written\n`);
