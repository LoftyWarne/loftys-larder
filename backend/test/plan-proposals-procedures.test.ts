import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pino from 'pino';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type {
  MealPlanRequest,
  MealPlanSlotRequest,
  ProposePlanInput,
  ProposePlanSlot,
  ProposeSlotInput,
} from '../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../src/config.ts';
import * as schema from '../src/db/schema/index.ts';
import { users } from '../src/db/schema/auth.ts';
import { households } from '../src/db/schema/household.ts';
import { ingredients } from '../src/db/schema/ingredients.ts';
import {
  mealPlanSlotItems,
  mealPlanSlots,
  mealPlans,
} from '../src/db/schema/meal-plans.ts';
import { recipeHealthScores } from '../src/db/schema/recipe-health.ts';
import { recipeRatings } from '../src/db/schema/recipe-social.ts';
import { stockItems, stockReservations } from '../src/db/schema/storage.ts';
import {
  recipeIngredients,
  recipeMethod,
  recipeTagLinks,
  recipeTags,
  recipes,
} from '../src/db/schema/recipes.ts';
import {
  ingredientCategories,
  mealOccasions,
  unitsOfMeasurement,
} from '../src/db/schema/reference.ts';
import {
  addDays,
  eachDateInRange,
  formatCivilDate,
  todayInLondon,
} from '../src/lib/date-utils.ts';
import {
  createFakeMealPlanner,
  FAKE_PLANNER_MARKERS,
  FAKE_PLANNER_REASON,
  FAKE_PLANNER_SLOT_REASON,
  FAKE_PLANNER_SUMMARY,
} from '../src/lib/meal-planner/fake.ts';
import {
  MealPlannerTimeoutError,
  type MealPlanner,
} from '../src/lib/meal-planner/types.ts';
import { loadPlannerLibrary } from '../src/lib/plan-proposal/request.ts';
import type { ModelRateLimitVerdict } from '../src/plugins/rate-limit.ts';
import type { AppContext } from '../src/trpc/context.ts';
import { appRouter } from '../src/trpc/router.ts';
import { contextDeps } from './helpers/context-deps.ts';
import { usageRows, withoutUsageTable } from './helpers/model-usage.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

type Schema = typeof schema;

const USER_ID = 'user-proposals-test-1';
const PARTNER_ID = 'user-proposals-test-2';
const OTHER_HOUSEHOLD_ID = '00000000-0000-4000-8000-0000000009dd';
const SINCE = '2026-10-07';

interface RecipeSeed {
  name: string;
  isBase?: boolean;
  baseRecipeId?: number | null;
  isDeleted?: boolean;
  householdId?: string;
  ingredientIds?: number[];
  activeTimeMins?: number | null;
  totalTimeMins?: number | null;
}

describe('plan proposal procedures', () => {
  let testDb: TestDb | undefined;
  let db!: NodePgDatabase<Schema>;
  let lunchId!: number;
  let dinnerId!: number;
  let spinachId!: number;
  let lentilsId!: number;
  // The plan proposed in most tests: three days, a week from now.
  let start!: Date;
  let dates!: string[];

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
        ${mealPlanSlotItems},
        ${mealPlanSlots},
        ${mealPlans},
        ${recipeRatings},
        ${recipeHealthScores},
        ${recipeTagLinks},
        ${recipeTags},
        ${recipeMethod},
        ${recipeIngredients},
        ${recipes},
        ${ingredients},
        ${ingredientCategories},
        ${unitsOfMeasurement},
        ${mealOccasions},
        ${households},
        ${users}
      restart identity cascade
    `);
    await db.insert(households).values([
      { id: CURRENT_HOUSEHOLD_ID, name: "Lofty's Larder" },
      { id: OTHER_HOUSEHOLD_ID, name: 'Other Household' },
    ]);
    await db.insert(users).values([
      {
        id: USER_ID,
        email: 'proposals@example.com',
        name: 'Proposal Tester',
        emailVerified: true,
      },
      {
        id: PARTNER_ID,
        email: 'partner@example.com',
        name: 'Partner',
        emailVerified: true,
      },
    ]);
    const [lunch, dinner] = await db
      .insert(mealOccasions)
      .values([{ name: 'Lunch' }, { name: 'Dinner' }])
      .returning({ id: mealOccasions.id });
    const [category] = await db
      .insert(ingredientCategories)
      .values({ name: 'Fruit & Veg' })
      .returning();
    const [g] = await db
      .insert(unitsOfMeasurement)
      .values({ name: 'g' })
      .returning();
    if (!lunch || !dinner || !category || !g) throw new Error('seed failed');
    lunchId = lunch.id;
    dinnerId = dinner.id;
    const [spinach, lentils] = await db
      .insert(ingredients)
      .values(
        ['Spinach', 'Red Lentils'].map((name) => ({
          householdId: CURRENT_HOUSEHOLD_ID,
          name,
          categoryId: category.id,
          defaultUnitId: g.id,
          isPlant: true,
        })),
      )
      .returning({ id: ingredients.id });
    if (!spinach || !lentils) throw new Error('ingredient seed failed');
    spinachId = spinach.id;
    lentilsId = lentils.id;

    start = addDays(todayInLondon(), 7);
    dates = eachDateInRange(start, addDays(start, 2)).map(formatCivilDate);
  });

  async function seedRecipe(seed: RecipeSeed): Promise<number> {
    const [row] = await db
      .insert(recipes)
      .values({
        householdId: seed.householdId ?? CURRENT_HOUSEHOLD_ID,
        name: seed.name,
        baseServings: 4,
        isBase: seed.isBase ?? false,
        baseRecipeId: seed.baseRecipeId ?? null,
        isDeleted: seed.isDeleted ?? false,
        activeTimeMins: seed.activeTimeMins ?? null,
        totalTimeMins: seed.totalTimeMins ?? null,
        estimatedCostPerServing: '3.50',
        caloriesPerServing: 456,
      })
      .returning({ id: recipes.id });
    if (!row) throw new Error('recipe seed failed');
    const ingredientIds = seed.ingredientIds ?? [lentilsId];
    if (ingredientIds.length > 0) {
      await db.insert(recipeIngredients).values(
        ingredientIds.map((ingredientId) => ({
          recipeId: row.id,
          ingredientId,
          quantity: '100',
        })),
      );
    }
    await db.insert(recipeMethod).values({
      recipeId: row.id,
      stepNumber: 1,
      instruction: 'Whisper the hidden method.',
    });
    return row.id;
  }

  // A plan holding one slot per entry, each eating its recipe unless
  // `eaten` is 0.
  async function seedPlan(
    planStart: Date,
    planEnd: Date,
    items: { date: Date; recipeId: number; eaten?: number }[],
    householdId = CURRENT_HOUSEHOLD_ID,
  ) {
    const [plan] = await db
      .insert(mealPlans)
      .values({ householdId, startDate: planStart, endDate: planEnd })
      .returning({ id: mealPlans.id });
    if (!plan) throw new Error('plan seed failed');
    for (const item of items) {
      const [slot] = await db
        .insert(mealPlanSlots)
        .values({
          planId: plan.id,
          date: item.date,
          occasionId: dinnerId,
          slotType: (item.eaten ?? 2) > 0 ? 'recipe' : 'empty',
        })
        .onConflictDoNothing()
        .returning({ id: mealPlanSlots.id });
      if (!slot) continue;
      await db.insert(mealPlanSlotItems).values({
        slotId: slot.id,
        recipeId: item.recipeId,
        prepared: 2,
        eaten: item.eaten ?? 2,
        sortOrder: 0,
      });
    }
  }

  function slots(
    overrides: (slot: ProposePlanSlot) => Partial<ProposePlanSlot> = () => ({}),
  ): ProposePlanSlot[] {
    return dates.flatMap((date) =>
      [lunchId, dinnerId].map((occasionId) => {
        const slot: ProposePlanSlot = {
          date,
          occasionId,
          dinerUserIds: [USER_ID, PARTNER_ID],
          guestCount: 0,
          fixed: null,
        };
        return { ...slot, ...overrides(slot) };
      }),
    );
  }

  function input(overrides: Partial<ProposePlanInput> = {}): ProposePlanInput {
    return {
      startDate: dates[0] ?? '',
      endDate: dates.at(-1) ?? '',
      slots: slots(),
      brief: null,
      note: null,
      previous: null,
      ...overrides,
    };
  }

  interface ContextOptions {
    planner?: MealPlanner;
    allowProposal?: () => Promise<ModelRateLimitVerdict>;
    allowSlotSuggestion?: () => Promise<ModelRateLimitVerdict>;
    log?: AppContext['log'];
  }

  function caller(options: ContextOptions = {}, signal?: AbortSignal) {
    const deps = contextDeps();
    return appRouter.createCaller(
      {
        ...deps,
        req: {} as AppContext['req'],
        reply: {} as AppContext['reply'],
        reqId: 'rid-test',
        db,
        cloudinary: {
          cloudName: 'test-cloud',
          apiKey: 'test-key',
          apiSecret: 'test-secret',
        },
        session: {
          id: 'session-proposals-1',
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
          email: 'proposals@example.com',
          name: 'Proposal Tester',
          emailVerified: true,
          image: null,
          themePreference: 'system',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        log: options.log ?? deps.log,
        mealPlan: {
          planner: options.planner ?? createFakeMealPlanner(),
          healthScoreSince: SINCE,
          allowProposal:
            options.allowProposal ??
            (() => Promise.resolve({ allowed: true, retryAfterSeconds: 0 })),
          allowSlotSuggestion:
            options.allowSlotSuggestion ??
            (() => Promise.resolve({ allowed: true, retryAfterSeconds: 0 })),
        },
      },
      signal ? { signal } : {},
    );
  }

  function spyPlanner(inner: MealPlanner = createFakeMealPlanner()) {
    const requests: MealPlanRequest[] = [];
    const slotRequests: MealPlanSlotRequest[] = [];
    const planner: MealPlanner = {
      adapter: inner.adapter,
      model: inner.model,
      propose: (request, signal) => {
        requests.push(request);
        return inner.propose(request, signal);
      },
      proposeSlot: (request, signal) => {
        slotRequests.push(request);
        return inner.proposeSlot(request, signal);
      },
    };
    return { planner, requests, slotRequests };
  }

  function countingLimit(verdict = { allowed: true, retryAfterSeconds: 0 }) {
    const calls = { count: 0 };
    return {
      calls,
      allowProposal: () => {
        calls.count += 1;
        return Promise.resolve(verdict);
      },
    };
  }

  async function planCount(): Promise<number> {
    const rows = await db.select({ id: mealPlans.id }).from(mealPlans);
    return rows.length;
  }

  describe('building the request', () => {
    it('sends each pickable recipe’s fields, and nothing else', async () => {
      const baseId = await seedRecipe({ name: 'Tomato Sauce', isBase: true });
      const id = await seedRecipe({
        name: 'Spinach Dal',
        baseRecipeId: baseId,
        ingredientIds: [spinachId, lentilsId, spinachId],
        activeTimeMins: 15,
        totalTimeMins: 40,
      });
      const [tag] = await db
        .insert(recipeTags)
        .values({ householdId: CURRENT_HOUSEHOLD_ID, name: 'Weeknight' })
        .returning({ id: recipeTags.id });
      if (!tag) throw new Error('tag seed failed');
      await db.insert(recipeTagLinks).values({ recipeId: id, tagId: tag.id });
      await db.insert(recipeRatings).values([
        { recipeId: id, userId: USER_ID, rating: 4 },
        { recipeId: id, userId: PARTNER_ID, rating: 5 },
      ]);
      await db.insert(recipeHealthScores).values({
        recipeId: id,
        score: 8,
        summary: 'Plenty of veg.',
        model: 'earlier-model',
        scoredAt: new Date('2026-10-08T10:00:00Z'),
        isStale: false,
      });

      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(input());

      const sent = requests[0];
      expect(sent?.recipes).toEqual([
        {
          id: baseId,
          name: 'Tomato Sauce',
          tags: [],
          kind: 'base',
          baseRecipeId: null,
          baseServings: 4,
          activeMins: null,
          totalMins: null,
          averageRating: null,
          healthScore: null,
          healthScoreOutOfDate: false,
          ingredientNames: ['Red Lentils'],
          lastPlannedOn: null,
          timesPlannedLast4Weeks: 0,
        },
        {
          id,
          name: 'Spinach Dal',
          tags: ['Weeknight'],
          kind: 'variation',
          baseRecipeId: baseId,
          baseServings: 4,
          activeMins: 15,
          totalMins: 40,
          averageRating: 4.5,
          healthScore: 8,
          healthScoreOutOfDate: false,
          ingredientNames: ['Spinach', 'Red Lentils'],
          lastPlannedOn: null,
          timesPlannedLast4Weeks: 0,
        },
      ]);
      const json = JSON.stringify(sent);
      expect(json).not.toContain('Whisper the hidden method');
      expect(json).not.toContain('3.5');
      expect(json).not.toContain('456');
      expect(json).not.toContain('Plenty of veg');
    });

    it('sends headcounts, never who the diners are', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          slots: slots(() => ({
            dinerUserIds: [USER_ID, USER_ID],
            guestCount: 2,
          })),
          brief: '  Something light  ',
        }),
      );
      const sent = requests[0];
      expect(sent?.slots[0]).toEqual({
        date: dates[0],
        occasion: 'Lunch',
        headcount: 3,
        fixed: null,
      });
      expect(sent?.brief).toBe('Something light');
      expect(JSON.stringify(sent)).not.toContain(USER_ID);
    });

    it('leaves out soft-deleted recipes, other households’ recipes and variations of a deleted base', async () => {
      const kept = await seedRecipe({ name: 'Lentil Soup' });
      await seedRecipe({ name: 'Old Soup', isDeleted: true });
      await seedRecipe({ name: 'Theirs', householdId: OTHER_HOUSEHOLD_ID });
      const deletedBase = await seedRecipe({
        name: 'Gone Base',
        isBase: true,
        isDeleted: true,
      });
      await seedRecipe({ name: 'Orphan', baseRecipeId: deletedBase });

      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(input());
      expect(requests[0]?.recipes.map((recipe) => recipe.id)).toEqual([kept]);
    });

    it('works out recency from eaten slots in the 28 days before the start', async () => {
      const id = await seedRecipe({ name: 'Lentil Soup' });
      const other = await seedRecipe({ name: 'Bean Chilli' });
      const day = (offset: number) => addDays(start, offset);
      await seedPlan(day(-40), day(-27), [
        // Before the window, which for a plan starting on day 1 opens on
        // day -27.
        { date: day(-29), recipeId: id },
        { date: day(-28), recipeId: id },
        // Prepared, not eaten.
        { date: day(-3), recipeId: other, eaten: 0 },
      ]);
      await seedPlan(day(-2), day(0), [
        { date: day(-1), recipeId: id },
        { date: day(0), recipeId: id },
      ]);
      await seedPlan(
        day(-10),
        day(-5),
        [{ date: day(-6), recipeId: id }],
        OTHER_HOUSEHOLD_ID,
      );

      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          startDate: formatCivilDate(day(1)),
          endDate: formatCivilDate(day(3)),
          slots: eachDateInRange(day(1), day(3)).flatMap((date) =>
            [lunchId, dinnerId].map((occasionId) => ({
              date: formatCivilDate(date),
              occasionId,
              dinerUserIds: [USER_ID],
              guestCount: 0,
              fixed: null,
            })),
          ),
        }),
      );
      const byId = new Map(
        requests[0]?.recipes.map((recipe) => [recipe.id, recipe]),
      );
      expect(byId.get(id)).toMatchObject({
        lastPlannedOn: formatCivilDate(day(0)),
        timesPlannedLast4Weeks: 2,
      });
      expect(byId.get(other)).toMatchObject({
        lastPlannedOn: null,
        timesPlannedLast4Weeks: 0,
      });
    });

    it('counts no slot on or after the start', async () => {
      const id = await seedRecipe({ name: 'Lentil Soup' });
      await seedPlan(addDays(start, -1), addDays(start, 1), [
        { date: addDays(start, -1), recipeId: id },
        { date: start, recipeId: id },
        { date: addDays(start, 1), recipeId: id },
      ]);
      const [recipe] = await loadPlannerLibrary(db, {
        startDate: start,
        healthScoreSince: SINCE,
      });
      expect(recipe).toMatchObject({
        lastPlannedOn: formatCivilDate(addDays(start, -1)),
        timesPlannedLast4Weeks: 1,
      });
    });

    it('marks a stale score, or one from an older scorer, out of date', async () => {
      const stale = await seedRecipe({ name: 'Stale' });
      const older = await seedRecipe({ name: 'Older' });
      await db.insert(recipeHealthScores).values([
        {
          recipeId: stale,
          score: 5,
          model: 'm',
          scoredAt: new Date('2026-10-08T10:00:00Z'),
          isStale: true,
        },
        {
          recipeId: older,
          score: 6,
          model: 'm',
          scoredAt: new Date('2026-10-01T10:00:00Z'),
          isStale: false,
        },
      ]);
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(input());
      expect(
        requests[0]?.recipes.map((recipe) => recipe.healthScoreOutOfDate),
      ).toEqual([true, true]);
    });

    it('sends a rerun’s note and previous proposal by occasion name, only for this plan’s slots', async () => {
      const id = await seedRecipe({ name: 'Lentil Soup' });
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          note: 'Less soup',
          previous: {
            slots: [
              {
                date: dates[0] ?? '',
                occasionId: dinnerId,
                slotType: 'recipe',
                leftoversSource: null,
                items: [{ recipeId: id, prepared: 2, eaten: 2 }],
                reason: 'Warming.',
              },
              // Not in this plan: dropped.
              {
                date: formatCivilDate(addDays(start, 30)),
                occasionId: dinnerId,
                slotType: 'recipe',
                leftoversSource: null,
                items: [{ recipeId: id, prepared: 2, eaten: 2 }],
                reason: 'Padding.',
              },
            ],
            summary: 'Soup week.',
            dropped: 0,
          },
        }),
      );
      expect(requests[0]?.note).toBe('Less soup');
      expect(requests[0]?.previous).toEqual({
        slots: [
          {
            date: dates[0],
            occasion: 'Dinner',
            dish: {
              kind: 'cook',
              recipeId: id,
              prepared: 2,
              useHeldBase: false,
            },
          },
        ],
        summary: 'Soup week.',
      });
    });

    it('sends a rerun’s Batches and leftovers as dishes', async () => {
      const id = await seedRecipe({ name: 'Keema' });
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          note: 'More curry',
          previous: {
            slots: [
              {
                date: dates[0] ?? '',
                occasionId: lunchId,
                slotType: 'recipe',
                leftoversSource: null,
                items: [{ recipeId: id, prepared: 6, eaten: 2 }],
                reason: 'A cook-up.',
              },
              {
                date: dates[0] ?? '',
                occasionId: dinnerId,
                slotType: 'leftovers',
                leftoversSource: 'plan_meal',
                items: [{ recipeId: id, prepared: 0, eaten: 2 }],
                reason: 'Easy night.',
              },
              {
                date: dates[1] ?? '',
                occasionId: dinnerId,
                slotType: 'empty',
                leftoversSource: null,
                items: [],
                reason: null,
              },
            ],
            summary: 'Curry week.',
            dropped: 0,
          },
        }),
      );
      expect(requests[0]?.previous?.slots).toEqual([
        {
          date: dates[0],
          occasion: 'Lunch',
          dish: {
            kind: 'cook',
            recipeId: id,
            prepared: 6,
            useHeldBase: false,
          },
        },
        {
          date: dates[0],
          occasion: 'Dinner',
          dish: {
            kind: 'leftovers',
            recipeId: id,
            prepared: 0,
            useHeldBase: false,
          },
        },
        { date: dates[1], occasion: 'Dinner', dish: null },
      ]);
    });

    it('marks the base of each fixed serving variation, with the portions it needs', async () => {
      const base = await seedRecipe({ name: 'Tomato Base', isBase: true });
      const pasta = await seedRecipe({
        name: 'Tomato Pasta',
        baseRecipeId: base,
      });
      const shakshuka = await seedRecipe({
        name: 'Shakshuka',
        baseRecipeId: base,
      });
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.date === dates[1] && slot.occasionId === dinnerId
              ? { fixed: { kind: 'recipe', recipeId: pasta }, guestCount: 1 }
              : slot.date === dates[2] && slot.occasionId === lunchId
                ? {
                    fixed: { kind: 'batch', recipeId: shakshuka, portions: 5 },
                  }
                : slot.date === dates[2] && slot.occasionId === dinnerId
                  ? { fixed: { kind: 'recipe', recipeId: soup } }
                  : {},
          ),
        }),
      );
      expect(requests[0]?.basesToCook).toEqual([
        {
          baseRecipeId: base,
          portions: 3,
          neededBy: { date: dates[1], occasion: 'Dinner' },
        },
        {
          baseRecipeId: base,
          portions: 5,
          neededBy: { date: dates[2], occasion: 'Lunch' },
        },
      ]);
    });

    it('sends a Batch Fixed meal as it was fixed', async () => {
      const keema = await seedRecipe({ name: 'Keema' });
      const { planner, requests } = spyPlanner();
      await caller({ planner }).planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === dinnerId
              ? { fixed: { kind: 'batch', recipeId: keema, portions: 6 } }
              : {},
          ),
        }),
      );
      expect(requests[0]?.slots[1]).toEqual({
        date: dates[0],
        occasion: 'Dinner',
        headcount: 2,
        fixed: { kind: 'batch', recipeId: keema, portions: 6 },
      });
      expect(requests[0]?.basesToCook).toEqual([]);
    });
  });

  describe('proposing', () => {
    it('proposes every slot that isn’t fixed, through the fake adapter, and writes nothing', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const chilli = await seedRecipe({ name: 'Bean Chilli' });
      const before = await planCount();

      const proposal = await caller().planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === lunchId
              ? { fixed: { kind: 'recipe', recipeId: chilli } }
              : slot.date === dates[0]
                ? { fixed: { kind: 'eat_out' } }
                : slot.date === dates[1] && slot.occasionId === lunchId
                  ? { fixed: { kind: 'empty' } }
                  : {},
          ),
        }),
      );

      expect(proposal.summary).toBe(FAKE_PLANNER_SUMMARY);
      expect(proposal.dropped).toBe(0);
      expect(
        proposal.slots.map((slot) => [slot.date, slot.occasionId]),
      ).toEqual([
        [dates[1], dinnerId],
        [dates[2], lunchId],
        [dates[2], dinnerId],
      ]);
      expect(proposal.slots[0]).toEqual({
        date: dates[1],
        occasionId: dinnerId,
        slotType: 'recipe',
        leftoversSource: null,
        items: [
          {
            recipeId: soup,
            prepared: 2,
            eaten: 2,
            recipeName: 'Lentil Soup',
            recipeImageUrl: null,
            isBase: false,
            baseRecipeId: null,
          },
        ],
        reason: FAKE_PLANNER_REASON,
      });
      expect(await planCount()).toBe(before);
    });

    it('leaves a slot with nobody eating empty', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const proposal = await caller().planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.occasionId === lunchId
              ? { dinerUserIds: [], guestCount: 0 }
              : {},
          ),
        }),
      );
      const lunches = proposal.slots.filter(
        (slot) => slot.occasionId === lunchId,
      );
      expect(lunches.every((slot) => slot.slotType === 'empty')).toBe(true);
      expect(proposal.dropped).toBe(0);
    });

    it('proposes a Batch and the leftovers slot that eats it', async () => {
      const keema = await seedRecipe({ name: 'Keema' });
      const proposal = await caller().planProposals.propose(
        input({ brief: FAKE_PLANNER_MARKERS.batch }),
      );
      expect(proposal.dropped).toBe(0);
      expect(proposal.slots[0]).toMatchObject({
        slotType: 'recipe',
        items: [{ recipeId: keema, prepared: 4, eaten: 2 }],
      });
      expect(proposal.slots[1]).toMatchObject({
        slotType: 'leftovers',
        leftoversSource: 'plan_meal',
        items: [
          { recipeId: keema, prepared: 0, eaten: 2, recipeName: 'Keema' },
        ],
      });
    });

    it('asks no model when every slot is fixed or has nobody eating', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const { planner, requests } = spyPlanner();
      const limit = countingLimit();
      const proposal = await caller({
        planner,
        allowProposal: limit.allowProposal,
      }).planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.occasionId === lunchId
              ? { fixed: { kind: 'takeaway' } }
              : { dinerUserIds: [], guestCount: 0 },
          ),
        }),
      );
      expect(requests).toHaveLength(0);
      expect(limit.calls.count).toBe(0);
      expect(proposal.slots).toHaveLength(3);
      expect(proposal.slots.every((slot) => slot.slotType === 'empty')).toBe(
        true,
      );
    });

    it('asks no model when the only open slot nobody eats at could cook a fixed variation’s base first', async () => {
      const base = await seedRecipe({ name: 'Tomato Base', isBase: true });
      const pasta = await seedRecipe({
        name: 'Tomato Pasta',
        baseRecipeId: base,
      });
      const { planner, requests } = spyPlanner();
      const proposal = await caller({ planner }).planProposals.propose(
        input({
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === lunchId
              ? { dinerUserIds: [], guestCount: 0 }
              : slot.date === dates[1] && slot.occasionId === dinnerId
                ? { fixed: { kind: 'recipe', recipeId: pasta } }
                : { fixed: { kind: 'takeaway' } },
          ),
        }),
      );
      expect(requests).toHaveLength(0);
      expect(proposal.slots).toEqual([
        expect.objectContaining({
          date: dates[0],
          occasionId: lunchId,
          slotType: 'empty',
          items: [],
        }),
      ]);
    });
  });

  describe('errors', () => {
    async function refusedBeforeTheModel(
      call: (c: ReturnType<typeof caller>) => Promise<unknown>,
      expected: Record<string, unknown>,
    ) {
      const { planner, requests } = spyPlanner();
      const limit = countingLimit();
      await expect(
        call(caller({ planner, allowProposal: limit.allowProposal })),
      ).rejects.toMatchObject(expected);
      expect(requests).toHaveLength(0);
      expect(limit.calls.count).toBe(0);
    }

    it('refuses a range over 14 days with plan creation’s error', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(
            input({ endDate: formatCivilDate(addDays(start, 14)) }),
          ),
        { code: 'BAD_REQUEST', cause: { code: 'PLAN_RANGE_TOO_LONG' } },
      );
    });

    it('refuses a range overlapping an active or future plan', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      await seedPlan(addDays(start, 2), addDays(start, 5), []);
      await refusedBeforeTheModel((c) => c.planProposals.propose(input()), {
        code: 'CONFLICT',
        cause: { code: 'PLAN_DATE_OVERLAP' },
      });
    });

    it('refuses with no pickable recipes', async () => {
      await seedRecipe({ name: 'Old Soup', isDeleted: true });
      await refusedBeforeTheModel((c) => c.planProposals.propose(input()), {
        code: 'UNPROCESSABLE_CONTENT',
        cause: { code: 'MEAL_PLAN_NO_RECIPES' },
      });
    });

    it('refuses slots that don’t cover the range once each', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const all = slots();
      const second = all[1];
      if (!second) throw new Error('no second slot');
      await refusedBeforeTheModel(
        (c) => c.planProposals.propose(input({ slots: all.slice(1) })),
        { code: 'BAD_REQUEST' },
      );
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(input({ slots: [...all.slice(1), second] })),
        { code: 'BAD_REQUEST' },
      );
    });

    it('refuses an unknown diner', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(
            input({ slots: slots(() => ({ dinerUserIds: ['nobody'] })) }),
          ),
        { code: 'BAD_REQUEST', cause: { code: 'SLOT_DINER_NOT_FOUND' } },
      );
    });

    it('refuses a fixed recipe that isn’t pickable', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const deleted = await seedRecipe({ name: 'Old Soup', isDeleted: true });
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(
            input({
              slots: slots((slot) =>
                slot.occasionId === lunchId
                  ? { fixed: { kind: 'recipe', recipeId: deleted } }
                  : {},
              ),
            }),
          ),
        {
          code: 'BAD_REQUEST',
          cause: { code: 'SLOT_RECIPE_NOT_PICKABLE', recipeId: deleted },
        },
      );
    });

    it('refuses a Batch Fixed meal of a recipe that isn’t pickable', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const deleted = await seedRecipe({ name: 'Old Soup', isDeleted: true });
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(
            input({
              slots: slots((slot) =>
                slot.occasionId === lunchId
                  ? { fixed: { kind: 'batch', recipeId: deleted, portions: 4 } }
                  : {},
              ),
            }),
          ),
        {
          code: 'BAD_REQUEST',
          cause: { code: 'SLOT_RECIPE_NOT_PICKABLE', recipeId: deleted },
        },
      );
    });

    it('refuses a Batch Fixed meal with fewer portions than its slot’s headcount', async () => {
      const keema = await seedRecipe({ name: 'Keema' });
      await refusedBeforeTheModel(
        (c) =>
          c.planProposals.propose(
            input({
              slots: slots((slot) =>
                slot.date === dates[0] && slot.occasionId === dinnerId
                  ? {
                      fixed: { kind: 'batch', recipeId: keema, portions: 2 },
                      guestCount: 1,
                    }
                  : {},
              ),
            }),
          ),
        {
          code: 'BAD_REQUEST',
          cause: {
            code: 'MEAL_PLAN_BATCH_TOO_SMALL',
            date: dates[0],
            occasionId: dinnerId,
          },
        },
      );
    });

    it.each(['recipe', 'batch'] as const)(
      'refuses a %s Fixed meal where nobody eats',
      async (kind) => {
        const keema = await seedRecipe({ name: 'Keema' });
        await refusedBeforeTheModel(
          (c) =>
            c.planProposals.propose(
              input({
                slots: slots((slot) =>
                  slot.date === dates[0] && slot.occasionId === lunchId
                    ? {
                        dinerUserIds: [],
                        fixed:
                          kind === 'batch'
                            ? { kind, recipeId: keema, portions: 4 }
                            : { kind, recipeId: keema },
                      }
                    : {},
                ),
              }),
            ),
          { code: 'BAD_REQUEST' },
        );
      },
    );

    it('refuses over the limit, with the seconds until retry', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const { planner, requests } = spyPlanner();
      await expect(
        caller({
          planner,
          allowProposal: () =>
            Promise.resolve({ allowed: false, retryAfterSeconds: 1200 }),
        }).planProposals.propose(input()),
      ).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
        cause: { code: 'MEAL_PLAN_RATE_LIMITED', retryAfterSeconds: 1200 },
      });
      expect(requests).toHaveLength(0);
    });

    it('counts a call that reaches the model', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const limit = countingLimit();
      await caller({
        allowProposal: limit.allowProposal,
      }).planProposals.propose(input());
      expect(limit.calls.count).toBe(1);
    });

    it.each([
      [
        FAKE_PLANNER_MARKERS.refused,
        'UNPROCESSABLE_CONTENT',
        { code: 'MEAL_PLAN_NOT_PROPOSED' },
      ],
      [
        FAKE_PLANNER_MARKERS.timeout,
        'GATEWAY_TIMEOUT',
        { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'timeout' },
      ],
      [
        FAKE_PLANNER_MARKERS.unavailable,
        'SERVICE_UNAVAILABLE',
        { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'unavailable' },
      ],
      [
        FAKE_PLANNER_MARKERS.invalid,
        'BAD_GATEWAY',
        { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'invalid_result' },
      ],
      [
        FAKE_PLANNER_MARKERS.rejected,
        'INTERNAL_SERVER_ERROR',
        { code: 'MEAL_PLAN_REQUEST_REJECTED' },
      ],
    ])('maps %s to %s', async (marker, code, cause) => {
      await seedRecipe({ name: 'Lentil Soup' });
      const before = await planCount();
      await expect(
        caller().planProposals.propose(input({ brief: marker })),
      ).rejects.toMatchObject({ code, cause });
      expect(await planCount()).toBe(before);
    });
  });

  describe('a closed connection', () => {
    it('is kept apart from a timeout', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const client = new AbortController();
      let planning = false;
      const planner: MealPlanner = {
        ...createFakeMealPlanner(),
        propose: (_request, signal) =>
          new Promise((_resolve, reject) => {
            planning = true;
            signal.addEventListener('abort', () => {
              reject(new MealPlannerTimeoutError());
            });
          }),
      };
      const before = await planCount();
      const pending = caller({ planner }, client.signal).planProposals.propose(
        input(),
      );
      await vi.waitFor(() => {
        expect(planning).toBe(true);
      });
      client.abort();
      await expect(pending).rejects.toMatchObject({
        code: 'CLIENT_CLOSED_REQUEST',
        cause: { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'client_closed' },
      });
      expect(await planCount()).toBe(before);
    });
  });

  describe('usage rows', () => {
    it('saves a row for a proposal and for a refusal', async () => {
      await seedRecipe({ name: 'Grandmas Secret Stew' });
      await caller().planProposals.propose(input({ brief: 'Secret spinach' }));
      await expect(
        caller().planProposals.propose(
          input({ brief: FAKE_PLANNER_MARKERS.refused }),
        ),
      ).rejects.toBeDefined();
      const rows = await usageRows(db);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        kind: 'call',
        feature: 'meal-plan',
        outcome: 'proposed',
        details: { slotCount: 6, libraryCount: 1 },
      });
      expect(rows[1]?.outcome).toBe('MEAL_PLAN_NOT_PROPOSED');
      expect(JSON.stringify(rows)).not.toMatch(/secret/i);
    });

    it('records the model that answered, and names the one asked for', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const fake = createFakeMealPlanner();
      const planner: MealPlanner = {
        ...fake,
        propose: async (request, signal) => ({
          ...(await fake.propose(request, signal)),
          usage: { model: 'fallback-model', inputTokens: 1, outputTokens: 1 },
        }),
      };
      await caller({ planner }).planProposals.propose(input());
      const [row] = await usageRows(db);
      expect(row).toMatchObject({
        model: 'fallback-model',
        details: { requestedModel: 'fake' },
      });
    });

    it('proposes as usual when the row cannot be saved', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      const result = await withoutUsageTable(db, () =>
        caller().planProposals.propose(input()),
      );
      expect(result.slots.length).toBeGreaterThan(0);
    });
  });

  describe('logging', () => {
    it('logs metadata only, with the request id', async () => {
      const lines: string[] = [];
      const log = pino(
        { level: 'info' },
        { write: (line) => lines.push(line) },
      ).child({ reqId: 'req-plan-1' });
      const id = await seedRecipe({ name: 'Grandmas Secret Stew' });
      await caller({ log }).planProposals.propose(
        input({
          brief: 'Use up the secret spinach',
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === lunchId
              ? { fixed: { kind: 'recipe', recipeId: id } }
              : slot.date === dates[0]
                ? { fixed: { kind: 'empty' } }
                : {},
          ),
        }),
      );
      await expect(
        caller({ log }).planProposals.propose(
          input({ brief: `Secret ${FAKE_PLANNER_MARKERS.refused}` }),
        ),
      ).rejects.toBeDefined();

      const entries = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((entry) => 'modelUsage' in entry);
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        reqId: 'req-plan-1',
        modelUsage: {
          feature: 'meal-plan',
          adapter: 'fake',
          model: 'fake',
          inputTokens: 0,
          outputTokens: 0,
          outcome: 'proposed',
          slotCount: 6,
          fixedCount: 1,
          libraryCount: 1,
          dropped: 0,
          briefLength: 'Use up the secret spinach'.length,
          rerun: false,
        },
      });
      expect(entries[0]?.modelUsage).toHaveProperty('latencyMs');
      expect(entries[1]?.modelUsage).toMatchObject({
        outcome: 'MEAL_PLAN_NOT_PROPOSED',
      });

      const output = lines.join('');
      expect(output).not.toMatch(/secret/i);
      expect(output).not.toContain(FAKE_PLANNER_REASON);
      expect(output).not.toContain(FAKE_PLANNER_SUMMARY);
    });
  });

  describe('suggesting again for one slot', () => {
    function slotInput(
      overrides: Partial<ProposeSlotInput> = {},
    ): ProposeSlotInput {
      return {
        startDate: dates[0] ?? '',
        endDate: dates.at(-1) ?? '',
        slots: slots(),
        brief: null,
        current: [],
        target: { date: dates[1] ?? '', occasionId: dinnerId },
        avoidRecipeIds: [],
        ...overrides,
      };
    }

    function cooked(
      date: string | undefined,
      occasionId: number,
      recipeId: number,
      prepared = 2,
    ): ProposeSlotInput['current'][number] {
      return {
        date: date ?? '',
        occasionId,
        slotType: 'recipe',
        leftoversSource: null,
        items: [{ recipeId, prepared, eaten: 2 }],
      };
    }

    // A planner whose single-slot reply is `dish`.
    function replying(dish: object | null): MealPlanner {
      return {
        ...createFakeMealPlanner(),
        proposeSlot: () =>
          Promise.resolve({
            outcome: {
              kind: 'candidate',
              candidate: {
                dish: dish && { useHeldBase: false, ...dish },
              },
            },
            usage: { model: 'fake', inputTokens: 0, outputTokens: 0 },
          }),
      };
    }

    function countingSlotLimit() {
      const calls = { count: 0 };
      return {
        calls,
        allowSlotSuggestion: () => {
          calls.count += 1;
          return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
        },
      };
    }

    it('sends the proposal as it stands by occasion name, the slot, and the recipes to avoid', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const chilli = await seedRecipe({ name: 'Bean Chilli' });
      const { planner, slotRequests } = spyPlanner();
      await caller({ planner }).planProposals.proposeSlot(
        slotInput({
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === lunchId
              ? { fixed: { kind: 'recipe', recipeId: chilli } }
              : {},
          ),
          brief: 'Something light',
          current: [
            // Fixed, so dropped.
            cooked(dates[0], lunchId, soup),
            cooked(dates[0], dinnerId, soup, 4),
            {
              date: dates[1] ?? '',
              occasionId: lunchId,
              slotType: 'leftovers',
              leftoversSource: 'plan_meal',
              items: [{ recipeId: soup, prepared: 0, eaten: 2 }],
            },
            cooked(dates[1], dinnerId, chilli),
            // Not in this plan, so dropped.
            cooked('2020-01-01', dinnerId, soup),
          ],
          avoidRecipeIds: [chilli, chilli],
        }),
      );

      expect(slotRequests).toHaveLength(1);
      const request = slotRequests[0];
      expect(request?.current).toEqual([
        {
          date: dates[0],
          occasion: 'Dinner',
          dish: {
            kind: 'cook',
            recipeId: soup,
            prepared: 4,
            useHeldBase: false,
          },
        },
        {
          date: dates[1],
          occasion: 'Lunch',
          dish: {
            kind: 'leftovers',
            recipeId: soup,
            prepared: 0,
            useHeldBase: false,
          },
        },
        {
          date: dates[1],
          occasion: 'Dinner',
          dish: {
            kind: 'cook',
            recipeId: chilli,
            prepared: 2,
            useHeldBase: false,
          },
        },
      ]);
      expect(request?.target).toEqual({ date: dates[1], occasion: 'Dinner' });
      expect(request?.avoidRecipeIds).toEqual([chilli]);
      expect(request?.brief).toBe('Something light');
      expect(request?.slots).toHaveLength(6);
      expect(request?.recipes.map((recipe) => recipe.id)).toEqual([
        soup,
        chilli,
      ]);
      expect(request).not.toHaveProperty('note');
      expect(request).not.toHaveProperty('previous');
    });

    it('suggests a recipe not already suggested for the slot, and writes nothing', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const chilli = await seedRecipe({ name: 'Bean Chilli' });
      const before = await planCount();

      const result = await caller().planProposals.proposeSlot(
        slotInput({ avoidRecipeIds: [soup] }),
      );

      expect(result.slot).toEqual({
        date: dates[1],
        occasionId: dinnerId,
        slotType: 'recipe',
        leftoversSource: null,
        items: [
          {
            recipeId: chilli,
            prepared: 2,
            eaten: 2,
            recipeName: 'Bean Chilli',
            recipeImageUrl: null,
            isBase: false,
            baseRecipeId: null,
          },
        ],
        reason: FAKE_PLANNER_SLOT_REASON,
      });
      expect(await planCount()).toBe(before);
    });

    it('refuses a repeat while the library has another recipe', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      await seedRecipe({ name: 'Bean Chilli' });
      await expect(
        caller().planProposals.proposeSlot(
          slotInput({
            brief: FAKE_PLANNER_MARKERS.repeat,
            avoidRecipeIds: [soup],
          }),
        ),
      ).rejects.toMatchObject({
        code: 'BAD_GATEWAY',
        cause: { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'invalid_result' },
      });
    });

    it('repeats a recipe when every one was already suggested', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const chilli = await seedRecipe({ name: 'Bean Chilli' });
      const result = await caller().planProposals.proposeSlot(
        slotInput({ avoidRecipeIds: [soup, chilli] }),
      );
      expect(result.slot.items[0]?.recipeId).toBe(soup);
    });

    it('keeps a leftovers suggestion only of a dish the review cooks earlier', async () => {
      const soup = await seedRecipe({ name: 'Lentil Soup' });
      const planner = replying({
        kind: 'leftovers',
        recipeId: soup,
        prepared: 0,
        reason: 'Finishes the soup.',
      });

      const result = await caller({ planner }).planProposals.proposeSlot(
        slotInput({ current: [cooked(dates[0], dinnerId, soup, 4)] }),
      );
      expect(result.slot).toMatchObject({
        slotType: 'leftovers',
        leftoversSource: 'plan_meal',
        items: [{ recipeId: soup, prepared: 0, eaten: 2 }],
        reason: 'Finishes the soup.',
      });

      await expect(
        caller({ planner }).planProposals.proposeSlot(
          slotInput({ current: [cooked(dates[2], dinnerId, soup, 4)] }),
        ),
      ).rejects.toMatchObject({
        cause: { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'invalid_result' },
      });
    });

    it('keeps a leftovers suggestion of a fixed Batch cooked earlier', async () => {
      const keema = await seedRecipe({ name: 'Keema' });
      const planner = replying({
        kind: 'leftovers',
        recipeId: keema,
        prepared: 0,
        reason: 'The rest of the keema.',
      });
      const result = await caller({ planner }).planProposals.proposeSlot(
        slotInput({
          slots: slots((slot) =>
            slot.date === dates[0] && slot.occasionId === dinnerId
              ? { fixed: { kind: 'batch', recipeId: keema, portions: 6 } }
              : {},
          ),
        }),
      );
      expect(result.slot.slotType).toBe('leftovers');
    });

    it('tries again when no dish comes back', async () => {
      await seedRecipe({ name: 'Lentil Soup' });
      await expect(
        caller({ planner: replying(null) }).planProposals.proposeSlot(
          slotInput(),
        ),
      ).rejects.toMatchObject({
        code: 'BAD_GATEWAY',
        cause: { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'invalid_result' },
      });
    });

    describe('errors', () => {
      async function refusedBeforeTheModel(
        slotInputValue: ProposeSlotInput,
        expected: Record<string, unknown>,
      ) {
        const { planner, slotRequests } = spyPlanner();
        const limit = countingSlotLimit();
        await expect(
          caller({
            planner,
            allowSlotSuggestion: limit.allowSlotSuggestion,
          }).planProposals.proposeSlot(slotInputValue),
        ).rejects.toMatchObject(expected);
        expect(slotRequests).toHaveLength(0);
        expect(limit.calls.count).toBe(0);
      }

      it('refuses a fixed slot', async () => {
        const soup = await seedRecipe({ name: 'Lentil Soup' });
        await refusedBeforeTheModel(
          slotInput({
            slots: slots((slot) =>
              slot.date === dates[1] && slot.occasionId === dinnerId
                ? { fixed: { kind: 'recipe', recipeId: soup } }
                : {},
            ),
          }),
          { code: 'BAD_REQUEST' },
        );
      });

      it('refuses a slot where nobody eats', async () => {
        await seedRecipe({ name: 'Lentil Soup' });
        await refusedBeforeTheModel(
          slotInput({
            slots: slots((slot) =>
              slot.date === dates[1] && slot.occasionId === dinnerId
                ? { dinerUserIds: [], guestCount: 0 }
                : {},
            ),
          }),
          { code: 'BAD_REQUEST' },
        );
      });

      it('refuses a slot that isn’t in the plan', async () => {
        await seedRecipe({ name: 'Lentil Soup' });
        await refusedBeforeTheModel(
          slotInput({ target: { date: '2020-01-01', occasionId: dinnerId } }),
          { code: 'BAD_REQUEST' },
        );
      });

      it('runs the whole plan’s checks first', async () => {
        await seedRecipe({ name: 'Lentil Soup' });
        await refusedBeforeTheModel(
          slotInput({
            slots: slots(() => ({ dinerUserIds: ['user-nobody'] })),
          }),
          { cause: { code: 'SLOT_DINER_NOT_FOUND' } },
        );
        await refusedBeforeTheModel(slotInput({ slots: slots().slice(1) }), {
          code: 'BAD_REQUEST',
        });
      });

      it('refuses with no pickable recipes', async () => {
        await refusedBeforeTheModel(slotInput(), {
          cause: { code: 'MEAL_PLAN_NO_RECIPES' },
        });
      });

      it('refuses over its own limit, with the seconds until retry', async () => {
        await seedRecipe({ name: 'Lentil Soup' });
        const { planner, slotRequests } = spyPlanner();
        const proposals = countingLimit();
        await expect(
          caller({
            planner,
            allowProposal: proposals.allowProposal,
            allowSlotSuggestion: () =>
              Promise.resolve({ allowed: false, retryAfterSeconds: 600 }),
          }).planProposals.proposeSlot(slotInput()),
        ).rejects.toMatchObject({
          code: 'TOO_MANY_REQUESTS',
          cause: {
            code: 'MEAL_PLAN_SLOT_RATE_LIMITED',
            retryAfterSeconds: 600,
          },
        });
        expect(slotRequests).toHaveLength(0);
        expect(proposals.calls.count).toBe(0);
      });

      it('counts against its own limit, and a whole plan doesn’t', async () => {
        await seedRecipe({ name: 'Lentil Soup' });
        const proposals = countingLimit();
        const suggestions = countingSlotLimit();
        const c = caller({
          allowProposal: proposals.allowProposal,
          allowSlotSuggestion: suggestions.allowSlotSuggestion,
        });
        await c.planProposals.proposeSlot(slotInput());
        expect(suggestions.calls.count).toBe(1);
        expect(proposals.calls.count).toBe(0);
        await c.planProposals.propose(input());
        expect(suggestions.calls.count).toBe(1);
        expect(proposals.calls.count).toBe(1);
      });

      it.each([
        [
          FAKE_PLANNER_MARKERS.refused,
          'UNPROCESSABLE_CONTENT',
          { code: 'MEAL_PLAN_NOT_PROPOSED' },
        ],
        [
          FAKE_PLANNER_MARKERS.timeout,
          'GATEWAY_TIMEOUT',
          { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'timeout' },
        ],
        [
          FAKE_PLANNER_MARKERS.unavailable,
          'SERVICE_UNAVAILABLE',
          { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'unavailable' },
        ],
        [
          FAKE_PLANNER_MARKERS.invalid,
          'BAD_GATEWAY',
          { code: 'MEAL_PLAN_TRY_AGAIN', reason: 'invalid_result' },
        ],
        [
          FAKE_PLANNER_MARKERS.rejected,
          'INTERNAL_SERVER_ERROR',
          { code: 'MEAL_PLAN_REQUEST_REJECTED' },
        ],
      ])('maps %s to %s', async (marker, code, cause) => {
        await seedRecipe({ name: 'Lentil Soup' });
        const before = await planCount();
        await expect(
          caller().planProposals.proposeSlot(slotInput({ brief: marker })),
        ).rejects.toMatchObject({ code, cause });
        expect(await planCount()).toBe(before);
      });
    });

    it('logs metadata only, with the request id', async () => {
      const lines: string[] = [];
      const log = pino(
        { level: 'info' },
        { write: (line) => lines.push(line) },
      ).child({ reqId: 'req-slot-1' });
      const id = await seedRecipe({ name: 'Grandmas Secret Stew' });
      await seedRecipe({ name: 'Secret Soup' });
      await caller({ log }).planProposals.proposeSlot(
        slotInput({
          brief: 'Use up the secret spinach',
          avoidRecipeIds: [id],
        }),
      );

      const entries = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((entry) => 'modelUsage' in entry);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        reqId: 'req-slot-1',
        modelUsage: {
          feature: 'meal-plan',
          adapter: 'fake',
          model: 'fake',
          outcome: 'proposed',
          singleSlot: true,
          slotCount: 6,
          fixedCount: 0,
          libraryCount: 2,
          avoidCount: 1,
          briefLength: 'Use up the secret spinach'.length,
        },
      });
      const output = lines.join('');
      expect(output).not.toMatch(/secret/i);
      expect(output).not.toContain(FAKE_PLANNER_SLOT_REASON);
    });
  });

  describe('storage', () => {
    async function holdStock(
      values: Partial<typeof stockItems.$inferInsert> & {
        location: 'freezer' | 'fridge' | 'pantry';
        quantity: string;
      },
    ): Promise<number> {
      const [row] = await db
        .insert(stockItems)
        .values({
          householdId: CURRENT_HOUSEHOLD_ID,
          addedOn: addDays(todayInLondon(), -5),
          ...values,
        })
        .returning({ id: stockItems.id });
      if (!row) throw new Error('stock seed failed');
      return row.id;
    }

    it('sends what’s available, as the Storage screen groups it, and logs only the count', async () => {
      const lasagne = await seedRecipe({ name: 'Lasagne' });
      const stewBase = await seedRecipe({ name: 'Stew Base', isBase: true });
      const today = todayInLondon();
      await holdStock({
        location: 'freezer',
        recipeId: lasagne,
        quantity: '2',
      });
      await holdStock({
        location: 'freezer',
        recipeId: lasagne,
        quantity: '1',
      });
      await holdStock({
        location: 'freezer',
        recipeId: stewBase,
        quantity: '4',
      });
      await holdStock({
        location: 'fridge',
        ingredientId: spinachId,
        quantity: '200',
        useBy: addDays(today, 1),
      });
      // Left out: past its Use-by, and fully reserved.
      await holdStock({
        location: 'fridge',
        ingredientId: lentilsId,
        quantity: '100',
        useBy: addDays(today, -1),
      });
      const reserved = await holdStock({
        location: 'pantry',
        ingredientId: lentilsId,
        quantity: '500',
      });
      const [plan] = await db
        .insert(mealPlans)
        .values({
          householdId: CURRENT_HOUSEHOLD_ID,
          startDate: addDays(today, 30),
          endDate: addDays(today, 31),
        })
        .returning({ id: mealPlans.id });
      await db.insert(stockReservations).values({
        householdId: CURRENT_HOUSEHOLD_ID,
        stockItemId: reserved,
        planId: plan?.id ?? 0,
        ingredientId: lentilsId,
        amount: '500',
        neededOn: addDays(today, 30),
      });

      const lines: string[] = [];
      const log = pino(
        { level: 'info' },
        { write: (line) => lines.push(line) },
      ).child({ reqId: 'req-plan-storage' });
      const { planner, requests } = spyPlanner();
      await caller({ planner, log }).planProposals.propose(input());

      expect(requests[0]?.storage).toEqual(
        expect.arrayContaining([
          {
            name: 'Lasagne',
            kind: 'dish',
            recipeId: lasagne,
            isBase: false,
            location: 'freezer',
            available: 3,
            unit: 'portions',
            useBy: null,
          },
          {
            name: 'Stew Base',
            kind: 'dish',
            recipeId: stewBase,
            isBase: true,
            location: 'freezer',
            available: 4,
            unit: 'portions',
            useBy: null,
          },
          {
            name: 'Spinach',
            kind: 'ingredient',
            recipeId: null,
            isBase: false,
            location: 'fridge',
            available: 200,
            unit: 'g',
            useBy: formatCivilDate(addDays(today, 1)),
          },
        ]),
      );
      expect(requests[0]?.storage).toHaveLength(3);

      const usage = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((entry) => 'modelUsage' in entry);
      expect(usage?.modelUsage).toMatchObject({ storageCount: 3 });
      expect(lines.join('')).not.toContain('Lasagne');
      expect(lines.join('')).not.toContain('Spinach');
    });

    it('proposes eating a held dish and a Variation on a held base, which Apply reserves', async () => {
      const lasagne = await seedRecipe({ name: 'Lasagne' });
      const stewBase = await seedRecipe({ name: 'Stew Base', isBase: true });
      const pie = await seedRecipe({
        name: 'Stew Pie',
        baseRecipeId: stewBase,
      });
      const lasagneStock = await holdStock({
        location: 'freezer',
        recipeId: lasagne,
        quantity: '2',
      });
      const baseStock = await holdStock({
        location: 'freezer',
        recipeId: stewBase,
        quantity: '2',
      });

      const proposal = await caller().planProposals.propose(
        input({ brief: FAKE_PLANNER_MARKERS.storage }),
      );
      const [first, second] = proposal.slots;
      expect(first).toMatchObject({
        slotType: 'leftovers',
        leftoversSource: 'storage',
        items: [{ recipeId: lasagne, prepared: 0, eaten: 2, fromStorage: 2 }],
      });
      expect(second).toMatchObject({
        slotType: 'recipe',
        items: [{ recipeId: pie, prepared: 2, eaten: 2, fromStorage: 2 }],
      });

      const { plan } = await caller().plans.createWithSlots({
        startDate: dates[0] ?? '',
        endDate: dates.at(-1) ?? '',
        slots: proposal.slots.map((slot) => ({
          date: slot.date,
          occasionId: slot.occasionId,
          slotType: slot.slotType,
          leftoversSource: slot.leftoversSource,
          items: slot.items.map((item, index) => ({
            recipeId: item.recipeId,
            prepared: item.prepared,
            eaten: item.eaten,
            ...(item.fromStorage !== undefined && {
              fromStorage: item.fromStorage,
            }),
            sortOrder: index,
          })),
          dinerUserIds: [USER_ID, PARTNER_ID],
          guestCount: 0,
        })),
        reviewCounts: null,
      });
      const held = await db
        .select({
          stockItemId: stockReservations.stockItemId,
          amount: stockReservations.amount,
        })
        .from(stockReservations);
      expect(held).toEqual(
        expect.arrayContaining([
          { stockItemId: lasagneStock, amount: '2.000' },
          { stockItemId: baseStock, amount: '2.000' },
        ]),
      );
      expect(plan.id).toBeGreaterThan(0);
    });
  });
});
