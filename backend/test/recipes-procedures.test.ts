import { asc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  RECIPE_STEP_NOTE_MAX_LENGTH,
  type ReplaceRecipeMethodStepInput,
} from '../../shared/src/index.ts';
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
import { recipeHealthScores } from '../src/db/schema/recipe-health.ts';
import {
  recipeComments,
  recipeRatings,
  relatedRecipes,
} from '../src/db/schema/recipe-social.ts';
import {
  recipeIngredients,
  recipeMethod,
  recipeMethodIngredients,
  recipeSources,
  recipeTagLinks,
  recipeTags,
  recipes,
} from '../src/db/schema/recipes.ts';
import {
  ingredientCategories,
  preparationTypes,
  unitsOfMeasurement,
} from '../src/db/schema/reference.ts';
import { selectRecipePlantPoints } from '../src/lib/plant-points.ts';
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

const USER_ID = 'user-recipes-test-1';
const OTHER_USER_ID = 'user-recipes-test-2';
const USER_EMAIL = 'rtest@example.com';
const OTHER_USER_EMAIL = 'rtest2@example.com';
const SESSION_ID = 'session-recipes-test-1';
const OTHER_HOUSEHOLD_ID = '00000000-0000-4000-8000-0000000009aa';

describe('recipes procedures', () => {
  let testDb: TestDb | undefined;
  let db!: NodePgDatabase<Schema>;
  let categoryId!: number;
  let unitG!: number;
  let prepChopped!: number;
  let prepDiced!: number;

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
        ${recipeHealthScores},
        ${recipeRatings},
        ${recipeComments},
        ${relatedRecipes},
        ${recipeTagLinks},
        ${recipeTags},
        ${recipeMethod},
        ${recipeIngredients},
        ${recipes},
        ${recipeSources},
        ${ingredients},
        ${preparationTypes},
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
    await db.insert(users).values([
      {
        id: USER_ID,
        email: USER_EMAIL,
        name: 'Recipe Tester',
        emailVerified: true,
      },
      {
        id: OTHER_USER_ID,
        email: OTHER_USER_EMAIL,
        name: 'Other Tester',
        emailVerified: true,
      },
    ]);
    const cats = await db
      .insert(ingredientCategories)
      .values([{ name: 'Fruit & Veg' }])
      .returning();
    const cat = cats[0];
    if (!cat) throw new Error('category seed failed');
    categoryId = cat.id;
    const units = await db
      .insert(unitsOfMeasurement)
      .values([{ name: 'g' }, { name: 'piece' }])
      .returning();
    const [u0, u1] = units;
    if (!u0 || !u1) throw new Error('unit seed failed');
    unitG = u0.id;
    const preps = await db
      .insert(preparationTypes)
      .values([{ name: 'chopped' }, { name: 'diced' }])
      .returning();
    const [p0, p1] = preps;
    if (!p0 || !p1) throw new Error('prep seed failed');
    prepChopped = p0.id;
    prepDiced = p1.id;
  });

  function makeContext(
    overrides: { authenticated?: boolean; userId?: string } = {},
  ): AppContext {
    const authenticated = overrides.authenticated ?? true;
    const userId = overrides.userId ?? USER_ID;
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
            userId,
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
            id: userId,
            email: userId === USER_ID ? USER_EMAIL : OTHER_USER_EMAIL,
            name: 'Tester',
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

  interface InsertIngredientOptions {
    name: string;
    isPlant?: boolean;
    unitId?: number;
  }
  async function insertIngredient(
    options: InsertIngredientOptions,
  ): Promise<number> {
    const inserted = await db
      .insert(ingredients)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        name: options.name,
        categoryId,
        defaultUnitId: options.unitId ?? unitG,
        isPlant: options.isPlant ?? false,
      })
      .returning({ id: ingredients.id });
    const row = inserted[0];
    if (!row) throw new Error('ingredient insert failed');
    return row.id;
  }

  interface InsertRecipeOptions {
    name: string;
    householdId?: string;
    isDeleted?: boolean;
    isBase?: boolean;
    description?: string;
    sourceId?: number;
    sourceUrl?: string;
    sourceDetail?: string;
    imageUrl?: string;
    baseRecipeId?: number;
    activeTimeMins?: number;
    totalTimeMins?: number;
  }
  async function insertRecipe(options: InsertRecipeOptions): Promise<number> {
    const inserted = await db
      .insert(recipes)
      .values({
        householdId: options.householdId ?? CURRENT_HOUSEHOLD_ID,
        name: options.name,
        description: options.description,
        baseServings: 2,
        isDeleted: options.isDeleted ?? false,
        isBase: options.isBase ?? false,
        sourceId: options.sourceId,
        sourceUrl: options.sourceUrl,
        sourceDetail: options.sourceDetail,
        imageUrl: options.imageUrl,
        baseRecipeId: options.baseRecipeId,
        activeTimeMins: options.activeTimeMins,
        totalTimeMins: options.totalTimeMins,
        addedByUserId: USER_ID,
      })
      .returning({ id: recipes.id });
    const row = inserted[0];
    if (!row) throw new Error('recipe insert failed');
    return row.id;
  }

  async function insertRecipeIngredient(
    recipeId: number,
    ingredientId: number,
    options: {
      quantity?: string;
      prepTypeId?: number;
      isOptional?: boolean;
    } = {},
  ): Promise<void> {
    await db.insert(recipeIngredients).values({
      recipeId,
      ingredientId,
      quantity: options.quantity ?? '100',
      prepTypeId: options.prepTypeId,
      isOptional: options.isOptional ?? false,
    });
  }

  describe('references', () => {
    it('returns units and prep types alphabetically', async () => {
      const caller = createCaller(makeContext());
      const result = await caller.recipes.references();
      expect(result.units.map((u) => u.name)).toEqual(['g', 'piece']);
      expect(result.prepTypes.map((p) => p.name)).toEqual(['chopped', 'diced']);
    });

    it('returns sources only for the current household', async () => {
      const inserted = await db
        .insert(recipeSources)
        .values([
          { householdId: CURRENT_HOUSEHOLD_ID, name: 'BBC Good Food' },
          { householdId: CURRENT_HOUSEHOLD_ID, name: 'Mob' },
          { householdId: OTHER_HOUSEHOLD_ID, name: 'Other Cookbook' },
        ])
        .returning();
      expect(inserted).toHaveLength(3);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.references();
      expect(result.sources.map((s) => s.name)).toEqual([
        'BBC Good Food',
        'Mob',
      ]);
    });

    it('rejects unauthenticated callers', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(caller.recipes.references()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });
  });

  describe('createSource', () => {
    it('creates a source scoped to the current household', async () => {
      const caller = createCaller(makeContext());
      const created = await caller.recipes.createSource({
        name: 'Ottolenghi Simple',
      });

      expect(created).toMatchObject({ name: 'Ottolenghi Simple' });
      expect(created.id).toBeGreaterThan(0);

      const rows = await db
        .select({
          name: recipeSources.name,
          householdId: recipeSources.householdId,
        })
        .from(recipeSources)
        .where(eq(recipeSources.id, created.id));
      expect(rows[0]).toMatchObject({
        name: 'Ottolenghi Simple',
        householdId: CURRENT_HOUSEHOLD_ID,
      });
    });

    it('rejects a duplicate name in the same household with CONFLICT', async () => {
      const caller = createCaller(makeContext());
      await caller.recipes.createSource({ name: 'Mum’s recipes' });

      await expect(
        caller.recipes.createSource({ name: 'Mum’s recipes' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'SOURCE_NAME_TAKEN' },
      });
    });

    it('allows the same name in a different household', async () => {
      await db
        .insert(recipeSources)
        .values({ householdId: OTHER_HOUSEHOLD_ID, name: 'Shared Name' });

      const caller = createCaller(makeContext());
      const created = await caller.recipes.createSource({
        name: 'Shared Name',
      });
      expect(created.id).toBeGreaterThan(0);
    });

    it('rejects an empty name', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.createSource({ name: '   ' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.recipes.createSource({ name: 'X' }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('list', () => {
    it('returns recipes for the current household only', async () => {
      await insertRecipe({ name: 'Aloo Gobi' });
      await insertRecipe({
        name: 'Other Curry',
        householdId: OTHER_HOUSEHOLD_ID,
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();

      expect(result.items.map((r) => r.name)).toEqual(['Aloo Gobi']);
    });

    it('hides soft-deleted recipes by default', async () => {
      await insertRecipe({ name: 'Active' });
      await insertRecipe({ name: 'Soft Deleted', isDeleted: true });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();

      expect(result.items.map((r) => r.name)).toEqual(['Active']);
    });

    it('returns soft-deleted recipes when includeDeleted is true', async () => {
      await insertRecipe({ name: 'Active' });
      await insertRecipe({ name: 'Soft Deleted', isDeleted: true });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list({ includeDeleted: true });

      expect(result.items.map((r) => r.name).sort()).toEqual([
        'Active',
        'Soft Deleted',
      ]);
    });

    it('filters by case-insensitive substring search', async () => {
      await insertRecipe({ name: 'Onion Bhaji' });
      await insertRecipe({ name: 'Spring Onion Salad' });
      await insertRecipe({ name: 'Carrot Cake' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list({ search: 'ONI' });

      expect(result.items.map((r) => r.name).sort()).toEqual([
        'Onion Bhaji',
        'Spring Onion Salad',
      ]);
    });

    it('orders deterministically by lowered name then id', async () => {
      await insertRecipe({ name: 'banana split' });
      await insertRecipe({ name: 'Apple pie' });
      await insertRecipe({ name: 'Apple pie' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();

      expect(result.items.map((r) => r.name)).toEqual([
        'Apple pie',
        'Apple pie',
        'banana split',
      ]);
      const [first, second] = result.items;
      if (!first || !second) throw new Error('expected two leading rows');
      expect(first.id).toBeLessThan(second.id);
    });

    it('keyset cursor returns the next page and null when exhausted', async () => {
      await insertRecipe({ name: 'A' });
      await insertRecipe({ name: 'B' });
      await insertRecipe({ name: 'C' });

      const caller = createCaller(makeContext());
      const first = await caller.recipes.list({ limit: 2 });
      expect(first.items.map((r) => r.name)).toEqual(['A', 'B']);
      expect(first.nextCursor).not.toBeNull();

      const second = await caller.recipes.list({
        limit: 2,
        cursor: first.nextCursor ?? undefined,
      });
      expect(second.items.map((r) => r.name)).toEqual(['C']);
      expect(second.nextCursor).toBeNull();
    });

    it('computes plantPointsCount from distinct plant ingredients', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const garlic = await insertIngredient({ name: 'Garlic', isPlant: true });
      const butter = await insertIngredient({ name: 'Butter', isPlant: false });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, onion, {
        prepTypeId: prepChopped,
      });
      await insertRecipeIngredient(recipeId, onion, { prepTypeId: prepDiced });
      await insertRecipeIngredient(recipeId, garlic);
      await insertRecipeIngredient(recipeId, butter);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();
      const recipe = result.items.find((r) => r.id === recipeId);
      expect(recipe?.plantPointsCount).toBe(2);
    });

    it('leaves optional plant ingredients out of plantPointsCount', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const chilli = await insertIngredient({ name: 'Chilli', isPlant: true });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, onion);
      await insertRecipeIngredient(recipeId, chilli, { isOptional: true });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();
      const recipe = result.items.find((r) => r.id === recipeId);
      expect(recipe?.plantPointsCount).toBe(1);
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(caller.recipes.list()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });
  });

  describe('get', () => {
    it('returns the full joined detail shape', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const butter = await insertIngredient({
        name: 'Butter',
        isPlant: false,
        unitId: unitG,
      });
      const insertedSource = await db
        .insert(recipeSources)
        .values({ householdId: CURRENT_HOUSEHOLD_ID, name: 'Mob Kitchen' })
        .returning({ id: recipeSources.id });
      const sourceRow = insertedSource[0];
      if (!sourceRow) throw new Error('source seed failed');
      const recipeId = await insertRecipe({
        name: 'Onion Soup',
        description: 'A simple soup.',
        sourceId: sourceRow.id,
        sourceUrl: 'https://example.test/onion-soup',
        sourceDetail: 'p.142',
      });
      await insertRecipeIngredient(recipeId, onion, {
        quantity: '300',
        prepTypeId: prepChopped,
      });
      await insertRecipeIngredient(recipeId, butter, { quantity: '50' });
      await db.insert(recipeMethod).values([
        { recipeId, stepNumber: 2, instruction: 'Simmer.' },
        { recipeId, stepNumber: 1, instruction: 'Sauté onions.' },
      ]);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });

      expect(result).toMatchObject({
        id: recipeId,
        name: 'Onion Soup',
        description: 'A simple soup.',
        sourceName: 'Mob Kitchen',
        sourceUrl: 'https://example.test/onion-soup',
        sourceDetail: 'p.142',
        plantPointsCount: 1,
      });
      expect(result.method.map((m) => m.instruction)).toEqual([
        'Sauté onions.',
        'Simmer.',
      ]);
      expect(result.ingredients).toHaveLength(2);
      const onionLine = result.ingredients.find(
        (i) => i.ingredientName === 'Onion',
      );
      expect(onionLine).toMatchObject({
        unitName: 'g',
        prepTypeName: 'chopped',
        isPlant: true,
        quantity: '300.000',
        isOptional: false,
      });
    });

    it('returns the optional flag on each ingredient line', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const chilli = await insertIngredient({ name: 'Chilli', isPlant: true });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, onion);
      await insertRecipeIngredient(recipeId, chilli, { isOptional: true });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });

      expect(
        result.ingredients.map((i) => [i.ingredientName, i.isOptional]),
      ).toEqual([
        ['Onion', false],
        ['Chilli', true],
      ]);
      expect(result.plantPointsCount).toBe(1);
    });

    it('returns soft-deleted recipes (historical rendering)', async () => {
      const recipeId = await insertRecipe({
        name: 'Tombstoned',
        isDeleted: true,
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });

      expect(result.id).toBe(recipeId);
      expect(result.isDeleted).toBe(true);
    });

    it('returns NOT_FOUND for a missing id', async () => {
      const caller = createCaller(makeContext());
      await expect(caller.recipes.get({ id: 9999 })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });

      const caller = createCaller(makeContext());
      await expect(caller.recipes.get({ id: recipeId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('returns null aggregates when there are no ratings', async () => {
      const recipeId = await insertRecipe({ name: 'Unrated' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });

      expect(result.averageRating).toBeNull();
      expect(result.ratingCount).toBe(0);
      expect(result.yourRating).toBeNull();
    });

    it('aggregates ratings and surfaces the caller’s own rating', async () => {
      const recipeId = await insertRecipe({ name: 'Rated' });
      await db.insert(recipeRatings).values([
        { recipeId, userId: USER_ID, rating: 4 },
        { recipeId, userId: OTHER_USER_ID, rating: 2 },
      ]);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });

      expect(result.ratingCount).toBe(2);
      expect(result.averageRating).toBe(3);
      expect(result.yourRating).toBe(4);

      const otherCaller = createCaller(makeContext({ userId: OTHER_USER_ID }));
      const otherResult = await otherCaller.recipes.get({ id: recipeId });
      expect(otherResult.yourRating).toBe(2);
    });

    it('rejects without a session', async () => {
      const recipeId = await insertRecipe({ name: 'X' });
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(caller.recipes.get({ id: recipeId })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });
  });

  describe('selectRecipePlantPoints', () => {
    it('counts distinct plants and ignores non-plants', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const garlic = await insertIngredient({ name: 'Garlic', isPlant: true });
      const butter = await insertIngredient({ name: 'Butter', isPlant: false });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, onion, {
        prepTypeId: prepChopped,
      });
      await insertRecipeIngredient(recipeId, onion, { prepTypeId: prepDiced });
      await insertRecipeIngredient(recipeId, garlic);
      await insertRecipeIngredient(recipeId, butter);

      const points = await selectRecipePlantPoints(db, recipeId);
      expect(points).toBe(2);
    });

    it('returns 0 for a recipe with no plant ingredients', async () => {
      const butter = await insertIngredient({ name: 'Butter', isPlant: false });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, butter);

      const points = await selectRecipePlantPoints(db, recipeId);
      expect(points).toBe(0);
    });

    it('ignores optional lines unless the plant is also required', async () => {
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const chilli = await insertIngredient({ name: 'Chilli', isPlant: true });
      const recipeId = await insertRecipe({ name: 'Demo' });
      await insertRecipeIngredient(recipeId, onion, {
        prepTypeId: prepChopped,
      });
      await insertRecipeIngredient(recipeId, onion, {
        prepTypeId: prepDiced,
        isOptional: true,
      });
      await insertRecipeIngredient(recipeId, chilli, { isOptional: true });

      const points = await selectRecipePlantPoints(db, recipeId);
      expect(points).toBe(1);
    });
  });

  describe('create', () => {
    it('inserts a minimal recipe and returns the new id', async () => {
      const caller = createCaller(makeContext());
      const result = await caller.recipes.create({
        name: 'Tomato Soup',
        baseServings: 4,
      });

      expect(result.id).toBeGreaterThan(0);

      const rows = await db
        .select()
        .from(recipes)
        .where(eq(recipes.id, result.id));
      const row = rows[0];
      if (!row) throw new Error('recipe row missing');
      expect(row.name).toBe('Tomato Soup');
      expect(row.baseServings).toBe(4);
      expect(row.householdId).toBe(CURRENT_HOUSEHOLD_ID);
      expect(row.addedByUserId).toBe(USER_ID);
      expect(row.isBase).toBe(false);
      expect(row.isDeleted).toBe(false);
    });

    it('saves the estimated-nutrition flag when sent, and false when not', async () => {
      const caller = createCaller(makeContext());
      const estimated = await caller.recipes.create({
        name: 'Estimated',
        baseServings: 2,
        caloriesPerServing: 410,
        nutritionIsEstimated: true,
      });
      const plain = await caller.recipes.create({
        name: 'Plain',
        baseServings: 2,
      });

      expect(
        (await caller.recipes.get({ id: estimated.id })).nutritionIsEstimated,
      ).toBe(true);
      expect(
        (await caller.recipes.get({ id: plain.id })).nutritionIsEstimated,
      ).toBe(false);
    });

    it('persists optional fields when provided', async () => {
      const caller = createCaller(makeContext());
      const result = await caller.recipes.create({
        name: 'Lentil Dal',
        baseServings: 2,
        description: 'Comforting weeknight dal.',
        imageUrl: 'https://res.cloudinary.test/img/lentil.jpg',
        activeTimeMins: 20,
        totalTimeMins: 45,
        estimatedCostPerServing: '1.75',
        caloriesPerServing: 410,
        proteinPerServing: 18,
        fibrePerServing: 7.5,
        saltPerServing: 0.45,
        sourceUrl: 'https://example.test/lentil-dal',
        sourceDetail: 'p.142',
      });

      const rows = await db
        .select()
        .from(recipes)
        .where(eq(recipes.id, result.id));
      const row = rows[0];
      if (!row) throw new Error('recipe row missing');
      expect(row.description).toBe('Comforting weeknight dal.');
      expect(row.activeTimeMins).toBe(20);
      expect(row.totalTimeMins).toBe(45);
      expect(row.estimatedCostPerServing).toBe('1.75');
      expect(row.caloriesPerServing).toBe(410);
      expect(row.proteinPerServing).toBe(18);
      expect(row.fibrePerServing).toBe(7.5);
      expect(row.saltPerServing).toBe(0.45);
      expect(row.sourceUrl).toBe('https://example.test/lentil-dal');
      expect(row.sourceDetail).toBe('p.142');

      const fetched = await caller.recipes.get({ id: result.id });
      expect(fetched.fibrePerServing).toBe(7.5);
      expect(fetched.saltPerServing).toBe(0.45);
    });

    it('creates a base recipe when isBase is true', async () => {
      const caller = createCaller(makeContext());
      const result = await caller.recipes.create({
        name: 'Slow-Cooked Beans',
        baseServings: 8,
        isBase: true,
      });

      const rows = await db
        .select({ isBase: recipes.isBase })
        .from(recipes)
        .where(eq(recipes.id, result.id));
      expect(rows[0]?.isBase).toBe(true);
    });

    it('rejects baseServings below 1 at the boundary', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.create({ name: 'Bad', baseServings: 0 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects a gram macro with more than 2 decimal places', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.create({
          name: 'Bad',
          baseServings: 2,
          saltPerServing: 0.125,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects fractional calories', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.create({
          name: 'Bad',
          baseServings: 2,
          caloriesPerServing: 410.5,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects an empty name', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.create({ name: '   ', baseServings: 2 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects without a session', async () => {
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.recipes.create({ name: 'X', baseServings: 1 }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });

    it('rejects a sourceId belonging to another household', async () => {
      const inserted = await db
        .insert(recipeSources)
        .values({ householdId: OTHER_HOUSEHOLD_ID, name: 'Foreign Cookbook' })
        .returning({ id: recipeSources.id });
      const foreignSourceId = inserted[0]?.id;
      if (!foreignSourceId) throw new Error('source seed failed');

      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.create({
          name: 'Cross-household source',
          baseServings: 2,
          sourceId: foreignSourceId,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('updateHeader', () => {
    it('updates only the supplied fields', async () => {
      const recipeId = await insertRecipe({
        name: 'Original',
        description: 'Original description',
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.updateHeader({
        id: recipeId,
        patch: { name: 'Renamed' },
      });
      expect(result.id).toBe(recipeId);

      const rows = await db
        .select({
          name: recipes.name,
          description: recipes.description,
        })
        .from(recipes)
        .where(eq(recipes.id, recipeId));
      expect(rows[0]).toEqual({
        name: 'Renamed',
        description: 'Original description',
      });
    });

    it('updates the source detail', async () => {
      const recipeId = await insertRecipe({ name: 'WithSource' });

      const caller = createCaller(makeContext());
      await caller.recipes.updateHeader({
        id: recipeId,
        patch: { sourceDetail: 'p.88' },
      });

      const rows = await db
        .select({ sourceDetail: recipes.sourceDetail })
        .from(recipes)
        .where(eq(recipes.id, recipeId));
      expect(rows[0]?.sourceDetail).toBe('p.88');
    });

    it('sets and clears the estimated-nutrition flag, which get returns', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());
      expect(
        (await caller.recipes.get({ id: recipeId })).nutritionIsEstimated,
      ).toBe(false);

      await caller.recipes.updateHeader({
        id: recipeId,
        patch: { nutritionIsEstimated: true },
      });
      expect(
        (await caller.recipes.get({ id: recipeId })).nutritionIsEstimated,
      ).toBe(true);

      await caller.recipes.updateHeader({
        id: recipeId,
        patch: { nutritionIsEstimated: false },
      });
      expect(
        (await caller.recipes.get({ id: recipeId })).nutritionIsEstimated,
      ).toBe(false);
    });

    it('clears a nullable column when null is supplied', async () => {
      const recipeId = await insertRecipe({
        name: 'WithDesc',
        description: 'Will be cleared',
      });

      const caller = createCaller(makeContext());
      await caller.recipes.updateHeader({
        id: recipeId,
        patch: { description: null },
      });

      const rows = await db
        .select({ description: recipes.description })
        .from(recipes)
        .where(eq(recipes.id, recipeId));
      expect(rows[0]?.description).toBeNull();
    });

    it('rejects an empty patch', async () => {
      const recipeId = await insertRecipe({ name: 'Any' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.updateHeader({ id: recipeId, patch: {} }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const otherId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.updateHeader({
          id: otherId,
          patch: { name: 'Hacked' },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects a sourceId belonging to another household', async () => {
      const recipeId = await insertRecipe({ name: 'Recipe with source' });
      const inserted = await db
        .insert(recipeSources)
        .values({ householdId: OTHER_HOUSEHOLD_ID, name: 'Foreign Cookbook' })
        .returning({ id: recipeSources.id });
      const foreignSourceId = inserted[0]?.id;
      if (!foreignSourceId) throw new Error('source seed failed');

      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.updateHeader({
          id: recipeId,
          patch: { sourceId: foreignSourceId },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects unknown header fields (isBase, baseRecipeId)', async () => {
      const recipeId = await insertRecipe({ name: 'Strict' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.updateHeader({
          id: recipeId,
          // Use a structural cast — the type rejects these, the runtime check
          // confirms the boundary refuses them too.
          patch: { isBase: true } as unknown as Parameters<
            typeof caller.recipes.updateHeader
          >[0]['patch'],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
  });

  describe('replaceIngredients', () => {
    it('replaces the full set in order', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const garlic = await insertIngredient({ name: 'Garlic', isPlant: true });
      await insertRecipeIngredient(recipeId, onion, { quantity: '50' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.replaceIngredients({
        recipeId,
        lines: [
          {
            ingredientId: garlic,
            quantity: '10',
            unitId: unitG,
            prepTypeId: null,
            isOptional: false,
          },
          {
            ingredientId: onion,
            quantity: '200',
            unitId: unitG,
            prepTypeId: prepDiced,
            isOptional: false,
          },
        ],
      });
      expect(result).toEqual({ recipeId, count: 2 });

      const rows = await db
        .select({
          ingredientId: recipeIngredients.ingredientId,
          quantity: recipeIngredients.quantity,
          prepTypeId: recipeIngredients.prepTypeId,
        })
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId))
        .orderBy(asc(recipeIngredients.id));
      expect(rows).toEqual([
        { ingredientId: garlic, quantity: '10.000', prepTypeId: null },
        { ingredientId: onion, quantity: '200.000', prepTypeId: prepDiced },
      ]);
    });

    it('persists the optional flag per line', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const chilli = await insertIngredient({ name: 'Chilli', isPlant: true });

      const caller = createCaller(makeContext());
      await caller.recipes.replaceIngredients({
        recipeId,
        lines: [
          {
            ingredientId: onion,
            quantity: '200',
            unitId: unitG,
            prepTypeId: null,
            isOptional: false,
          },
          {
            ingredientId: chilli,
            quantity: '5',
            unitId: unitG,
            prepTypeId: null,
            isOptional: true,
          },
        ],
      });

      const rows = await db
        .select({
          ingredientId: recipeIngredients.ingredientId,
          isOptional: recipeIngredients.isOptional,
        })
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId))
        .orderBy(asc(recipeIngredients.id));
      expect(rows).toEqual([
        { ingredientId: onion, isOptional: false },
        { ingredientId: chilli, isOptional: true },
      ]);
    });

    it('allows the same ingredient twice with different prep types', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceIngredients({
        recipeId,
        lines: [
          {
            ingredientId: onion,
            quantity: '100',
            unitId: unitG,
            prepTypeId: prepChopped,
            isOptional: false,
          },
          {
            ingredientId: onion,
            quantity: '50',
            unitId: unitG,
            prepTypeId: prepDiced,
            isOptional: false,
          },
        ],
      });
      const rows = await db
        .select()
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId));
      expect(rows).toHaveLength(2);
    });

    it('rejects unit mismatch with BAD_REQUEST + domain code', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      const piecesUnit = await db
        .select({ id: unitsOfMeasurement.id })
        .from(unitsOfMeasurement)
        .where(eq(unitsOfMeasurement.name, 'piece'));
      const pieceId = piecesUnit[0]?.id;
      if (!pieceId) throw new Error('piece unit not seeded');

      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceIngredients({
          recipeId,
          lines: [
            {
              ingredientId: onion,
              quantity: '1',
              unitId: pieceId,
              prepTypeId: null,
              isOptional: false,
            },
          ],
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' },
      });
    });

    it('rejects an ingredient from another household', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const inserted = await db
        .insert(ingredients)
        .values({
          householdId: OTHER_HOUSEHOLD_ID,
          name: 'Outsider',
          categoryId,
          defaultUnitId: unitG,
          isPlant: false,
        })
        .returning({ id: ingredients.id });
      const outsiderId = inserted[0]?.id;
      if (!outsiderId) throw new Error('outsider seed failed');

      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceIngredients({
          recipeId,
          lines: [
            {
              ingredientId: outsiderId,
              quantity: '1',
              unitId: unitG,
              prepTypeId: null,
              isOptional: false,
            },
          ],
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_INGREDIENT_NOT_FOUND' },
      });
    });

    it('rolls back when the insert phase fails', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      await insertRecipeIngredient(recipeId, onion, { quantity: '111' });

      const caller = createCaller(makeContext());

      // The pre-flight validation guards the ingredient FK, so to simulate
      // an in-transaction failure we use a non-existent `prepTypeId`. The
      // FK fires inside the INSERT (after the DELETE) — a successful rollback
      // means the original `111` row survives.
      await expect(
        caller.recipes.replaceIngredients({
          recipeId,
          lines: [
            {
              ingredientId: onion,
              quantity: '999',
              unitId: unitG,
              prepTypeId: 99999,
              isOptional: false,
            },
          ],
        }),
      ).rejects.toBeDefined();

      const rows = await db
        .select({ quantity: recipeIngredients.quantity })
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId));
      expect(rows).toEqual([{ quantity: '111.000' }]);
    });

    it('clears all lines when an empty array is supplied', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const onion = await insertIngredient({ name: 'Onion', isPlant: true });
      await insertRecipeIngredient(recipeId, onion);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.replaceIngredients({
        recipeId,
        lines: [],
      });
      expect(result.count).toBe(0);

      const rows = await db
        .select()
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId));
      expect(rows).toHaveLength(0);
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const otherId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceIngredients({
          recipeId: otherId,
          lines: [],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('replaceMethod', () => {
    it('replaces steps in order and renumbers from 1', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      await db.insert(recipeMethod).values({
        recipeId,
        stepNumber: 1,
        instruction: 'old step',
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          {
            instruction: 'first new step',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
          {
            instruction: 'second new step',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
          {
            instruction: 'third new step',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
        ],
      });
      expect(result).toEqual({ recipeId, count: 3 });

      const rows = await db
        .select({
          stepNumber: recipeMethod.stepNumber,
          instruction: recipeMethod.instruction,
        })
        .from(recipeMethod)
        .where(eq(recipeMethod.recipeId, recipeId))
        .orderBy(asc(recipeMethod.stepNumber));
      expect(rows).toEqual([
        { stepNumber: 1, instruction: 'first new step' },
        { stepNumber: 2, instruction: 'second new step' },
        { stepNumber: 3, instruction: 'third new step' },
      ]);
    });

    it('clears all steps when an empty array is supplied', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      await db.insert(recipeMethod).values({
        recipeId,
        stepNumber: 1,
        instruction: 'old step',
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.replaceMethod({
        recipeId,
        steps: [],
      });
      expect(result.count).toBe(0);

      const rows = await db
        .select()
        .from(recipeMethod)
        .where(eq(recipeMethod.recipeId, recipeId));
      expect(rows).toHaveLength(0);
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const otherId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceMethod({ recipeId: otherId, steps: [] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects empty instruction text at the boundary', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            {
              instruction: '   ',
              safetyNote: null,
              tip: null,
              prepAhead: null,
              ingredients: [],
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('persists safety notes and tips, trimmed, and returns them from get', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          {
            instruction: 'Add the chicken to the hot oil',
            safetyNote: '  Oil will spit — lay it away from you  ',
            tip: 'Pat it dry first',
            prepAhead: null,
            ingredients: [],
          },
          {
            instruction: 'Simmer',
            safetyNote: null,
            tip: 'Lid on',
            prepAhead: null,
            ingredients: [],
          },
          {
            instruction: 'Serve',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(
        result.method.map(({ instruction, safetyNote, tip }) => ({
          instruction,
          safetyNote,
          tip,
        })),
      ).toEqual([
        {
          instruction: 'Add the chicken to the hot oil',
          safetyNote: 'Oil will spit — lay it away from you',
          tip: 'Pat it dry first',
        },
        { instruction: 'Simmer', safetyNote: null, tip: 'Lid on' },
        { instruction: 'Serve', safetyNote: null, tip: null },
      ]);
    });

    it('drops previous notes when the method is replaced', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      await db.insert(recipeMethod).values({
        recipeId,
        stepNumber: 1,
        instruction: 'old step',
        safetyNote: 'old warning',
        tip: 'old tip',
      });

      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          {
            instruction: 'new step',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
        ],
      });

      const rows = await db
        .select({ safetyNote: recipeMethod.safetyNote, tip: recipeMethod.tip })
        .from(recipeMethod)
        .where(eq(recipeMethod.recipeId, recipeId));
      expect(rows).toEqual([{ safetyNote: null, tip: null }]);
    });

    it('rejects a blank note rather than storing it', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            {
              instruction: 'Stir',
              safetyNote: '   ',
              tip: null,
              prepAhead: null,
              ingredients: [],
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects a note over the length cap', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            {
              instruction: 'Stir',
              safetyNote: null,
              tip: 'x'.repeat(RECIPE_STEP_NOTE_MAX_LENGTH + 1),
              prepAhead: null,
              ingredients: [],
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('persists prep-ahead marks and returns them from get', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          {
            instruction: 'Marinate overnight',
            safetyNote: null,
            tip: null,
            prepAhead: 'required',
            ingredients: [],
          },
          {
            instruction: 'Make the sauce',
            safetyNote: null,
            tip: null,
            prepAhead: 'optional',
            ingredients: [],
          },
          {
            instruction: 'Grill',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method.map((step) => step.prepAhead)).toEqual([
        'required',
        'optional',
        null,
      ]);
    });

    it('keeps a prep-ahead mark attached to its step when steps are reordered', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          {
            instruction: 'Grill',
            safetyNote: null,
            tip: null,
            prepAhead: null,
            ingredients: [],
          },
          {
            instruction: 'Marinate overnight',
            safetyNote: null,
            tip: null,
            prepAhead: 'required',
            ingredients: [],
          },
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(
        result.method.map(({ stepNumber, instruction, prepAhead }) => ({
          stepNumber,
          instruction,
          prepAhead,
        })),
      ).toEqual([
        { stepNumber: 1, instruction: 'Grill', prepAhead: null },
        {
          stepNumber: 2,
          instruction: 'Marinate overnight',
          prepAhead: 'required',
        },
      ]);
    });

    it('rejects an unknown prep-ahead value at the boundary', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            {
              instruction: 'Stir',
              safetyNote: null,
              tip: null,
              prepAhead: 'someday' as 'optional',
              ingredients: [],
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
  });

  describe('step ingredients', () => {
    function step(
      instruction: string,
      ingredients: { ingredientId: number; quantity: string | null }[] = [],
    ) {
      return {
        instruction,
        safetyNote: null,
        tip: null,
        prepAhead: null,
        ingredients,
      };
    }

    it('saves step links with optional amounts and returns them from get', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      const carrotId = await insertIngredient({ name: 'Carrot' });
      await insertRecipeIngredient(recipeId, butterId, { quantity: '100' });
      await insertRecipeIngredient(recipeId, carrotId, { quantity: '300' });

      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Melt half the butter.', [
            { ingredientId: butterId, quantity: '50' },
          ]),
          step('Toss the carrots in the rest.', [
            { ingredientId: carrotId, quantity: null },
            { ingredientId: butterId, quantity: null },
          ]),
          step('Serve.'),
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method.map((s) => s.ingredients)).toEqual([
        [{ ingredientId: butterId, quantity: '50.000' }],
        [
          { ingredientId: butterId, quantity: null },
          { ingredientId: carrotId, quantity: null },
        ],
        [],
      ]);
    });

    it('replaces the links along with the steps', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      await insertRecipeIngredient(recipeId, butterId);
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Melt the butter.', [
            { ingredientId: butterId, quantity: null },
          ]),
        ],
      });

      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Stir.'),
          step('Melt the butter.', [
            { ingredientId: butterId, quantity: '20' },
          ]),
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method.map((s) => s.ingredients)).toEqual([
        [],
        [{ ingredientId: butterId, quantity: '20.000' }],
      ]);
      expect(await db.select().from(recipeMethodIngredients)).toHaveLength(1);
    });

    it('keeps links when ingredients are saved, but drops links to a removed ingredient', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      const carrotId = await insertIngredient({ name: 'Carrot' });
      await insertRecipeIngredient(recipeId, butterId);
      await insertRecipeIngredient(recipeId, carrotId);
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Toss the carrots in butter.', [
            { ingredientId: butterId, quantity: '40' },
            { ingredientId: carrotId, quantity: null },
          ]),
        ],
      });

      await caller.recipes.replaceIngredients({
        recipeId,
        lines: [
          {
            ingredientId: butterId,
            quantity: '60',
            unitId: unitG,
            prepTypeId: null,
            isOptional: false,
          },
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method[0]?.ingredients).toEqual([
        { ingredientId: butterId, quantity: '40.000' },
      ]);

      await caller.recipes.replaceIngredients({ recipeId, lines: [] });
      const emptied = await caller.recipes.get({ id: recipeId });
      expect(emptied.method[0]?.ingredients).toEqual([]);
    });

    it('does not block an ingredient save that drops the total below the step amounts', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      await insertRecipeIngredient(recipeId, butterId, { quantity: '100' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Melt the butter.', [
            { ingredientId: butterId, quantity: '80' },
          ]),
        ],
      });

      await expect(
        caller.recipes.replaceIngredients({
          recipeId,
          lines: [
            {
              ingredientId: butterId,
              quantity: '50',
              unitId: unitG,
              prepTypeId: null,
              isOptional: false,
            },
          ],
        }),
      ).resolves.toMatchObject({ count: 1 });
    });

    it('rejects stated amounts that add up to more than the recipe total', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      // Two lines of the same ingredient pool into one 100 g total.
      await insertRecipeIngredient(recipeId, butterId, { quantity: '60' });
      await insertRecipeIngredient(recipeId, butterId, { quantity: '40' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            step('Melt some butter.', [
              { ingredientId: butterId, quantity: '70' },
            ]),
            step('Add more butter.', [
              { ingredientId: butterId, quantity: '30.001' },
            ]),
          ],
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: {
          code: 'RECIPE_STEP_AMOUNT_EXCEEDS_TOTAL',
          ingredientId: butterId,
        },
      });

      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            step('Melt some butter.', [
              { ingredientId: butterId, quantity: '70' },
            ]),
            step('Add more butter.', [
              { ingredientId: butterId, quantity: '30' },
            ]),
          ],
        }),
      ).resolves.toMatchObject({ count: 2 });
    });

    it('accepts a link, with an amount, to an ingredient not yet in the saved lines', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const garlicId = await insertIngredient({ name: 'Garlic' });
      const caller = createCaller(makeContext());

      await caller.recipes.replaceMethod({
        recipeId,
        steps: [
          step('Add the garlic.', [{ ingredientId: garlicId, quantity: '2' }]),
        ],
      });

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method[0]?.ingredients).toEqual([
        { ingredientId: garlicId, quantity: '2.000' },
      ]);
    });

    it("rejects another household's ingredient", async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const [foreign] = await db
        .insert(ingredients)
        .values({
          householdId: OTHER_HOUSEHOLD_ID,
          name: 'Foreign butter',
          categoryId,
          defaultUnitId: unitG,
        })
        .returning({ id: ingredients.id });
      if (!foreign) throw new Error('ingredient insert failed');
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            step('Melt it.', [{ ingredientId: foreign.id, quantity: null }]),
          ],
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_INGREDIENT_NOT_FOUND' },
      });
    });

    it('rejects the same ingredient twice on one step, and a zero amount', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      await insertRecipeIngredient(recipeId, butterId);
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            step('Melt it.', [
              { ingredientId: butterId, quantity: null },
              { ingredientId: butterId, quantity: '10' },
            ]),
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.replaceMethod({
          recipeId,
          steps: [
            step('Melt it.', [{ ingredientId: butterId, quantity: '0' }]),
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rolls back steps and links together when the link insert fails', async () => {
      const recipeId = await insertRecipe({ name: 'Buttered veg' });
      const butterId = await insertIngredient({ name: 'Butter' });
      await insertRecipeIngredient(recipeId, butterId);
      const caller = createCaller(makeContext());
      await caller.recipes.replaceMethod({
        recipeId,
        steps: [step('Keep me.', [{ ingredientId: butterId, quantity: null }])],
      });

      // A NOT VALID check leaves the existing link alone but rejects every new
      // one, so the failure lands after both DELETEs inside the transaction.
      await db.execute(
        sql`alter table recipe_method_ingredients add constraint block_new_links check (ingredient_id < 0) not valid`,
      );
      try {
        await expect(
          caller.recipes.replaceMethod({
            recipeId,
            steps: [
              step('Replace me.', [{ ingredientId: butterId, quantity: null }]),
            ],
          }),
        ).rejects.toBeDefined();
      } finally {
        await db.execute(
          sql`alter table recipe_method_ingredients drop constraint block_new_links`,
        );
      }

      const result = await caller.recipes.get({ id: recipeId });
      expect(result.method).toMatchObject([
        {
          instruction: 'Keep me.',
          ingredients: [{ ingredientId: butterId, quantity: null }],
        },
      ]);
    });
  });

  describe('softDelete and restore', () => {
    it('soft-deletes and restores a recipe', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());

      const deleted = await caller.recipes.softDelete({ id: recipeId });
      expect(deleted).toEqual({ id: recipeId, isDeleted: true });

      const restored = await caller.recipes.restore({ id: recipeId });
      expect(restored).toEqual({ id: recipeId, isDeleted: false });
    });

    it('softDelete is idempotent', async () => {
      const recipeId = await insertRecipe({ name: 'Demo', isDeleted: true });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.softDelete({ id: recipeId });
      expect(result).toEqual({ id: recipeId, isDeleted: true });
    });

    it('soft-deleted recipe is still returned by get (historical render)', async () => {
      const recipeId = await insertRecipe({ name: 'Demo' });
      const caller = createCaller(makeContext());
      await caller.recipes.softDelete({ id: recipeId });
      const fetched = await caller.recipes.get({ id: recipeId });
      expect(fetched.isDeleted).toBe(true);
    });

    it('soft-deleted recipe is hidden from list by default', async () => {
      const recipeId = await insertRecipe({ name: 'Hidden' });
      const caller = createCaller(makeContext());
      await caller.recipes.softDelete({ id: recipeId });

      const listed = await caller.recipes.list();
      expect(listed.items.find((r) => r.id === recipeId)).toBeUndefined();

      const withDeleted = await caller.recipes.list({ includeDeleted: true });
      expect(withDeleted.items.find((r) => r.id === recipeId)).toBeDefined();
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const otherId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.softDelete({ id: otherId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        caller.recipes.restore({ id: otherId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('setServingVariationFields', () => {
    it('marks a recipe as a base', async () => {
      const recipeId = await insertRecipe({ name: 'Stock' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.setServingVariationFields({
        id: recipeId,
        isBase: true,
      });
      expect(result.isBase).toBe(true);
      const rows = await db
        .select({ isBase: recipes.isBase })
        .from(recipes)
        .where(eq(recipes.id, recipeId));
      expect(rows[0]?.isBase).toBe(true);
    });

    it('rejects isBase=true with a non-null baseRecipeId', async () => {
      const base = await insertRecipe({ name: 'Beans', isBase: true });
      const child = await insertRecipe({
        name: 'Chilli',
        baseRecipeId: base,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({ id: child, isBase: true }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_BASE_XOR_VIOLATION' },
      });
    });

    it('points a recipe at a base', async () => {
      const base = await insertRecipe({ name: 'Beans', isBase: true });
      const child = await insertRecipe({ name: 'Chilli' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.setServingVariationFields({
        id: child,
        baseRecipeId: base,
      });
      expect(result.baseRecipeId).toBe(base);
    });

    it('rejects pointing at a non-base recipe', async () => {
      const notBase = await insertRecipe({ name: 'Regular' });
      const child = await insertRecipe({ name: 'Child' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({
          id: child,
          baseRecipeId: notBase,
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_BASE_NOT_PICKABLE' },
      });
    });

    it('rejects pointing at a soft-deleted base', async () => {
      const base = await insertRecipe({
        name: 'Beans',
        isBase: true,
        isDeleted: true,
      });
      const child = await insertRecipe({ name: 'Child' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({
          id: child,
          baseRecipeId: base,
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_BASE_NOT_PICKABLE' },
      });
    });

    it('rejects a base from another household as NOT_FOUND', async () => {
      const foreignBase = await insertRecipe({
        name: 'Foreign Base',
        isBase: true,
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const child = await insertRecipe({ name: 'Child' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({
          id: child,
          baseRecipeId: foreignBase,
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RECIPE_BASE_NOT_FOUND' },
      });
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const foreign = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({
          id: foreign,
          isBase: true,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects an empty input at the boundary', async () => {
      const recipeId = await insertRecipe({ name: 'X' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.setServingVariationFields({ id: recipeId }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects without a session', async () => {
      const recipeId = await insertRecipe({ name: 'X' });
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.recipes.setServingVariationFields({
          id: recipeId,
          isBase: true,
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('list with serving-variation picker rules', () => {
    it('filters to bases only when isBase=true', async () => {
      await insertRecipe({ name: 'Beans Base', isBase: true });
      await insertRecipe({ name: 'Regular' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.list({ isBase: true });
      expect(result.items.map((r) => r.name)).toEqual(['Beans Base']);
    });

    it('hides serving variations of soft-deleted bases when includePickerHidden', async () => {
      const liveBase = await insertRecipe({
        name: 'Live Base',
        isBase: true,
      });
      const deadBase = await insertRecipe({
        name: 'Dead Base',
        isBase: true,
        isDeleted: true,
      });
      await insertRecipe({ name: 'Child Of Live', baseRecipeId: liveBase });
      await insertRecipe({ name: 'Child Of Dead', baseRecipeId: deadBase });
      await insertRecipe({ name: 'Plain' });

      const caller = createCaller(makeContext());
      const visible = await caller.recipes.list({
        includePickerHidden: true,
      });
      const names = visible.items.map((r) => r.name);
      expect(names).toContain('Live Base');
      expect(names).toContain('Child Of Live');
      expect(names).toContain('Plain');
      expect(names).not.toContain('Dead Base');
      expect(names).not.toContain('Child Of Dead');
    });

    it('historical reads (no flag) still include serving variations of deleted bases', async () => {
      const deadBase = await insertRecipe({
        name: 'Dead Base',
        isBase: true,
        isDeleted: true,
      });
      await insertRecipe({ name: 'Child Of Dead', baseRecipeId: deadBase });

      const caller = createCaller(makeContext());
      const includingDeleted = await caller.recipes.list({
        includeDeleted: true,
      });
      const names = includingDeleted.items.map((r) => r.name);
      expect(names).toContain('Dead Base');
      expect(names).toContain('Child Of Dead');
    });
  });

  describe('get with base partner', () => {
    it('returns the base name and isDeleted flag', async () => {
      const base = await insertRecipe({ name: 'Bean Base', isBase: true });
      const child = await insertRecipe({
        name: 'Child Recipe',
        baseRecipeId: base,
      });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: child });
      expect(result.baseRecipeName).toBe('Bean Base');
      expect(result.baseRecipeIsDeleted).toBe(false);
    });

    it('returns null base name when there is no link', async () => {
      const recipeId = await insertRecipe({ name: 'Lonely' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });
      expect(result.baseRecipeName).toBeNull();
      expect(result.baseRecipeIsDeleted).toBeNull();
    });

    it('marks a soft-deleted base as deleted', async () => {
      const base = await insertRecipe({
        name: 'Gone Base',
        isBase: true,
        isDeleted: true,
      });
      const recipeId = await insertRecipe({
        name: 'Self',
        baseRecipeId: base,
      });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.get({ id: recipeId });
      expect(result.baseRecipeName).toBe('Gone Base');
      expect(result.baseRecipeIsDeleted).toBe(true);
    });
  });

  describe('rate', () => {
    it('inserts a rating when none exists', async () => {
      const recipeId = await insertRecipe({ name: 'New rating' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.rate({ recipeId, rating: 4 });

      expect(result).toEqual({ recipeId, rating: 4 });

      const detail = await caller.recipes.get({ id: recipeId });
      expect(detail.yourRating).toBe(4);
      expect(detail.averageRating).toBe(4);
      expect(detail.ratingCount).toBe(1);
    });

    it('upserts the existing row and advances lastUpdatedAt', async () => {
      const recipeId = await insertRecipe({ name: 'Reratable' });
      const caller = createCaller(makeContext());

      await caller.recipes.rate({ recipeId, rating: 2 });
      const firstRow = await db
        .select()
        .from(recipeRatings)
        .where(eq(recipeRatings.recipeId, recipeId));
      expect(firstRow).toHaveLength(1);
      const firstUpdatedAt = firstRow[0]?.lastUpdatedAt;
      if (!firstUpdatedAt) throw new Error('expected lastUpdatedAt');

      await new Promise((resolve) => setTimeout(resolve, 5));
      await caller.recipes.rate({ recipeId, rating: 5 });

      const secondRow = await db
        .select()
        .from(recipeRatings)
        .where(eq(recipeRatings.recipeId, recipeId));
      expect(secondRow).toHaveLength(1);
      expect(secondRow[0]?.rating).toBe(5);
      const secondUpdatedAt = secondRow[0]?.lastUpdatedAt;
      if (!secondUpdatedAt) throw new Error('expected lastUpdatedAt');
      expect(secondUpdatedAt.getTime()).toBeGreaterThan(
        firstUpdatedAt.getTime(),
      );
    });

    it('rejects rating values outside the 1-5 range', async () => {
      const recipeId = await insertRecipe({ name: 'Bounded' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.rate({ recipeId, rating: 0 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.rate({ recipeId, rating: 6 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects with NOT_FOUND for a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.rate({ recipeId, rating: 3 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects without a session', async () => {
      const recipeId = await insertRecipe({ name: 'Auth' });
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.recipes.rate({ recipeId, rating: 3 }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('unrate', () => {
    it("deletes the caller's row and reduces the aggregate", async () => {
      const recipeId = await insertRecipe({ name: 'Clearable' });
      await db.insert(recipeRatings).values([
        { recipeId, userId: USER_ID, rating: 5 },
        { recipeId, userId: OTHER_USER_ID, rating: 1 },
      ]);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.unrate({ recipeId });
      expect(result).toEqual({ recipeId });

      const detail = await caller.recipes.get({ id: recipeId });
      expect(detail.yourRating).toBeNull();
      expect(detail.ratingCount).toBe(1);
      expect(detail.averageRating).toBe(1);
    });

    it('is idempotent when no rating exists', async () => {
      const recipeId = await insertRecipe({ name: 'Already gone' });
      const caller = createCaller(makeContext());
      await expect(caller.recipes.unrate({ recipeId })).resolves.toEqual({
        recipeId,
      });
      await expect(caller.recipes.unrate({ recipeId })).resolves.toEqual({
        recipeId,
      });
    });

    it("leaves another user's rating untouched", async () => {
      const recipeId = await insertRecipe({ name: 'Shared' });
      await db.insert(recipeRatings).values([
        { recipeId, userId: USER_ID, rating: 4 },
        { recipeId, userId: OTHER_USER_ID, rating: 2 },
      ]);

      const caller = createCaller(makeContext());
      await caller.recipes.unrate({ recipeId });

      const remaining = await db
        .select()
        .from(recipeRatings)
        .where(eq(recipeRatings.recipeId, recipeId));
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.userId).toBe(OTHER_USER_ID);
      expect(remaining[0]?.rating).toBe(2);
    });

    it('rejects with NOT_FOUND for a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(caller.recipes.unrate({ recipeId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('list rating aggregate', () => {
    it('returns null average and zero count for unrated recipes', async () => {
      await insertRecipe({ name: 'Unrated' });

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();
      const recipe = result.items[0];
      if (!recipe) throw new Error('expected one item');
      expect(recipe.averageRating).toBeNull();
      expect(recipe.ratingCount).toBe(0);
    });

    it('aggregates ratings across users on each list item', async () => {
      const ratedId = await insertRecipe({ name: 'Rated' });
      await insertRecipe({ name: 'Unrated' });
      await db.insert(recipeRatings).values([
        { recipeId: ratedId, userId: USER_ID, rating: 5 },
        { recipeId: ratedId, userId: OTHER_USER_ID, rating: 3 },
      ]);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.list();
      const rated = result.items.find((r) => r.id === ratedId);
      const unrated = result.items.find((r) => r.id !== ratedId);
      expect(rated?.averageRating).toBe(4);
      expect(rated?.ratingCount).toBe(2);
      expect(unrated?.averageRating).toBeNull();
      expect(unrated?.ratingCount).toBe(0);
    });
  });

  describe('addComment', () => {
    it('inserts a comment authored by the caller and returns the row', async () => {
      const recipeId = await insertRecipe({ name: 'Commented' });
      const caller = createCaller(makeContext());

      const result = await caller.recipes.addComment({
        recipeId,
        comment: 'Use the dutch oven',
      });

      expect(result.recipeId).toBe(recipeId);
      expect(result.userId).toBe(USER_ID);
      expect(result.authorName).toBe('Tester');
      expect(result.comment).toBe('Use the dutch oven');
      expect(result.lastUpdatedAt).toBeNull();

      const stored = await db
        .select()
        .from(recipeComments)
        .where(eq(recipeComments.recipeId, recipeId));
      expect(stored).toHaveLength(1);
      expect(stored[0]?.userId).toBe(USER_ID);
    });

    it('trims whitespace before storing', async () => {
      const recipeId = await insertRecipe({ name: 'Trimmed' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.addComment({
        recipeId,
        comment: '   double the garlic   ',
      });
      expect(result.comment).toBe('double the garlic');
    });

    it('rejects empty / whitespace-only text with BAD_REQUEST', async () => {
      const recipeId = await insertRecipe({ name: 'Empty' });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.addComment({ recipeId, comment: '' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.addComment({ recipeId, comment: '   ' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects text longer than 2000 chars', async () => {
      const recipeId = await insertRecipe({ name: 'Too long' });
      const caller = createCaller(makeContext());
      const overflow = 'a'.repeat(2001);
      await expect(
        caller.recipes.addComment({ recipeId, comment: overflow }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects with NOT_FOUND for a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.addComment({ recipeId, comment: 'hi' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects without a session', async () => {
      const recipeId = await insertRecipe({ name: 'Auth' });
      const caller = createCaller(makeContext({ authenticated: false }));
      await expect(
        caller.recipes.addComment({ recipeId, comment: 'hi' }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('editComment', () => {
    it('updates the text and sets lastUpdatedAt > createdAt', async () => {
      const recipeId = await insertRecipe({ name: 'Editable' });
      const caller = createCaller(makeContext());
      const created = await caller.recipes.addComment({
        recipeId,
        comment: 'first take',
      });
      await new Promise((resolve) => setTimeout(resolve, 5));

      const result = await caller.recipes.editComment({
        id: created.id,
        comment: 'second take',
      });
      expect(result.comment).toBe('second take');
      expect(result.lastUpdatedAt).not.toBeNull();
      if (!result.lastUpdatedAt) throw new Error('expected lastUpdatedAt');
      expect(new Date(result.lastUpdatedAt).getTime()).toBeGreaterThan(
        new Date(created.createdAt).getTime(),
      );
    });

    it('rejects FORBIDDEN when caller is not the author', async () => {
      const recipeId = await insertRecipe({ name: 'Theirs' });
      const authorCaller = createCaller(makeContext());
      const created = await authorCaller.recipes.addComment({
        recipeId,
        comment: 'mine',
      });
      const otherCaller = createCaller(makeContext({ userId: OTHER_USER_ID }));
      await expect(
        otherCaller.recipes.editComment({
          id: created.id,
          comment: 'hijacked',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('rejects NOT_FOUND for a non-existent comment', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.editComment({ id: 9999, comment: 'lost' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects NOT_FOUND when comment is on a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const inserted = await db
        .insert(recipeComments)
        .values({ recipeId, userId: USER_ID, comment: 'theirs' })
        .returning({ id: recipeComments.id });
      const id = inserted[0]?.id;
      if (!id) throw new Error('insert failed');
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.editComment({ id, comment: 'no' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('validates: empty + max-length', async () => {
      const recipeId = await insertRecipe({ name: 'Validate' });
      const caller = createCaller(makeContext());
      const created = await caller.recipes.addComment({
        recipeId,
        comment: 'ok',
      });
      await expect(
        caller.recipes.editComment({ id: created.id, comment: '' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.editComment({
          id: created.id,
          comment: 'a'.repeat(2001),
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
  });

  describe('deleteComment', () => {
    it('hard-deletes the row when caller is the author', async () => {
      const recipeId = await insertRecipe({ name: 'Trash' });
      const caller = createCaller(makeContext());
      const created = await caller.recipes.addComment({
        recipeId,
        comment: 'gone',
      });
      const result = await caller.recipes.deleteComment({ id: created.id });
      expect(result).toEqual({ id: created.id });
      const remaining = await db
        .select()
        .from(recipeComments)
        .where(eq(recipeComments.id, created.id));
      expect(remaining).toHaveLength(0);
    });

    it('rejects FORBIDDEN for non-author', async () => {
      const recipeId = await insertRecipe({ name: 'Keep' });
      const authorCaller = createCaller(makeContext());
      const created = await authorCaller.recipes.addComment({
        recipeId,
        comment: 'mine',
      });
      const otherCaller = createCaller(makeContext({ userId: OTHER_USER_ID }));
      await expect(
        otherCaller.recipes.deleteComment({ id: created.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('rejects NOT_FOUND for a non-existent comment', async () => {
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.deleteComment({ id: 9999 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('listComments', () => {
    it('returns rows newest-first with author display name', async () => {
      const recipeId = await insertRecipe({ name: 'Threaded' });
      await db.insert(recipeComments).values([
        {
          recipeId,
          userId: USER_ID,
          comment: 'first',
          createdAt: new Date(Date.now() - 60_000),
        },
        {
          recipeId,
          userId: OTHER_USER_ID,
          comment: 'second',
          createdAt: new Date(Date.now() - 30_000),
        },
        {
          recipeId,
          userId: USER_ID,
          comment: 'third',
          createdAt: new Date(),
        },
      ]);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.listComments({ recipeId });
      expect(result.items.map((r) => r.comment)).toEqual([
        'third',
        'second',
        'first',
      ]);
      expect(result.items[0]?.authorName).toBe('Recipe Tester');
      expect(result.items[1]?.authorName).toBe('Other Tester');
    });

    it('returns authorName: null for tombstoned authors', async () => {
      const recipeId = await insertRecipe({ name: 'Ghost' });
      await db.insert(recipeComments).values({
        recipeId,
        userId: null,
        comment: 'orphaned',
      });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.listComments({ recipeId });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.userId).toBeNull();
      expect(result.items[0]?.authorName).toBeNull();
    });

    it('rejects NOT_FOUND for a recipe in another household', async () => {
      const recipeId = await insertRecipe({
        name: 'Foreign',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.listComments({ recipeId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('returns an empty list for a recipe with no comments', async () => {
      const recipeId = await insertRecipe({ name: 'Silent' });
      const caller = createCaller(makeContext());
      const result = await caller.recipes.listComments({ recipeId });
      expect(result.items).toEqual([]);
    });
  });

  describe('addRelated', () => {
    it('links two recipes regardless of input order, stored as (min, max)', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const high = Math.max(a, b);
      const low = Math.min(a, b);

      const caller = createCaller(makeContext());
      const result = await caller.recipes.addRelated({
        recipeId: high,
        otherRecipeId: low,
      });

      expect(result).toEqual({ recipeId: high, otherRecipeId: low });
      const rows = await db.select().from(relatedRecipes);
      expect(rows).toEqual([{ recipeOneId: low, recipeTwoId: high }]);
    });

    it('surfaces the link from either anchor via listRelated', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({ recipeId: a, otherRecipeId: b });

      const fromA = await caller.recipes.listRelated({ recipeId: a });
      const fromB = await caller.recipes.listRelated({ recipeId: b });

      expect(fromA.items.map((r) => r.id)).toEqual([b]);
      expect(fromB.items.map((r) => r.id)).toEqual([a]);
    });

    it('rejects a self-link with RELATED_RECIPE_SELF_LINK', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.addRelated({ recipeId: a, otherRecipeId: a }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_SELF_LINK' },
      });
    });

    it('rejects a duplicate pair regardless of input order', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({ recipeId: a, otherRecipeId: b });

      await expect(
        caller.recipes.addRelated({ recipeId: b, otherRecipeId: a }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'RELATED_RECIPE_DUPLICATE' },
      });
    });

    it('rejects linking to a recipe in a different household', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const stranger = await insertRecipe({
        name: 'Stranger',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.addRelated({ recipeId: a, otherRecipeId: stranger }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_NOT_PICKABLE' },
      });
    });

    it('rejects linking from a recipe in a different household', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const stranger = await insertRecipe({
        name: 'Stranger',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.addRelated({ recipeId: stranger, otherRecipeId: a }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_NOT_PICKABLE' },
      });
    });

    it('rejects linking to a soft-deleted recipe', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const ghost = await insertRecipe({ name: 'Ghost', isDeleted: true });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.addRelated({ recipeId: a, otherRecipeId: ghost }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_NOT_PICKABLE' },
      });
    });

    it('rejects linking from a soft-deleted anchor', async () => {
      const ghost = await insertRecipe({ name: 'Ghost', isDeleted: true });
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.addRelated({ recipeId: ghost, otherRecipeId: a }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_NOT_PICKABLE' },
      });
    });

    it('rejects unauthenticated callers', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const caller = createCaller(makeContext({ authenticated: false }));

      await expect(
        caller.recipes.addRelated({ recipeId: a, otherRecipeId: b }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });
  });

  describe('removeRelated', () => {
    it('deletes the row regardless of which side is passed as anchor', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({ recipeId: a, otherRecipeId: b });

      await caller.recipes.removeRelated({ recipeId: b, otherRecipeId: a });

      const rows = await db.select().from(relatedRecipes);
      expect(rows).toEqual([]);
    });

    it('is a no-op when no link exists', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const b = await insertRecipe({ name: 'Biryani' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.removeRelated({ recipeId: a, otherRecipeId: b }),
      ).resolves.toEqual({ recipeId: a, otherRecipeId: b });
    });

    it('rejects a cross-household anchor', async () => {
      const stranger = await insertRecipe({
        name: 'Stranger',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.removeRelated({
          recipeId: stranger,
          otherRecipeId: a,
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_NOT_PICKABLE' },
      });
    });

    it('rejects a self-link', async () => {
      const a = await insertRecipe({ name: 'Aloo Gobi' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.removeRelated({ recipeId: a, otherRecipeId: a }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'RELATED_RECIPE_SELF_LINK' },
      });
    });
  });

  describe('listRelated', () => {
    it('returns the other side of every pair ordered by name', async () => {
      const anchor = await insertRecipe({ name: 'Anchor' });
      const zucchini = await insertRecipe({ name: 'Zucchini Bake' });
      const aloo = await insertRecipe({ name: 'Aloo Gobi' });
      const minestrone = await insertRecipe({ name: 'Minestrone' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({
        recipeId: anchor,
        otherRecipeId: zucchini,
      });
      await caller.recipes.addRelated({
        recipeId: anchor,
        otherRecipeId: aloo,
      });
      await caller.recipes.addRelated({
        recipeId: anchor,
        otherRecipeId: minestrone,
      });

      const result = await caller.recipes.listRelated({ recipeId: anchor });

      expect(result.items.map((r) => r.name)).toEqual([
        'Aloo Gobi',
        'Minestrone',
        'Zucchini Bake',
      ]);
    });

    it('hides pairs whose other side is soft-deleted, surfaces them on restore', async () => {
      const anchor = await insertRecipe({ name: 'Anchor' });
      const partner = await insertRecipe({ name: 'Partner' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({
        recipeId: anchor,
        otherRecipeId: partner,
      });

      await caller.recipes.softDelete({ id: partner });
      let result = await caller.recipes.listRelated({ recipeId: anchor });
      expect(result.items).toEqual([]);
      // Row still in the table for historical reads.
      const rows = await db.select().from(relatedRecipes);
      expect(rows).toHaveLength(1);

      await caller.recipes.restore({ id: partner });
      result = await caller.recipes.listRelated({ recipeId: anchor });
      expect(result.items.map((r) => r.id)).toEqual([partner]);
    });

    it('returns an empty list when no pairs exist', async () => {
      const a = await insertRecipe({ name: 'Lonely' });
      const caller = createCaller(makeContext());

      const result = await caller.recipes.listRelated({ recipeId: a });

      expect(result.items).toEqual([]);
    });

    it('rejects a cross-household anchor as NOT_FOUND', async () => {
      const stranger = await insertRecipe({
        name: 'Stranger',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.listRelated({ recipeId: stranger }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('still works for a soft-deleted anchor (historical reads)', async () => {
      const anchor = await insertRecipe({ name: 'Anchor' });
      const partner = await insertRecipe({ name: 'Partner' });
      const caller = createCaller(makeContext());
      await caller.recipes.addRelated({
        recipeId: anchor,
        otherRecipeId: partner,
      });
      await caller.recipes.softDelete({ id: anchor });

      const result = await caller.recipes.listRelated({ recipeId: anchor });

      expect(result.items.map((r) => r.id)).toEqual([partner]);
    });
  });
  describe('tags', () => {
    async function tagNames(recipeId: number): Promise<string[]> {
      const caller = createCaller(makeContext());
      const recipe = await caller.recipes.get({ id: recipeId });
      return recipe.tags.map((tag) => tag.name);
    }

    it('creates unknown tags and returns them sorted by name', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());

      const result = await caller.recipes.replaceTags({
        recipeId,
        names: ['weeknight', 'Freezer-friendly'],
      });

      expect(result.tags.map((tag) => tag.name)).toEqual([
        'Freezer-friendly',
        'weeknight',
      ]);
      const rows = await db
        .select({ householdId: recipeTags.householdId })
        .from(recipeTags);
      expect(rows).toEqual([
        { householdId: CURRENT_HOUSEHOLD_ID },
        { householdId: CURRENT_HOUSEHOLD_ID },
      ]);
    });

    it('reuses an existing tag case-insensitively, keeping the first spelling', async () => {
      const first = await insertRecipe({ name: 'Dal' });
      const second = await insertRecipe({ name: 'Chilli' });
      const caller = createCaller(makeContext());

      const a = await caller.recipes.replaceTags({
        recipeId: first,
        names: ['Weeknight'],
      });
      const b = await caller.recipes.replaceTags({
        recipeId: second,
        names: ['  weeknight  '],
      });

      expect(b.tags).toEqual(a.tags);
      expect(b.tags.map((tag) => tag.name)).toEqual(['Weeknight']);
      expect(await db.select().from(recipeTags)).toHaveLength(1);
    });

    it('collapses inner whitespace and de-duplicates names in one call', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());

      const result = await caller.recipes.replaceTags({
        recipeId,
        names: ['Sunday   roast', 'sunday roast'],
      });

      expect(result.tags.map((tag) => tag.name)).toEqual(['Sunday roast']);
    });

    it('replaces the previous set and clears with an empty array', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceTags({ recipeId, names: ['A', 'B'] });

      await caller.recipes.replaceTags({ recipeId, names: ['B', 'C'] });
      expect(await tagNames(recipeId)).toEqual(['B', 'C']);

      await caller.recipes.replaceTags({ recipeId, names: [] });
      expect(await tagNames(recipeId)).toEqual([]);
    });

    it('rolls back the link delete when the link insert fails', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceTags({ recipeId, names: ['Keep'] });

      // A NOT VALID check leaves the existing row alone but rejects every new
      // link, so the failure lands after the DELETE inside the transaction.
      await db.execute(
        sql`alter table recipe_tag_links add constraint block_new_links check (tag_id < 0) not valid`,
      );
      try {
        await expect(
          caller.recipes.replaceTags({ recipeId, names: ['Other'] }),
        ).rejects.toBeDefined();
      } finally {
        await db.execute(
          sql`alter table recipe_tag_links drop constraint block_new_links`,
        );
      }

      expect(await tagNames(recipeId)).toEqual(['Keep']);
    });

    it('rejects more than the tag limit', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());
      const names = Array.from({ length: 11 }, (_, i) => `tag ${String(i)}`);

      await expect(
        caller.recipes.replaceTags({ recipeId, names }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('rejects a blank or over-long name', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const caller = createCaller(makeContext());

      await expect(
        caller.recipes.replaceTags({ recipeId, names: ['   '] }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.replaceTags({ recipeId, names: ['x'.repeat(41)] }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('returns NOT_FOUND for a recipe in another household', async () => {
      const otherId = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const caller = createCaller(makeContext());
      await expect(
        caller.recipes.replaceTags({ recipeId: otherId, names: ['A'] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('includes tags on list items', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      await insertRecipe({ name: 'Plain' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceTags({ recipeId, names: ['b', 'A'] });

      const result = await caller.recipes.list();

      expect(
        result.items.map((r) => [r.name, r.tags.map((t) => t.name)]),
      ).toEqual([
        ['Dal', ['A', 'b']],
        ['Plain', []],
      ]);
    });

    it('filters the list to recipes carrying every requested tag', async () => {
      const both = await insertRecipe({ name: 'Both' });
      const onlyA = await insertRecipe({ name: 'Only A' });
      await insertRecipe({ name: 'None' });
      const caller = createCaller(makeContext());
      const tagged = await caller.recipes.replaceTags({
        recipeId: both,
        names: ['A', 'B'],
      });
      await caller.recipes.replaceTags({ recipeId: onlyA, names: ['A'] });
      const [tagA, tagB] = tagged.tags;
      if (!tagA || !tagB) throw new Error('expected two tags');

      const justA = await caller.recipes.list({ tagIds: [tagA.id] });
      expect(justA.items.map((r) => r.name)).toEqual(['Both', 'Only A']);

      const aAndB = await caller.recipes.list({ tagIds: [tagA.id, tagB.id] });
      expect(aAndB.items.map((r) => r.name)).toEqual(['Both']);
    });

    it('combines the tag filter with search and the keyset cursor', async () => {
      const ids = await Promise.all(
        ['Apple pie', 'Apple tart', 'Apple crumble', 'Banana bread'].map(
          (name) => insertRecipe({ name }),
        ),
      );
      const caller = createCaller(makeContext());
      let tagId = 0;
      for (const id of ids) {
        const result = await caller.recipes.replaceTags({
          recipeId: id,
          names: ['Pudding'],
        });
        tagId = result.tags[0]?.id ?? 0;
      }

      const first = await caller.recipes.list({
        tagIds: [tagId],
        search: 'apple',
        limit: 2,
      });
      expect(first.items.map((r) => r.name)).toEqual([
        'Apple crumble',
        'Apple pie',
      ]);
      const second = await caller.recipes.list({
        tagIds: [tagId],
        search: 'apple',
        limit: 2,
        cursor: first.nextCursor ?? undefined,
      });
      expect(second.items.map((r) => r.name)).toEqual(['Apple tart']);
      expect(second.nextCursor).toBeNull();
    });

    it('listTags returns only tags on pickable recipes, sorted by name', async () => {
      const live = await insertRecipe({ name: 'Live' });
      const deleted = await insertRecipe({ name: 'Gone' });
      const cleared = await insertRecipe({ name: 'Cleared' });
      const caller = createCaller(makeContext());
      await caller.recipes.replaceTags({
        recipeId: live,
        names: ['weeknight', 'Batch'],
      });
      await caller.recipes.replaceTags({
        recipeId: deleted,
        names: ['Party', 'weeknight'],
      });
      await caller.recipes.replaceTags({ recipeId: cleared, names: ['Old'] });
      await caller.recipes.replaceTags({ recipeId: cleared, names: [] });
      await caller.recipes.softDelete({ id: deleted });

      const tags = await caller.recipes.listTags();

      expect(tags.map((tag) => tag.name)).toEqual(['Batch', 'weeknight']);
    });

    it("listTags ignores another household's tags", async () => {
      const otherRecipe = await insertRecipe({
        name: 'Other',
        householdId: OTHER_HOUSEHOLD_ID,
      });
      const inserted = await db
        .insert(recipeTags)
        .values({ householdId: OTHER_HOUSEHOLD_ID, name: 'Theirs' })
        .returning({ id: recipeTags.id });
      const tagId = inserted[0]?.id;
      if (tagId === undefined) throw new Error('tag insert failed');
      await db.insert(recipeTagLinks).values({ recipeId: otherRecipe, tagId });

      const caller = createCaller(makeContext());
      expect(await caller.recipes.listTags()).toEqual([]);
    });
  });

  describe('filters', () => {
    async function insertSource(
      name: string,
      householdId: string = CURRENT_HOUSEHOLD_ID,
    ): Promise<number> {
      const inserted = await db
        .insert(recipeSources)
        .values({ householdId, name })
        .returning({ id: recipeSources.id });
      const row = inserted[0];
      if (!row) throw new Error('source insert failed');
      return row.id;
    }

    async function listNames(
      input: Parameters<ReturnType<typeof createCaller>['recipes']['list']>[0],
    ): Promise<string[]> {
      const caller = createCaller(makeContext());
      const result = await caller.recipes.list(input);
      return result.items.map((recipe) => recipe.name);
    }

    it('filters by source, matching any listed source', async () => {
      const mob = await insertSource('Mob Kitchen');
      const bbc = await insertSource('BBC Good Food');
      const ottolenghi = await insertSource('Ottolenghi');
      await insertRecipe({ name: 'Mob dal', sourceId: mob });
      await insertRecipe({ name: 'BBC chilli', sourceId: bbc });
      await insertRecipe({ name: 'Ottolenghi salad', sourceId: ottolenghi });
      await insertRecipe({ name: 'Family stew' });

      expect(await listNames({ sourceIds: [mob] })).toEqual(['Mob dal']);
      expect(await listNames({ sourceIds: [mob, bbc, mob] })).toEqual([
        'BBC chilli',
        'Mob dal',
      ]);
    });

    it('matches nothing for a source from another household', async () => {
      const theirs = await insertSource('Theirs', OTHER_HOUSEHOLD_ID);
      await insertRecipe({ name: 'Ours' });
      await insertRecipe({
        name: 'Their recipe',
        householdId: OTHER_HOUSEHOLD_ID,
        sourceId: theirs,
      });

      expect(await listNames({ sourceIds: [theirs] })).toEqual([]);
    });

    it('filters by maximum active and total time, inclusive, leaving out untimed recipes', async () => {
      await insertRecipe({
        name: 'Quick',
        activeTimeMins: 10,
        totalTimeMins: 20,
      });
      await insertRecipe({
        name: 'Medium',
        activeTimeMins: 20,
        totalTimeMins: 45,
      });
      await insertRecipe({
        name: 'Slow',
        activeTimeMins: 30,
        totalTimeMins: 120,
      });
      await insertRecipe({ name: 'Active only', activeTimeMins: 15 });
      await insertRecipe({ name: 'Untimed' });

      expect(await listNames({ maxTotalTimeMins: 45 })).toEqual([
        'Medium',
        'Quick',
      ]);
      expect(await listNames({ maxActiveTimeMins: 15 })).toEqual([
        'Active only',
        'Quick',
      ]);
      expect(
        await listNames({ maxTotalTimeMins: 45, maxActiveTimeMins: 15 }),
      ).toEqual(['Quick']);
    });

    it('filters to recipes using every listed ingredient, optional lines included', async () => {
      const chicken = await insertIngredient({ name: 'Chicken' });
      const leek = await insertIngredient({ name: 'Leek', isPlant: true });
      const rice = await insertIngredient({ name: 'Rice', isPlant: true });
      const pie = await insertRecipe({ name: 'Chicken and leek pie' });
      await insertRecipeIngredient(pie, chicken);
      await insertRecipeIngredient(pie, leek, { isOptional: true });
      const roast = await insertRecipe({ name: 'Roast chicken' });
      await insertRecipeIngredient(roast, chicken, { prepTypeId: prepChopped });
      await insertRecipeIngredient(roast, chicken, { prepTypeId: prepDiced });
      const risotto = await insertRecipe({ name: 'Risotto' });
      await insertRecipeIngredient(risotto, rice);

      expect(await listNames({ ingredientIds: [chicken] })).toEqual([
        'Chicken and leek pie',
        'Roast chicken',
      ]);
      expect(await listNames({ ingredientIds: [chicken, leek] })).toEqual([
        'Chicken and leek pie',
      ]);
      expect(await listNames({ ingredientIds: [leek, rice] })).toEqual([]);
    });

    it("matches a serving variation on its base recipe's ingredients", async () => {
      const chicken = await insertIngredient({ name: 'Chicken' });
      const tortilla = await insertIngredient({ name: 'Tortilla' });
      const base = await insertRecipe({ name: 'Pulled chicken', isBase: true });
      await insertRecipeIngredient(base, chicken);
      const variation = await insertRecipe({
        name: 'Chicken tacos',
        baseRecipeId: base,
      });
      await insertRecipeIngredient(variation, tortilla);
      const wraps = await insertRecipe({ name: 'Veg wraps' });
      await insertRecipeIngredient(wraps, tortilla);

      expect(await listNames({ ingredientIds: [chicken] })).toEqual([
        'Chicken tacos',
        'Pulled chicken',
      ]);
      expect(await listNames({ ingredientIds: [chicken, tortilla] })).toEqual([
        'Chicken tacos',
      ]);
      expect(await listNames({ ingredientIds: [tortilla] })).toEqual([
        'Chicken tacos',
        'Veg wraps',
      ]);
    });

    it('combines every filter with search, tags and the keyset cursor', async () => {
      const mob = await insertSource('Mob Kitchen');
      const apple = await insertIngredient({ name: 'Apple', isPlant: true });
      const caller = createCaller(makeContext());
      const matching = ['Apple pie', 'Apple tart', 'Apple crumble'];
      let tagId = 0;
      for (const name of [...matching, 'Apple strudel', 'Banana bread']) {
        const id = await insertRecipe({
          name,
          sourceId: mob,
          activeTimeMins: 20,
          // The strudel is the one recipe over the time limit.
          totalTimeMins: name === 'Apple strudel' ? 90 : 60,
        });
        await insertRecipeIngredient(id, apple);
        const tagged = await caller.recipes.replaceTags({
          recipeId: id,
          names: ['Pudding'],
        });
        tagId = tagged.tags[0]?.id ?? 0;
      }
      const filters = {
        search: 'apple',
        tagIds: [tagId],
        sourceIds: [mob],
        ingredientIds: [apple],
        maxActiveTimeMins: 30,
        maxTotalTimeMins: 60,
        limit: 2,
      };

      const first = await caller.recipes.list(filters);
      expect(first.items.map((r) => r.name)).toEqual([
        'Apple crumble',
        'Apple pie',
      ]);
      const second = await caller.recipes.list({
        ...filters,
        cursor: first.nextCursor ?? undefined,
      });
      expect(second.items.map((r) => r.name)).toEqual(['Apple tart']);
      expect(second.nextCursor).toBeNull();
    });

    async function score(
      recipeId: number,
      value: number,
      isStale = false,
    ): Promise<void> {
      await db
        .insert(recipeHealthScores)
        .values({ recipeId, score: value, isStale, model: 'test-model' });
    }

    it('filters by minimum health score, inclusive, hiding unscored recipes and counting out-of-date scores', async () => {
      await score(await insertRecipe({ name: 'Six' }), 6);
      await score(await insertRecipe({ name: 'Seven' }), 7);
      await score(await insertRecipe({ name: 'Old nine' }), 9, true);
      await insertRecipe({ name: 'Unscored' });

      expect(await listNames({ minHealthScore: 7 })).toEqual([
        'Old nine',
        'Seven',
      ]);
      expect(await listNames({ minHealthScore: 9 })).toEqual(['Old nine']);
    });

    it('filters a serving variation on its own health score', async () => {
      const base = await insertRecipe({ name: 'Base', isBase: true });
      const low = await insertRecipe({ name: 'Low', baseRecipeId: base });
      const high = await insertRecipe({ name: 'High', baseRecipeId: base });
      await insertRecipe({ name: 'Unscored', baseRecipeId: base });
      await score(base, 8);
      await score(low, 5);
      await score(high, 9);

      expect(await listNames({ minHealthScore: 8 })).toEqual(['Base', 'High']);
      expect(await listNames({ minHealthScore: 9 })).toEqual(['High']);
    });

    it('combines the health score filter with another, search and the keyset cursor', async () => {
      for (const [name, value, totalTimeMins] of [
        ['Apple crumble', 8, 30],
        ['Apple pie', 7, 30],
        ['Apple slow roast', 9, 120],
        ['Apple tart', 7, 30],
        ['Apple turnover', 6, 30],
        ['Banana bread', 9, 30],
      ] as const) {
        await score(await insertRecipe({ name, totalTimeMins }), value);
      }
      const caller = createCaller(makeContext());
      const filters = {
        search: 'apple',
        maxTotalTimeMins: 60,
        minHealthScore: 7 as const,
        limit: 2,
      };

      const first = await caller.recipes.list(filters);
      expect(first.items.map((r) => r.name)).toEqual([
        'Apple crumble',
        'Apple pie',
      ]);
      const second = await caller.recipes.list({
        ...filters,
        cursor: first.nextCursor ?? undefined,
      });
      expect(second.items.map((r) => r.name)).toEqual(['Apple tart']);
      expect(second.nextCursor).toBeNull();
    });

    it('hasHealthScores is true only when a listed recipe has a score', async () => {
      const caller = createCaller(makeContext());
      await insertRecipe({ name: 'Unscored' });
      await score(await insertRecipe({ name: 'Gone', isDeleted: true }), 8);
      await score(
        await insertRecipe({
          name: 'Theirs',
          householdId: OTHER_HOUSEHOLD_ID,
        }),
        8,
      );
      expect(await caller.recipes.hasHealthScores()).toBe(false);

      await score(await insertRecipe({ name: 'Ours' }), 3, true);
      expect(await caller.recipes.hasHealthScores()).toBe(true);
    });

    it('rejects a minimum health score that is not offered', async () => {
      const caller = createCaller(makeContext());
      for (const minHealthScore of [5, 10, 7.5]) {
        await expect(
          caller.recipes.list({ minHealthScore: minHealthScore as 7 }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      }
    });

    it('rejects filter lists over their limits and a time limit below 1', async () => {
      const caller = createCaller(makeContext());
      const ids = (count: number): number[] =>
        Array.from({ length: count }, (_, index) => index + 1);

      await expect(
        caller.recipes.list({ ingredientIds: ids(11) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.list({ sourceIds: ids(21) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.recipes.list({ maxTotalTimeMins: 0 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });

    it('listSources returns only sources on listed recipes, sorted by name', async () => {
      const mob = await insertSource('mob kitchen');
      const bbc = await insertSource('BBC Good Food');
      await insertSource('Unused');
      const gone = await insertSource('Gone');
      const theirs = await insertSource('Theirs', OTHER_HOUSEHOLD_ID);
      await insertRecipe({ name: 'Dal', sourceId: mob });
      await insertRecipe({ name: 'Chilli', sourceId: bbc });
      await insertRecipe({ name: 'Stew', sourceId: bbc });
      await insertRecipe({ name: 'Old', sourceId: gone, isDeleted: true });
      await insertRecipe({
        name: 'Their recipe',
        householdId: OTHER_HOUSEHOLD_ID,
        sourceId: theirs,
      });

      const caller = createCaller(makeContext());
      expect(await caller.recipes.listSources()).toEqual([
        { id: bbc, name: 'BBC Good Food' },
        { id: mob, name: 'mob kitchen' },
      ]);
    });

    it('listIngredients returns ingredients that can match a listed recipe, sorted by name', async () => {
      const onion = await insertIngredient({ name: 'onion', isPlant: true });
      const beef = await insertIngredient({ name: 'Beef' });
      const lamb = await insertIngredient({ name: 'Lamb' });
      const brisket = await insertIngredient({ name: 'Brisket' });
      await insertIngredient({ name: 'Unused' });
      const live = await insertRecipe({ name: 'Chilli' });
      await insertRecipeIngredient(live, onion);
      await insertRecipeIngredient(live, beef);
      const deleted = await insertRecipe({ name: 'Old', isDeleted: true });
      await insertRecipeIngredient(deleted, lamb);
      // A deleted base still shows on the recipes page through its variation,
      // which the filter matches on the base's lines.
      const deletedBase = await insertRecipe({
        name: 'Smoked brisket',
        isBase: true,
      });
      await insertRecipeIngredient(deletedBase, brisket);
      await insertRecipe({ name: 'Brisket buns', baseRecipeId: deletedBase });
      await db
        .update(recipes)
        .set({ isDeleted: true })
        .where(eq(recipes.id, deletedBase));

      const caller = createCaller(makeContext());
      expect(await caller.recipes.listIngredients()).toEqual([
        { id: beef, name: 'Beef' },
        { id: brisket, name: 'Brisket' },
        { id: onion, name: 'onion' },
      ]);
      expect(await listNames({ ingredientIds: [brisket] })).toEqual([
        'Brisket buns',
      ]);
    });
  });

  describe('health scores', () => {
    async function insertHealthScore(
      recipeId: number,
      options: { score?: number; summary?: string } = {},
    ): Promise<void> {
      await db.insert(recipeHealthScores).values({
        recipeId,
        score: options.score ?? 7,
        summary: options.summary ?? null,
        model: 'test-model',
      });
    }

    async function isStale(recipeId: number): Promise<boolean | undefined> {
      const rows = await db
        .select({ isStale: recipeHealthScores.isStale })
        .from(recipeHealthScores)
        .where(eq(recipeHealthScores.recipeId, recipeId));
      return rows[0]?.isStale;
    }

    function step(
      instruction: string,
      overrides: Partial<ReplaceRecipeMethodStepInput> = {},
    ): ReplaceRecipeMethodStepInput {
      return {
        instruction,
        safetyNote: null,
        tip: null,
        prepAhead: null,
        ingredients: [],
        ...overrides,
      };
    }

    it('returns null for a recipe that has not been scored', async () => {
      const recipeId = await insertRecipe({ name: 'Unscored' });
      const caller = createCaller(makeContext());

      const list = await caller.recipes.list();
      expect(list.items.find((i) => i.id === recipeId)?.healthScore).toBeNull();
      const detail = await caller.recipes.get({ id: recipeId });
      expect(detail.healthScore).toBeNull();
    });

    it('returns the score from list and get, with the summary on get', async () => {
      const recipeId = await insertRecipe({ name: 'Scored' });
      await insertHealthScore(recipeId, { score: 8, summary: 'Lots of veg.' });
      const caller = createCaller(makeContext());

      const list = await caller.recipes.list();
      expect(list.items.find((i) => i.id === recipeId)?.healthScore).toEqual({
        score: 8,
        isStale: false,
      });
      const detail = await caller.recipes.get({ id: recipeId });
      expect(detail.healthScore).toMatchObject({
        score: 8,
        isStale: false,
        summary: 'Lots of veg.',
      });
      expect(Number.isNaN(Date.parse(detail.healthScore?.scoredAt ?? ''))).toBe(
        false,
      );
    });

    it('updateHeader marks the score stale for servings or nutrition, not other fields', async () => {
      const renamed = await insertRecipe({ name: 'Renamed' });
      const salted = await insertRecipe({ name: 'Salted' });
      const resized = await insertRecipe({ name: 'Resized' });
      await insertHealthScore(renamed);
      await insertHealthScore(salted);
      await insertHealthScore(resized);
      const caller = createCaller(makeContext());

      await caller.recipes.updateHeader({
        id: renamed,
        patch: { name: 'Renamed again', totalTimeMins: 40 },
      });
      await caller.recipes.updateHeader({
        id: salted,
        patch: { saltPerServing: 1.25 },
      });
      await caller.recipes.updateHeader({
        id: resized,
        patch: { baseServings: 6 },
      });

      expect(await isStale(renamed)).toBe(false);
      expect(await isStale(salted)).toBe(true);
      expect(await isStale(resized)).toBe(true);
    });

    it('updateHeader leaves the score fresh when only the estimated flag changes', async () => {
      const recipeId = await insertRecipe({ name: 'Checked' });
      await insertHealthScore(recipeId);
      const caller = createCaller(makeContext());

      await caller.recipes.updateHeader({
        id: recipeId,
        patch: { nutritionIsEstimated: true },
      });

      expect(await isStale(recipeId)).toBe(false);
    });

    it('replaceIngredients marks the score stale only when the lines change', async () => {
      const recipeId = await insertRecipe({ name: 'Dal' });
      const lentils = await insertIngredient({ name: 'Lentils' });
      await insertRecipeIngredient(recipeId, lentils, { quantity: '200' });
      await insertHealthScore(recipeId);
      const caller = createCaller(makeContext());
      const line = {
        ingredientId: lentils,
        quantity: '200',
        unitId: unitG,
        prepTypeId: null,
        isOptional: false,
      };

      await caller.recipes.replaceIngredients({ recipeId, lines: [line] });
      expect(await isStale(recipeId)).toBe(false);

      await caller.recipes.replaceIngredients({
        recipeId,
        lines: [{ ...line, quantity: '250' }],
      });
      expect(await isStale(recipeId)).toBe(true);
    });

    it('replaceMethod marks the score stale only when the step text changes', async () => {
      const recipeId = await insertRecipe({ name: 'Stir fry' });
      await db
        .insert(recipeMethod)
        .values({ recipeId, stepNumber: 1, instruction: 'Fry the onions.' });
      await insertHealthScore(recipeId);
      const caller = createCaller(makeContext());

      await caller.recipes.replaceMethod({
        recipeId,
        steps: [step('Fry the onions.', { tip: 'Use a wok.' })],
      });
      expect(await isStale(recipeId)).toBe(false);

      await caller.recipes.replaceMethod({
        recipeId,
        steps: [step('Deep-fry the onions.')],
      });
      expect(await isStale(recipeId)).toBe(true);
    });

    it('an edit to a base recipe marks its serving variations stale too', async () => {
      const base = await insertRecipe({ name: 'Chilli base', isBase: true });
      const variation = await insertRecipe({
        name: 'Chilli nachos',
        baseRecipeId: base,
      });
      const unrelated = await insertRecipe({ name: 'Soup' });
      await insertHealthScore(base);
      await insertHealthScore(variation);
      await insertHealthScore(unrelated);
      const caller = createCaller(makeContext());

      await caller.recipes.replaceMethod({
        recipeId: base,
        steps: [step('Brown the mince.')],
      });

      expect(await isStale(base)).toBe(true);
      expect(await isStale(variation)).toBe(true);
      expect(await isStale(unrelated)).toBe(false);
    });

    it('setServingVariationFields marks the score stale when the base changes', async () => {
      const firstBase = await insertRecipe({ name: 'Rice', isBase: true });
      const secondBase = await insertRecipe({ name: 'Noodles', isBase: true });
      const variation = await insertRecipe({
        name: 'Fried',
        baseRecipeId: firstBase,
      });
      const standalone = await insertRecipe({ name: 'Stock' });
      await insertHealthScore(variation);
      await insertHealthScore(standalone);
      const caller = createCaller(makeContext());

      await caller.recipes.setServingVariationFields({
        id: standalone,
        isBase: true,
      });
      await caller.recipes.setServingVariationFields({
        id: variation,
        baseRecipeId: secondBase,
      });

      expect(await isStale(standalone)).toBe(false);
      expect(await isStale(variation)).toBe(true);
    });
  });
});
