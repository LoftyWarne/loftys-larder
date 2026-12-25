import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { StapleState, StorageLocation } from '../../shared/src/index.ts';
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
import {
  mealPlans,
  mealPlanSlotItems,
  mealPlanSlots,
} from '../src/db/schema/meal-plans.ts';
import {
  ingredientCategories,
  mealOccasions,
  preparationTypes,
  unitsOfMeasurement,
} from '../src/db/schema/reference.ts';
import { recipeIngredients, recipes } from '../src/db/schema/recipes.ts';
import { shoppingListItems } from '../src/db/schema/shopping-list.ts';
import { stockItems, stockReservations } from '../src/db/schema/storage.ts';
import {
  addDays,
  formatCivilDate,
  todayInLondon,
} from '../src/lib/date-utils.ts';
import type { AppContext } from '../src/trpc/context.ts';
import { appRouter } from '../src/trpc/router.ts';
import { contextDeps } from './helpers/context-deps.ts';
import { ingredientLines, stapleLines } from './helpers/shopping-lines.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

type Schema = typeof schema;

const USER_ID = 'user-storage-review-1';
const USER_EMAIL = 'storage-review@example.com';

function domainCode(error: unknown): unknown {
  if (!(error instanceof TRPCError)) return undefined;
  return (error.cause as { code?: unknown } | undefined)?.code;
}

async function expectDomainError(
  promise: Promise<unknown>,
  code: string,
): Promise<TRPCError> {
  try {
    await promise;
  } catch (error) {
    expect(domainCode(error)).toBe(code);
    return error as TRPCError;
  }
  throw new Error(`expected ${code}`);
}

describe('the Storage Review', () => {
  let testDb: TestDb | undefined;
  let db!: NodePgDatabase<Schema>;
  let dinnerId!: number;
  let categoryId!: number;
  let gramsId!: number;
  const today = todayInLondon();
  const day = (offset: number): Date => addDays(today, offset);
  const iso = (offset: number): string => formatCivilDate(day(offset));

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
        ${stockReservations},
        ${stockItems},
        ${shoppingListItems},
        ${mealPlanSlots},
        ${mealPlans},
        ${recipeIngredients},
        ${recipes},
        ${ingredients},
        ${ingredientCategories},
        ${unitsOfMeasurement},
        ${preparationTypes},
        ${mealOccasions},
        ${households},
        ${users},
        ${sessions},
        ${accounts},
        ${verifications}
      restart identity cascade
    `);
    await db
      .insert(households)
      .values({ id: CURRENT_HOUSEHOLD_ID, name: "Lofty's Larder" });
    await db.insert(users).values({
      id: USER_ID,
      email: USER_EMAIL,
      name: 'Storage Shopper',
      emailVerified: true,
    });
    const [dinner] = await db
      .insert(mealOccasions)
      .values({ name: 'Dinner' })
      .returning({ id: mealOccasions.id });
    const [category] = await db
      .insert(ingredientCategories)
      .values({ name: 'Fish' })
      .returning({ id: ingredientCategories.id });
    const [grams] = await db
      .insert(unitsOfMeasurement)
      .values({ name: 'g' })
      .returning({ id: unitsOfMeasurement.id });
    if (!dinner || !category || !grams) throw new Error('seed failed');
    dinnerId = dinner.id;
    categoryId = category.id;
    gramsId = grams.id;
  });

  function caller() {
    const context: AppContext = {
      req: {} as AppContext['req'],
      reply: {} as AppContext['reply'],
      reqId: 'rid-test',
      ...contextDeps(),
      db,
      cloudinary: { cloudName: 'c', apiKey: 'k', apiSecret: 's' },
      session: {
        id: 'session-shopping-storage',
        userId: USER_ID,
        token: 'tok',
        expiresAt: new Date(Date.now() + 60_000),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      user: {
        id: USER_ID,
        email: USER_EMAIL,
        name: 'Storage Shopper',
        emailVerified: true,
        image: null,
        themePreference: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
    return appRouter.createCaller(context);
  }

  async function insertIngredient(
    name: string,
    staple?: { state: StapleState; location: StorageLocation },
    category = categoryId,
  ): Promise<number> {
    const [row] = await db
      .insert(ingredients)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        name,
        categoryId: category,
        defaultUnitId: gramsId,
        averageShelfLifeDays: 2,
        stapleState: staple?.state ?? null,
        stapleLocation: staple?.location ?? null,
      })
      .returning({ id: ingredients.id });
    if (!row) throw new Error('ingredient insert failed');
    return row.id;
  }

  // A recipe for 1 serving using `quantity` of the ingredient.
  async function insertRecipe(
    name: string,
    ingredientId: number,
    quantity: string,
  ): Promise<number> {
    const [row] = await db
      .insert(recipes)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        name,
        baseServings: 1,
        addedByUserId: USER_ID,
      })
      .returning({ id: recipes.id });
    if (!row) throw new Error('recipe insert failed');
    await db
      .insert(recipeIngredients)
      .values({ recipeId: row.id, ingredientId, quantity });
    return row.id;
  }

  async function insertPlan(start: number, end: number): Promise<number> {
    const [row] = await db
      .insert(mealPlans)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        createdByUserId: USER_ID,
        startDate: day(start),
        endDate: day(end),
      })
      .returning({ id: mealPlans.id });
    if (!row) throw new Error('plan insert failed');
    return row.id;
  }

  async function insertSlot(
    planId: number,
    offset: number,
    recipeId: number,
  ): Promise<{ slotId: number; itemId: number }> {
    const [slot] = await db
      .insert(mealPlanSlots)
      .values({
        planId,
        date: day(offset),
        occasionId: dinnerId,
        slotType: 'recipe',
      })
      .returning({ id: mealPlanSlots.id });
    if (!slot) throw new Error('slot insert failed');
    const [item] = await db
      .insert(mealPlanSlotItems)
      .values({
        slotId: slot.id,
        recipeId,
        prepared: 1,
        eaten: 1,
        sortOrder: 0,
      })
      .returning({ id: mealPlanSlotItems.id });
    if (!item) throw new Error('slot item insert failed');
    return { slotId: slot.id, itemId: item.id };
  }

  async function insertStock(
    ingredientId: number,
    location: StorageLocation,
    quantity: string,
    options: { addedOn?: number; useBy?: number } = {},
  ): Promise<number> {
    const [row] = await db
      .insert(stockItems)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        location,
        ingredientId,
        quantity,
        addedOn: day(options.addedOn ?? -10),
        useBy: location === 'fridge' ? day(options.useBy ?? 3) : null,
      })
      .returning({ id: stockItems.id });
    if (!row) throw new Error('stock insert failed');
    return row.id;
  }

  async function lineReservations(planId: number, ingredientId: number) {
    return db
      .select({
        stockItemId: stockReservations.stockItemId,
        amount: stockReservations.amount,
        neededOn: stockReservations.neededOn,
      })
      .from(stockReservations)
      .where(
        and(
          eq(stockReservations.planId, planId),
          eq(stockReservations.ingredientId, ingredientId),
        ),
      )
      .orderBy(stockReservations.stockItemId);
  }

  async function stapleState(id: number) {
    const [row] = await db
      .select({ state: ingredients.stapleState })
      .from(ingredients)
      .where(eq(ingredients.id, id));
    return row?.state;
  }

  async function line(planId: number, ingredientId: number) {
    const list = await caller().shopping.getForPlan({ planId });
    return ingredientLines(list).find(
      (entry) => entry.ingredient.id === ingredientId,
    );
  }

  // A dish tomorrow needing 400 g of mince, with none held.
  async function minceScenario() {
    const minceId = await insertIngredient('Mince');
    const recipeId = await insertRecipe('Ragu', minceId, '400');
    const planId = await insertPlan(0, 6);
    const slot = await insertSlot(planId, 2, recipeId);
    return { minceId, recipeId, planId, ...slot };
  }

  async function tick(
    planId: number,
    ingredientId: number,
    isChecked: boolean,
    isMarked?: boolean,
  ) {
    return caller().shopping.toggleChecked({
      planId,
      ingredientId,
      isChecked,
      ...(isMarked !== undefined && { isMarked }),
    });
  }

  function confirmAmount(
    planId: number,
    ingredientId: number,
    quantity: string,
    options: {
      source?: 'marked' | 'extra';
      location?: StorageLocation;
      addedOn?: string;
    } = {},
  ) {
    return caller().shopping.confirmReviewItem({
      planId,
      ingredientId,
      source: options.source ?? 'marked',
      outcome: {
        kind: 'amount',
        location: options.location ?? 'fridge',
        quantity,
        addedOn: options.addedOn ?? iso(0),
      },
    });
  }

  async function stockOf(ingredientId: number) {
    return db
      .select({
        id: stockItems.id,
        location: stockItems.location,
        quantity: stockItems.quantity,
        useBy: stockItems.useBy,
      })
      .from(stockItems)
      .where(eq(stockItems.ingredientId, ingredientId))
      .orderBy(stockItems.id);
  }

  describe('marking', () => {
    it('marks and unmarks a ticked line without moving stock', async () => {
      const { minceId, planId } = await minceScenario();
      await insertStock(minceId, 'freezer', '100');
      await tick(planId, minceId, true);
      expect(await line(planId, minceId)).toMatchObject({ isMarked: false });
      expect(await tick(planId, minceId, true, true)).toMatchObject({
        isMarked: true,
      });
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        isMarked: true,
        addedToStorage: false,
      });
      await tick(planId, minceId, true, false);
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        isMarked: false,
      });
      expect(await stockOf(minceId)).toHaveLength(1);
      expect(await lineReservations(planId, minceId)).toEqual([]);
    });

    it('keeps the mark when a tick says nothing about it', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await tick(planId, minceId, true);
      expect(await line(planId, minceId)).toMatchObject({ isMarked: true });
    });

    it('loses the mark on an untick, even one that asks to keep it', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await tick(planId, minceId, false, true);
      await tick(planId, minceId, true);
      expect(await line(planId, minceId)).toMatchObject({ isMarked: false });
    });

    it('loses the mark when the amount changes', async () => {
      const { minceId, recipeId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await db
        .update(recipeIngredients)
        .set({ quantity: '450' })
        .where(eq(recipeIngredients.recipeId, recipeId));
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: false,
        isMarked: false,
      });
      await expectDomainError(
        confirmAmount(planId, minceId, '500'),
        'SHOPPING_ALREADY_REVIEWED',
      );
    });

    it('never marks a Staple', async () => {
      const oilId = await insertIngredient('Olive oil', {
        state: 'out',
        location: 'pantry',
      });
      const planId = await insertPlan(0, 6);
      expect(await tick(planId, oilId, true, true)).toMatchObject({
        isMarked: false,
      });
      expect(await stapleState(oilId)).toBe('in_stock');
    });
  });

  describe('confirming an amount', () => {
    it('adds what was bought, reserves what the plan needs and keeps the tick', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');

      const [item, ...rest] = await stockOf(minceId);
      expect(rest).toEqual([]);
      expect(item).toMatchObject({ location: 'fridge', quantity: '500.000' });
      // The ingredient's 2-day shelf life.
      expect(item?.useBy && formatCivilDate(item.useBy)).toBe(iso(2));
      expect(await lineReservations(planId, minceId)).toEqual([
        { stockItemId: item?.id, amount: '400.000', neededOn: day(2) },
      ]);
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        isMarked: false,
        addedToStorage: true,
        leftToBuy: '0.000',
      });
    });

    it('adds to what is held, and reserves from what was just added', async () => {
      const { minceId, planId } = await minceScenario();
      await insertStock(minceId, 'freezer', '100');
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500', { location: 'freezer' });
      const items = await stockOf(minceId);
      expect(items.map((item) => item.quantity)).toEqual([
        '100.000',
        '500.000',
      ]);
      expect(await lineReservations(planId, minceId)).toMatchObject([
        { stockItemId: items[1]?.id, amount: '400.000' },
      ]);
    });

    it('reserves only what storage doesn’t already cover', async () => {
      const { minceId, planId } = await minceScenario();
      const held = await insertStock(minceId, 'freezer', '100');
      await caller().shopping.setLineReservations({
        planId,
        ingredientId: minceId,
        choice: { kind: 'all' },
      });
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      expect(await lineReservations(planId, minceId)).toMatchObject([
        { stockItemId: held, amount: '100.000' },
        { amount: '300.000' },
      ]);
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        addedToStorage: true,
      });
    });

    it('can’t be confirmed twice, however the line is ticked', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      await expectDomainError(
        confirmAmount(planId, minceId, '500'),
        'SHOPPING_ALREADY_REVIEWED',
      );
      await tick(planId, minceId, false);
      await tick(planId, minceId, true, true);
      expect(await line(planId, minceId)).toMatchObject({
        isMarked: false,
        addedToStorage: true,
      });
      for (const source of ['marked', 'extra'] as const) {
        await expectDomainError(
          confirmAmount(planId, minceId, '500', { source }),
          'SHOPPING_ALREADY_REVIEWED',
        );
      }
      expect(await stockOf(minceId)).toHaveLength(1);
    });

    it('adds one Stock item when two people confirm at once', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      const results = await Promise.allSettled([
        confirmAmount(planId, minceId, '500'),
        confirmAmount(planId, minceId, '450'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(domainCode(rejected?.reason)).toBe('SHOPPING_ALREADY_REVIEWED');
      expect(await stockOf(minceId)).toHaveLength(1);
    });

    it('unticks the line for the rest when too little was bought', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '300');
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: false,
        isMarked: false,
        addedToStorage: false,
        leftToBuy: '100.000',
      });

      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '100');
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        addedToStorage: true,
        leftToBuy: '0.000',
      });
    });

    it('goes back to buy when the plan needs more', async () => {
      const { minceId, recipeId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      await tick(planId, minceId, false);
      await db
        .update(recipeIngredients)
        .set({ quantity: '600' })
        .where(eq(recipeIngredients.recipeId, recipeId));
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: false,
        addedToStorage: false,
        leftToBuy: '200.000',
      });
    });

    it('goes back to buy when its reserved Stock item is deleted', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      const [item] = await stockOf(minceId);
      await caller().storage.delete({
        id: item?.id ?? 0,
        releaseReservations: true,
      });
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: false,
        addedToStorage: false,
        leftToBuy: '400.000',
      });
    });

    it('stays added once the food is used, and when confirmed after its day', async () => {
      const { minceId, slotId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await db
        .update(mealPlanSlots)
        .set({ date: day(-1) })
        .where(eq(mealPlanSlots.id, slotId));
      await confirmAmount(planId, minceId, '500');
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        addedToStorage: true,
        usedFromStorage: '400.000',
      });
      expect(await stockOf(minceId)).toMatchObject([{ quantity: '100.000' }]);
    });

    it('refuses a future date, a Staple and an unknown ingredient', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await expectDomainError(
        confirmAmount(planId, minceId, '500', { addedOn: iso(1) }),
        'STOCK_ADDED_ON_FUTURE',
      );
      const oilId = await insertIngredient('Olive oil', {
        state: 'out',
        location: 'pantry',
      });
      await expectDomainError(
        confirmAmount(planId, oilId, '1', { source: 'extra' }),
        'STOCK_INGREDIENT_IS_STAPLE',
      );
      await expectDomainError(
        confirmAmount(planId, 9999, '1', { source: 'extra' }),
        'STOCK_TARGET_NOT_FOUND',
      );
      expect(await stockOf(minceId)).toEqual([]);
    });
  });

  describe('lists read while confirming', () => {
    // Forty plans in a row pass the default 5 seconds on a busy machine.
    it('never undo the confirmation', async () => {
      const minceId = await insertIngredient('Mince');
      const recipeId = await insertRecipe('Ragu', minceId, '400');
      const planIds: number[] = [];
      for (let index = 0; index < 40; index += 1) {
        const planId = await insertPlan(0, 6);
        await insertSlot(planId, 2, recipeId);
        await tick(planId, minceId, true, true);
        planIds.push(planId);
      }
      for (const planId of planIds) {
        await Promise.all([
          caller().shopping.getForPlan({ planId }),
          confirmAmount(planId, minceId, '400'),
          caller().shopping.getForPlan({ planId }),
        ]);
        expect(await line(planId, minceId)).toMatchObject({
          isChecked: true,
          addedToStorage: true,
        });
      }
    }, 20_000);

    async function readIsBlocked(): Promise<boolean> {
      const { rows } = await db.execute(sql`
        select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `);
      return rows.length > 0;
    }

    it.each([
      {
        name: 'a confirmation',
        written: { addedToStorage: true, lastCheckedQuantity: '0.000' },
      },
      { name: 'a fresh tick', written: { lastCheckedQuantity: '500.000' } },
      { name: 'a settlement', written: { usedFromStorage: '400.000' } },
    ])('never reset a line over $name they didn’t see', async ({ written }) => {
      const { minceId, recipeId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      // Needing more makes the tick stale, so the read sets out to reset it.
      await db
        .update(recipeIngredients)
        .set({ quantity: '500' })
        .where(eq(recipeIngredients.recipeId, recipeId));
      const row = and(
        eq(shoppingListItems.planId, planId),
        eq(shoppingListItems.ingredientId, minceId),
      );

      let read!: Promise<unknown>;
      await db.transaction(async (tx) => {
        await tx.select().from(shoppingListItems).where(row).for('update');
        read = caller().shopping.getForPlan({ planId });
        await expect.poll(readIsBlocked, { timeout: 5000 }).toBe(true);
        await tx.update(shoppingListItems).set(written).where(row);
      });
      await read;

      const [stored] = await db.select().from(shoppingListItems).where(row);
      expect(stored).toMatchObject({ isChecked: true, ...written });
    });
  });

  describe('confirming as a Staple', () => {
    function confirmStaple(
      planId: number,
      ingredientId: number,
      options: {
        source?: 'marked' | 'extra';
        state?: StapleState;
        deleteStock?: boolean;
      } = {},
    ) {
      return caller().shopping.confirmReviewItem({
        planId,
        ingredientId,
        source: options.source ?? 'marked',
        outcome: {
          kind: 'staple',
          location: 'pantry',
          state: options.state ?? 'in_stock',
          ...(options.deleteStock && { deleteStock: true }),
        },
      });
    }

    async function staple(id: number) {
      const [row] = await db
        .select({
          state: ingredients.stapleState,
          location: ingredients.stapleLocation,
        })
        .from(ingredients)
        .where(eq(ingredients.id, id));
      return row;
    }

    it('makes it a Staple, ticked, with no stock or Reservation', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmStaple(planId, minceId, { state: 'running_low' });
      expect(await staple(minceId)).toEqual({
        state: 'running_low',
        location: 'pantry',
      });
      expect(await stockOf(minceId)).toEqual([]);
      expect(await lineReservations(planId, minceId)).toEqual([]);
      const list = await caller().shopping.getForPlan({ planId });
      expect(stapleLines(list)).toMatchObject([
        { isChecked: true, replacedState: null },
      ]);
      await expectDomainError(
        confirmStaple(planId, minceId),
        'SHOPPING_ALREADY_REVIEWED',
      );
    });

    it('asks before deleting what is held', async () => {
      const { minceId, planId } = await minceScenario();
      await insertStock(minceId, 'freezer', '100');
      await tick(planId, minceId, true, true);
      await expectDomainError(
        confirmStaple(planId, minceId),
        'INGREDIENT_STAPLE_HAS_STOCK',
      );
      expect(await stockOf(minceId)).toHaveLength(1);
      expect(await line(planId, minceId)).toMatchObject({ isMarked: true });

      await confirmStaple(planId, minceId, { deleteStock: true });
      expect(await stockOf(minceId)).toEqual([]);
      expect(await stapleState(minceId)).toBe('in_stock');
    });

    it('ticks a Staple the plan needs, and unticking keeps the chosen state', async () => {
      const oilId = await insertIngredient('Olive oil', {
        state: 'out',
        location: 'pantry',
      });
      const recipeId = await insertRecipe('Salad', oilId, '20');
      const planId = await insertPlan(0, 6);
      await insertSlot(planId, 1, recipeId);
      await confirmStaple(planId, oilId, { source: 'extra' });
      const list = await caller().shopping.getForPlan({ planId });
      expect(stapleLines(list)).toMatchObject([
        { isChecked: true, state: 'in_stock' },
      ]);
      await tick(planId, oilId, false);
      expect(await stapleState(oilId)).toBe('in_stock');
    });

    it('ticks a Staple listed only to restock, with no hidden tick once it’s in stock', async () => {
      const oilId = await insertIngredient('Olive oil', {
        state: 'out',
        location: 'pantry',
      });
      const planId = await insertPlan(0, 6);
      const oilLines = async () =>
        stapleLines(await caller().shopping.getForPlan({ planId }));
      await confirmStaple(planId, oilId, {
        source: 'extra',
        state: 'running_low',
      });
      expect(await oilLines()).toMatchObject([{ isChecked: true }]);

      await confirmStaple(planId, oilId, { source: 'extra' });
      expect(await oilLines()).toEqual([]);
      await caller().ingredients.setStapleState({ id: oilId, state: 'out' });
      expect(await oilLines()).toMatchObject([{ isChecked: false }]);
    });

    it('unticks a Staple on other plans when it’s confirmed as running low', async () => {
      const oilId = await insertIngredient('Olive oil', {
        state: 'out',
        location: 'pantry',
      });
      const planA = await insertPlan(0, 6);
      const planB = await insertPlan(7, 13);
      await tick(planA, oilId, true);
      await confirmStaple(planB, oilId, {
        source: 'extra',
        state: 'running_low',
      });

      const linesOf = async (planId: number) =>
        stapleLines(await caller().shopping.getForPlan({ planId }));
      expect(await linesOf(planA)).toMatchObject([
        { isChecked: false, state: 'running_low', replacedState: null },
      ]);
      // Bought for this plan, so its own tick stands.
      expect(await linesOf(planB)).toMatchObject([{ isChecked: true }]);
      await tick(planA, oilId, false);
      expect(await stapleState(oilId)).toBe('running_low');
    });

    it('sets the state of a Staple that isn’t on the list', async () => {
      const oilId = await insertIngredient('Olive oil', {
        state: 'running_low',
        location: 'pantry',
      });
      const planId = await insertPlan(0, 6);
      await confirmStaple(planId, oilId, { source: 'extra' });
      expect(await stapleState(oilId)).toBe('in_stock');
    });
  });

  describe('extras', () => {
    it('go into storage without joining the list', async () => {
      const { planId } = await minceScenario();
      const soupId = await insertIngredient('Tinned soup');
      await confirmAmount(planId, soupId, '2', {
        source: 'extra',
        location: 'pantry',
      });
      expect(await stockOf(soupId)).toMatchObject([
        { location: 'pantry', quantity: '2.000' },
      ]);
      expect(await lineReservations(planId, soupId)).toEqual([]);
      expect(await line(planId, soupId)).toBeUndefined();
      const rows = await db
        .select()
        .from(shoppingListItems)
        .where(eq(shoppingListItems.ingredientId, soupId));
      expect(rows).toEqual([]);
    });

    it('count as their line when the plan needs them, before the list is ever read', async () => {
      const { minceId, planId } = await minceScenario();
      await confirmAmount(planId, minceId, '500', { source: 'extra' });
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        addedToStorage: true,
      });
      expect(await lineReservations(planId, minceId)).toMatchObject([
        { amount: '400.000' },
      ]);
    });

    it('just go into storage when the line is already covered', async () => {
      const { minceId, planId } = await minceScenario();
      await insertStock(minceId, 'freezer', '400');
      await caller().shopping.setLineReservations({
        planId,
        ingredientId: minceId,
        choice: { kind: 'all' },
      });
      await confirmAmount(planId, minceId, '500', { source: 'extra' });
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: false,
        fromStorage: true,
        addedToStorage: false,
      });
      expect(await stockOf(minceId)).toHaveLength(2);
    });
  });

  describe('lines the plan has dropped', () => {
    it('take an extra, however they were reviewed before', async () => {
      const { minceId, itemId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      await db
        .delete(mealPlanSlotItems)
        .where(eq(mealPlanSlotItems.id, itemId));
      await confirmAmount(planId, minceId, '250', { source: 'extra' });
      expect((await stockOf(minceId)).map((item) => item.quantity)).toEqual([
        '500.000',
        '250.000',
      ]);
    });

    it('take a Staple’s state once the ingredient has become one', async () => {
      const { minceId, itemId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await confirmAmount(planId, minceId, '500');
      await caller().ingredients.update({
        id: minceId,
        patch: { stapleLocation: 'freezer' },
        deleteStock: true,
      });
      await db
        .delete(mealPlanSlotItems)
        .where(eq(mealPlanSlotItems.id, itemId));
      await caller().shopping.confirmReviewItem({
        planId,
        ingredientId: minceId,
        source: 'extra',
        outcome: { kind: 'staple', location: 'freezer', state: 'running_low' },
      });
      expect(await stapleState(minceId)).toBe('running_low');
    });
  });

  describe('skipping', () => {
    it('clears the mark, keeps the tick and moves no stock', async () => {
      const { minceId, planId } = await minceScenario();
      await tick(planId, minceId, true, true);
      await caller().shopping.skipReviewItem({
        planId,
        ingredientId: minceId,
      });
      expect(await line(planId, minceId)).toMatchObject({
        isChecked: true,
        isMarked: false,
      });
      expect(await stockOf(minceId)).toEqual([]);
    });

    it('and confirming leave other marked items waiting', async () => {
      const { minceId, recipeId, planId } = await minceScenario();
      const others: number[] = [];
      for (const name of ['Onion', 'Cumin']) {
        const id = await insertIngredient(name);
        await db
          .insert(recipeIngredients)
          .values({ recipeId, ingredientId: id, quantity: '10' });
        others.push(id);
      }
      const [onionId = 0, cuminId = 0] = others;
      for (const id of [minceId, onionId, cuminId]) {
        await tick(planId, id, true, true);
      }
      await confirmAmount(planId, minceId, '500');
      await caller().shopping.skipReviewItem({ planId, ingredientId: onionId });
      expect(await line(planId, cuminId)).toMatchObject({
        isChecked: true,
        isMarked: true,
      });
      expect(await stockOf(cuminId)).toEqual([]);
    });
  });
});
