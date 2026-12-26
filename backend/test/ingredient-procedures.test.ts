import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { UpdateIngredientInput } from '../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../src/config.ts';
import * as schema from '../src/db/schema/index.ts';
import {
  accounts,
  sessions,
  users,
  verifications,
} from '../src/db/schema/auth.ts';
import { households } from '../src/db/schema/household.ts';
import { ingredients } from '../src/db/schema/ingredients.ts';
import { mealPlans } from '../src/db/schema/meal-plans.ts';
import {
  ingredientCategories,
  unitsOfMeasurement,
} from '../src/db/schema/reference.ts';
import {
  recipeIngredients,
  recipeMethod,
  recipeMethodIngredients,
  recipes,
} from '../src/db/schema/recipes.ts';
import { recipeHealthScores } from '../src/db/schema/recipe-health.ts';
import { shoppingListItems } from '../src/db/schema/shopping-list.ts';
import { stockItems } from '../src/db/schema/storage.ts';
import type { AppContext } from '../src/trpc/context.ts';
import { appRouter } from '../src/trpc/router.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';
import { contextDeps } from './helpers/context-deps.ts';

type Schema = typeof schema;

const USER_ID = 'user-test-1';
const USER_EMAIL = 'tester@example.com';
const SESSION_ID = 'session-test-1';
const OTHER_HOUSEHOLD_ID = '00000000-0000-4000-8000-000000000999';

describe('ingredients procedures', () => {
  let testDb: TestDb | undefined;
  let db!: NodePgDatabase<Schema>;
  let categoryId!: number;
  let otherCategoryId!: number;
  let unitId!: number;
  let otherUnitId!: number;

  beforeAll(async () => {
    testDb = await startTestDb({ poolMax: 4 });
    db = testDb.db;
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    await stopTestDb(testDb);
  });

  beforeEach(async () => {
    await db.execute(sql`
      truncate table
        ${recipeIngredients},
        ${recipes},
        ${ingredients},
        ${ingredientCategories},
        ${unitsOfMeasurement},
        ${households},
        ${users},
        ${sessions},
        ${accounts},
        ${verifications}
      restart identity cascade
    `);
    await db.insert(households).values([
      { id: CURRENT_HOUSEHOLD_ID, name: "Lofty's Larder" },
      { id: OTHER_HOUSEHOLD_ID, name: 'Other Household' },
    ]);
    await db.insert(users).values({
      id: USER_ID,
      email: USER_EMAIL,
      name: 'Test User',
      emailVerified: true,
    });
    const cats = await db
      .insert(ingredientCategories)
      .values([{ name: 'Fruit & Veg' }, { name: 'Pantry' }])
      .returning();
    const [cat0, cat1] = cats;
    if (!cat0 || !cat1) throw new Error('category seed failed');
    categoryId = cat0.id;
    otherCategoryId = cat1.id;
    const units = await db
      .insert(unitsOfMeasurement)
      .values([{ name: 'g' }, { name: 'piece' }])
      .returning();
    const [unit0, unit1] = units;
    if (!unit0 || !unit1) throw new Error('unit seed failed');
    unitId = unit0.id;
    otherUnitId = unit1.id;
  });

  function makeContext(
    overrides: { authenticated?: boolean } = {},
  ): AppContext {
    const authenticated = overrides.authenticated ?? true;
    return {
      req: {} as AppContext['req'],
      reply: {} as AppContext['reply'],
      reqId: 'rid-test',
      ...contextDeps(),
      db,
      cloudinary: {
        cloudName: 'test-cloud',
        apiKey: 'test-key',
        apiSecret: 'test-secret',
      },
      session: authenticated
        ? {
            id: SESSION_ID,
            userId: USER_ID,
            token: 'tok',
            expiresAt: new Date(Date.now() + 60_000),
            ipAddress: null,
            userAgent: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          }
        : null,
      user: authenticated
        ? {
            id: USER_ID,
            email: USER_EMAIL,
            name: 'Test User',
            emailVerified: true,
            image: null,
            themePreference: 'system',
            createdAt: new Date(),
            updatedAt: new Date(),
          }
        : null,
    };
  }

  const createCaller = appRouter.createCaller;

  async function insertIngredient(overrides: {
    name: string;
    householdId?: string;
    isPlant?: boolean;
    averageShelfLifeDays?: number | null;
    categoryId?: number;
    defaultUnitId?: number;
  }): Promise<number> {
    const inserted = await db
      .insert(ingredients)
      .values({
        householdId: overrides.householdId ?? CURRENT_HOUSEHOLD_ID,
        name: overrides.name,
        categoryId: overrides.categoryId ?? categoryId,
        defaultUnitId: overrides.defaultUnitId ?? unitId,
        isPlant: overrides.isPlant ?? false,
        averageShelfLifeDays: overrides.averageShelfLifeDays ?? null,
      })
      .returning({ id: ingredients.id });
    const row = inserted[0];
    if (!row) throw new Error('ingredient insert failed');
    return row.id;
  }

  async function insertRecipeWithIngredient(
    ingredientId: number,
    options: { isDeleted?: boolean } = {},
  ): Promise<number> {
    const insertedRecipe = await db
      .insert(recipes)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        name: 'Test Recipe',
        baseServings: 2,
        isDeleted: options.isDeleted ?? false,
      })
      .returning({ id: recipes.id });
    const recipeRow = insertedRecipe[0];
    if (!recipeRow) throw new Error('recipe insert failed');
    const recipeId = recipeRow.id;
    await db.insert(recipeIngredients).values({
      recipeId,
      ingredientId,
      quantity: '100',
    });
    return recipeId;
  }

  describe('list', () => {
    it('returns rows scoped to the current household, joined with names', async () => {
      await insertIngredient({ name: 'Banana', isPlant: true });
      await insertIngredient({ name: 'Apple', isPlant: true });
      await insertIngredient({
        name: 'Hidden',
        householdId: OTHER_HOUSEHOLD_ID,
      });

      const caller = createCaller(makeContext());
      const list = await caller.ingredients.list();

      expect(list.map((i) => i.name)).toEqual(['Apple', 'Banana']);
      expect(list[0]).toMatchObject({
        name: 'Apple',
        categoryName: 'Fruit & Veg',
        defaultUnitName: 'g',
        isPlant: true,
      });
    });

    it('filters by case-insensitive substring search', async () => {
      await insertIngredient({ name: 'Onion' });
      await insertIngredient({ name: 'Spring onion' });
      await insertIngredient({ name: 'Carrot' });

      const caller = createCaller(makeContext());
      const list = await caller.ingredients.list({ search: 'ONI' });

      expect(list.map((i) => i.name).sort()).toEqual(['Onion', 'Spring onion']);
    });

    it('returns empty array when search matches nothing', async () => {
      await insertIngredient({ name: 'Onion' });
      const caller = createCaller(makeContext());
      const list = await caller.ingredients.list({ search: 'zzz' });
      expect(list).toEqual([]);
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(caller.ingredients.list()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });
  });

  describe('create', () => {
    it('inserts a row scoped to CURRENT_HOUSEHOLD_ID and returns the denormalised row', async () => {
      const caller = createCaller(makeContext());
      const created = await caller.ingredients.create({
        name: 'Onion',
        categoryId,
        defaultUnitId: unitId,
        isPlant: true,
        averageShelfLifeDays: 30,
      });

      expect(created).toMatchObject({
        name: 'Onion',
        categoryName: 'Fruit & Veg',
        defaultUnitName: 'g',
        isPlant: true,
        averageShelfLifeDays: 30,
      });

      const row = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, created.id));
      expect(row[0]?.householdId).toBe(CURRENT_HOUSEHOLD_ID);
    });

    it('title-cases each word of the name, preserving existing capitals', async () => {
      const caller = createCaller(makeContext());
      const created = await caller.ingredients.create({
        name: 'smoky BBQ sauce',
        categoryId,
        defaultUnitId: unitId,
        isPlant: false,
        averageShelfLifeDays: null,
      });

      expect(created.name).toBe('Smoky BBQ Sauce');
    });

    it('capitalises inside brackets and keeps "and" / "or" lower-case', async () => {
      const caller = createCaller(makeContext());
      const created = await caller.ingredients.create({
        name: 'frozen dumplings (prawn, Chicken Or Pork)',
        categoryId,
        defaultUnitId: unitId,
        isPlant: false,
        averageShelfLifeDays: null,
      });

      expect(created.name).toBe('Frozen Dumplings (Prawn, Chicken or Pork)');
    });

    it('rejects empty name', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.create({
          name: '   ',
          categoryId,
          defaultUnitId: unitId,
          isPlant: false,
          averageShelfLifeDays: null,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects non-positive shelf life', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.create({
          name: 'Onion',
          categoryId,
          defaultUnitId: unitId,
          isPlant: false,
          averageShelfLifeDays: 0,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('returns CONFLICT + INGREDIENT_NAME_TAKEN on case-insensitive duplicate', async () => {
      const caller = createCaller(makeContext());
      await caller.ingredients.create({
        name: 'Onion',
        categoryId,
        defaultUnitId: unitId,
        isPlant: false,
        averageShelfLifeDays: null,
      });

      await expect(
        caller.ingredients.create({
          name: 'onion',
          categoryId,
          defaultUnitId: unitId,
          isPlant: false,
          averageShelfLifeDays: null,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'INGREDIENT_NAME_TAKEN' },
      });
    });

    it('allows the same name in a different household', async () => {
      await insertIngredient({
        name: 'Onion',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      const created = await caller.ingredients.create({
        name: 'Onion',
        categoryId,
        defaultUnitId: unitId,
        isPlant: false,
        averageShelfLifeDays: null,
      });
      expect(created.name).toBe('Onion');
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.ingredients.create({
          name: 'Onion',
          categoryId,
          defaultUnitId: unitId,
          isPlant: false,
          averageShelfLifeDays: null,
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('update', () => {
    it('mutates the targeted row', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      const caller = createCaller(makeContext());
      const updated = await caller.ingredients.update({
        id,
        patch: {
          name: 'Red onion',
          categoryId: otherCategoryId,
          defaultUnitId: otherUnitId,
          isPlant: true,
          averageShelfLifeDays: 14,
        },
      });

      expect(updated).toMatchObject({
        name: 'Red Onion',
        categoryName: 'Pantry',
        defaultUnitName: 'piece',
        isPlant: true,
        averageShelfLifeDays: 14,
      });
    });

    it('returns NOT_FOUND for unknown id', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.update({
          id: 999_999,
          patch: { name: 'X' },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('treats an id from another household as NOT_FOUND', async () => {
      const id = await insertIngredient({
        name: 'Hidden',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.update({ id, patch: { name: 'Renamed' } }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('returns CONFLICT + INGREDIENT_NAME_TAKEN on rename collision', async () => {
      await insertIngredient({ name: 'Onion' });
      const id = await insertIngredient({ name: 'Carrot' });
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.update({
          id,
          patch: { name: 'ONION' },
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'INGREDIENT_NAME_TAKEN' },
      });
    });

    it('allows renaming an ingredient to its existing name', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      const caller = createCaller(makeContext());
      const updated = await caller.ingredients.update({
        id,
        patch: { name: 'Onion' },
      });
      expect(updated.name).toBe('Onion');
    });

    it('rejects an empty patch', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.update({ id, patch: {} }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.ingredients.update({ id: 1, patch: { name: 'X' } }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('health scores', () => {
    async function insertScoredRecipe(
      ingredientIds: number[],
      options: {
        householdId?: string;
        isDeleted?: boolean;
        isBase?: boolean;
        baseRecipeId?: number;
      } = {},
    ): Promise<number> {
      const [recipe] = await db
        .insert(recipes)
        .values({
          householdId: options.householdId ?? CURRENT_HOUSEHOLD_ID,
          name: 'Test Recipe',
          baseServings: 2,
          isDeleted: options.isDeleted ?? false,
          isBase: options.isBase ?? false,
          baseRecipeId: options.baseRecipeId ?? null,
        })
        .returning({ id: recipes.id });
      if (!recipe) throw new Error('recipe insert failed');
      for (const ingredientId of ingredientIds) {
        await db
          .insert(recipeIngredients)
          .values({ recipeId: recipe.id, ingredientId, quantity: '100' });
      }
      await db
        .insert(recipeHealthScores)
        .values({ recipeId: recipe.id, score: 7, model: 'test-model' });
      return recipe.id;
    }

    async function staleRecipeIds(): Promise<number[]> {
      const rows = await db
        .select({ recipeId: recipeHealthScores.recipeId })
        .from(recipeHealthScores)
        .where(eq(recipeHealthScores.isStale, true))
        .orderBy(recipeHealthScores.recipeId);
      return rows.map((row) => row.recipeId);
    }

    // The patch the edit form sends: every field, changed or not.
    function formPatch(
      overrides: Partial<UpdateIngredientInput['patch']> = {},
    ): UpdateIngredientInput['patch'] {
      return {
        name: 'Onion',
        categoryId,
        defaultUnitId: unitId,
        isPlant: false,
        averageShelfLifeDays: null,
        stapleLocation: null,
        ...overrides,
      };
    }

    it.each([
      { change: 'a rename', patch: () => ({ name: 'Red Onion' }) },
      { change: 'a change of case', patch: () => ({ name: 'ONion' }) },
      { change: 'a new unit', patch: () => ({ defaultUnitId: otherUnitId }) },
    ])(
      'marks every recipe using the ingredient on $change',
      async ({ patch }) => {
        const onion = await insertIngredient({ name: 'Onion' });
        const leek = await insertIngredient({ name: 'Leek' });
        const soup = await insertScoredRecipe([onion, leek]);
        const stew = await insertScoredRecipe([onion]);
        await insertScoredRecipe([leek]);

        await createCaller(makeContext()).ingredients.update({
          id: onion,
          patch: formPatch(patch()),
        });

        expect(await staleRecipeIds()).toEqual([soup, stew]);
      },
    );

    it.each([
      { change: 'nothing', patch: () => ({}) },
      {
        change: 'only a name that is tidied back',
        patch: () => ({ name: 'onion' }),
      },
      {
        change: 'the category',
        patch: () => ({ categoryId: otherCategoryId }),
      },
      { change: 'the plant flag', patch: () => ({ isPlant: true }) },
      {
        change: 'the shelf life',
        patch: () => ({ averageShelfLifeDays: 14 }),
      },
    ])('marks nothing on saving $change', async ({ patch }) => {
      const onion = await insertIngredient({ name: 'Onion' });
      await insertScoredRecipe([onion]);

      await createCaller(makeContext()).ingredients.update({
        id: onion,
        patch: formPatch(patch()),
      });

      expect(await staleRecipeIds()).toEqual([]);
    });

    it('marks the serving variations of a base that uses the ingredient', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      const rice = await insertIngredient({ name: 'Rice' });
      const base = await insertScoredRecipe([onion], { isBase: true });
      const variation = await insertScoredRecipe([rice], {
        baseRecipeId: base,
      });

      await createCaller(makeContext()).ingredients.update({
        id: onion,
        patch: { name: 'Red Onion' },
      });

      expect(await staleRecipeIds()).toEqual([base, variation]);
    });

    it('marks a variation that uses the ingredient itself, and not its base', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      const rice = await insertIngredient({ name: 'Rice' });
      const base = await insertScoredRecipe([rice], { isBase: true });
      const variation = await insertScoredRecipe([onion], {
        baseRecipeId: base,
      });

      await createCaller(makeContext()).ingredients.update({
        id: onion,
        patch: { name: 'Red Onion' },
      });

      expect(await staleRecipeIds()).toEqual([variation]);
    });

    it('marks a soft-deleted recipe', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      const deleted = await insertScoredRecipe([onion], { isDeleted: true });

      await createCaller(makeContext()).ingredients.update({
        id: onion,
        patch: { name: 'Red Onion' },
      });

      expect(await staleRecipeIds()).toEqual([deleted]);
    });

    it('leaves another household’s recipes alone', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      const theirs = await insertIngredient({
        name: 'Onion',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      await insertScoredRecipe([onion], { householdId: OTHER_HOUSEHOLD_ID });
      await insertScoredRecipe([theirs], { householdId: OTHER_HOUSEHOLD_ID });
      const caller = createCaller(makeContext());

      await caller.ingredients.update({
        id: onion,
        patch: { name: 'Red Onion' },
      });
      await expect(
        caller.ingredients.update({
          id: theirs,
          patch: { name: 'Red Onion' },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      expect(await staleRecipeIds()).toEqual([]);
    });

    it('marks nothing when the new name is already taken', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      await insertIngredient({ name: 'Leek' });
      await insertScoredRecipe([onion]);

      await expect(
        createCaller(makeContext()).ingredients.update({
          id: onion,
          patch: { name: 'Leek' },
        }),
      ).rejects.toMatchObject({ cause: { code: 'INGREDIENT_NAME_TAKEN' } });

      expect(await staleRecipeIds()).toEqual([]);
    });

    it('marks nothing when a unit change is refused because the ingredient is in storage', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      await insertScoredRecipe([onion]);
      await db.insert(stockItems).values({
        householdId: CURRENT_HOUSEHOLD_ID,
        ingredientId: onion,
        quantity: '100',
        location: 'pantry',
        addedOn: new Date('2026-06-01'),
      });

      await expect(
        createCaller(makeContext()).ingredients.update({
          id: onion,
          patch: { defaultUnitId: otherUnitId },
        }),
      ).rejects.toMatchObject({ cause: { code: 'INGREDIENT_UNIT_IN_STOCK' } });

      expect(await staleRecipeIds()).toEqual([]);
    });

    it('doesn’t deadlock with a recipe save that adds the ingredient', async () => {
      const onion = await insertIngredient({ name: 'Onion' });
      const leek = await insertIngredient({ name: 'Leek' });
      const soup = await insertScoredRecipe([onion]);

      // A recipe save by hand: it marks the score, then adds a line.
      let update!: Promise<unknown>;
      await db.transaction(async (tx) => {
        await tx
          .update(recipeHealthScores)
          .set({ isStale: true })
          .where(eq(recipeHealthScores.recipeId, soup));
        update = createCaller(makeContext()).ingredients.update({
          id: onion,
          patch: formPatch({ name: 'Red Onion' }),
        });
        await expect.poll(isBlockedOnLock, { timeout: 5000 }).toBe(true);
        // Still waiting on the mark, so nothing of the rename is committed: a
        // mark made in a transaction after the write would show the new name.
        const [stored] = await db
          .select({ name: ingredients.name })
          .from(ingredients)
          .where(eq(ingredients.id, onion));
        expect(stored?.name).toBe('Onion');
        await tx
          .insert(recipeIngredients)
          .values({ recipeId: soup, ingredientId: leek, quantity: '1' });
        await tx
          .insert(recipeIngredients)
          .values({ recipeId: soup, ingredientId: onion, quantity: '1' });
      });

      await expect(update).resolves.toMatchObject({ name: 'Red Onion' });
    });

    async function isBlockedOnLock(): Promise<boolean> {
      const { rows } = await db.execute(sql`
        select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `);
      return rows.length > 0;
    }
  });

  describe('delete', () => {
    it('hard-deletes when no recipe references it', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      const caller = createCaller(makeContext());
      await caller.ingredients.delete({ id });

      const remaining = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, id));
      expect(remaining).toEqual([]);
    });

    it('raises CONFLICT + INGREDIENT_IN_USE when an active recipe references it', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      await insertRecipeWithIngredient(id);
      const caller = createCaller(makeContext());
      await expect(caller.ingredients.delete({ id })).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'INGREDIENT_IN_USE' },
      });
    });

    it('raises CONFLICT + INGREDIENT_IN_USE when only a soft-deleted recipe references it', async () => {
      const id = await insertIngredient({ name: 'Onion' });
      await insertRecipeWithIngredient(id, { isDeleted: true });
      const caller = createCaller(makeContext());
      await expect(caller.ingredients.delete({ id })).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'INGREDIENT_IN_USE' },
      });
    });

    it('deletes an ingredient whose only use is a step link left behind on a recipe that no longer lists it', async () => {
      const id = await insertIngredient({ name: 'Garlic' });
      const [recipe] = await db
        .insert(recipes)
        .values({
          householdId: CURRENT_HOUSEHOLD_ID,
          name: 'Test Recipe',
          baseServings: 2,
        })
        .returning({ id: recipes.id });
      if (!recipe) throw new Error('recipe insert failed');
      const [step] = await db
        .insert(recipeMethod)
        .values({ recipeId: recipe.id, stepNumber: 1, instruction: 'Add it.' })
        .returning({ id: recipeMethod.id });
      if (!step) throw new Error('step insert failed');
      await db
        .insert(recipeMethodIngredients)
        .values({ methodStepId: step.id, ingredientId: id });
      const caller = createCaller(makeContext());

      await caller.ingredients.delete({ id });

      expect(
        await db.select().from(ingredients).where(eq(ingredients.id, id)),
      ).toEqual([]);
      expect(await db.select().from(recipeMethodIngredients)).toEqual([]);
    });

    it('deletes an ingredient whose only use is tick state left on a past shopping list', async () => {
      const id = await insertIngredient({ name: 'Leek' });
      const [plan] = await db
        .insert(mealPlans)
        .values({
          householdId: CURRENT_HOUSEHOLD_ID,
          createdByUserId: USER_ID,
          startDate: new Date('2026-06-01'),
          endDate: new Date('2026-06-07'),
        })
        .returning({ id: mealPlans.id });
      if (!plan) throw new Error('plan insert failed');
      await db.insert(shoppingListItems).values({
        planId: plan.id,
        ingredientId: id,
        isChecked: true,
        lastCheckedQuantity: '200',
      });
      const caller = createCaller(makeContext());

      await caller.ingredients.delete({ id });

      expect(
        await db.select().from(ingredients).where(eq(ingredients.id, id)),
      ).toEqual([]);
      expect(await db.select().from(shoppingListItems)).toEqual([]);
    });

    it('returns NOT_FOUND for unknown id', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.ingredients.delete({ id: 999_999 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('treats an id from another household as NOT_FOUND', async () => {
      const id = await insertIngredient({
        name: 'Hidden',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(caller.ingredients.delete({ id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(caller.ingredients.delete({ id: 1 })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });
  });
});
