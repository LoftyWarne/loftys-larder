import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { stepAmountsMigrationSql } from '../scripts/step-amounts/migration-sql.ts';
import { CURRENT_HOUSEHOLD_ID } from '../src/config.ts';
import { households } from '../src/db/schema/household.ts';
import { recipeHealthScores } from '../src/db/schema/recipe-health.ts';
import { recipeMethod, recipes } from '../src/db/schema/recipes.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

describe('stripping amounts from method step text', () => {
  let testDb: TestDb | undefined;

  const db = () => {
    if (!testDb) throw new Error('test db not started');
    return testDb.db;
  };

  async function seedRecipe(
    name: string,
    baseRecipeId: number | null = null,
  ): Promise<number> {
    const [row] = await db()
      .insert(recipes)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        name,
        baseServings: 4,
        isBase: baseRecipeId === null,
        baseRecipeId,
      })
      .returning({ id: recipes.id });
    if (!row) throw new Error('recipe seed failed');
    await db()
      .insert(recipeHealthScores)
      .values({ recipeId: row.id, score: 7, model: 'fake' });
    return row.id;
  }

  async function seedStep(recipeId: number, instruction: string) {
    const [row] = await db()
      .insert(recipeMethod)
      .values({ recipeId, stepNumber: 1, instruction })
      .returning({ id: recipeMethod.id });
    if (!row) throw new Error('step seed failed');
    return row.id;
  }

  async function instructionOf(id: number) {
    const [row] = await db()
      .select({ instruction: recipeMethod.instruction })
      .from(recipeMethod)
      .where(eq(recipeMethod.id, id));
    return row?.instruction;
  }

  async function isStale(recipeId: number) {
    const [row] = await db()
      .select({ isStale: recipeHealthScores.isStale })
      .from(recipeHealthScores)
      .where(eq(recipeHealthScores.recipeId, recipeId));
    return row?.isStale;
  }

  beforeAll(async () => {
    testDb = await startTestDb({ poolMax: 2 });
    await db()
      .insert(households)
      .values({ id: CURRENT_HOUSEHOLD_ID, name: "Lofty's Larder" });
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    await stopTestDb(testDb);
  });

  it('rewrites a reviewed step and marks its recipe and variations stale', async () => {
    const base = await seedRecipe('Pancakes');
    const variation = await seedRecipe('Vegan pancakes', base);
    const untouched = await seedRecipe('Toast');
    const stepId = await seedStep(
      base,
      "Whisk 200g of flour with the cook's 2 eggs.",
    );

    await db().execute(
      sql.raw(
        stepAmountsMigrationSql([
          {
            id: stepId,
            before: "Whisk 200g of flour with the cook's 2 eggs.",
            after: "Whisk the flour with the cook's eggs.",
          },
        ]),
      ),
    );

    expect(await instructionOf(stepId)).toBe(
      "Whisk the flour with the cook's eggs.",
    );
    expect(await isStale(base)).toBe(true);
    expect(await isStale(variation)).toBe(true);
    expect(await isStale(untouched)).toBe(false);
  });

  it('leaves a step alone when its text no longer matches what was reviewed', async () => {
    const recipe = await seedRecipe('Soup');
    const stepId = await seedStep(
      recipe,
      'Add 1 l stock, edited since export.',
    );

    await db().execute(
      sql.raw(
        stepAmountsMigrationSql([
          { id: stepId, before: 'Add 1 l stock.', after: 'Add the stock.' },
        ]),
      ),
    );

    expect(await instructionOf(stepId)).toBe(
      'Add 1 l stock, edited since export.',
    );
    expect(await isStale(recipe)).toBe(false);
  });
});
