import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../src/db/index.ts';
import * as schema from '../src/db/schema/index.ts';
import { sessions, users } from '../src/db/schema/auth.ts';
import { ingredients } from '../src/db/schema/ingredients.ts';
import { mealPlans } from '../src/db/schema/meal-plans.ts';
import {
  recipeComments,
  relatedRecipes,
} from '../src/db/schema/recipe-social.ts';
import { recipes } from '../src/db/schema/recipes.ts';
import { runDevSeeds, type DevSeedResult } from '../src/db/seeds/dev.ts';
import { runSeeds } from '../src/db/seeds/index.ts';
import { assertLocalDatabase } from '../src/db/seeds/local-database.ts';
import { clearHousehold } from '../src/db/seeds/sample/index.ts';
import { makeWithTransaction } from '../src/db/withTransaction.ts';
import type { AppContext } from '../src/trpc/context.ts';
import { appRouter } from '../src/trpc/router.ts';
import { contextDeps } from './helpers/context-deps.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';
import { ingredientLines, stapleLines } from './helpers/shopping-lines.ts';

const MEMBERS = ['member-1', 'member-2'];

describe('the sample household', () => {
  let testDb: TestDb | undefined;
  let db!: Db;

  beforeAll(async () => {
    testDb = await startTestDb({ poolMax: 4 });
    db = testDb.db;
    await runSeeds(makeWithTransaction(db));
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    await stopTestDb(testDb);
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table ${users} cascade`);
    await db.insert(users).values(
      MEMBERS.map((id) => ({
        id,
        name: id,
        email: `${id}@example.com`,
      })),
    );
  });

  function reset(size?: 'normal' | 'large'): Promise<DevSeedResult | null> {
    return runDevSeeds(makeWithTransaction(db), {
      reset: true,
      ...(size && { size }),
    });
  }

  function caller() {
    const id = MEMBERS[0] ?? '';
    const context: AppContext = {
      req: {} as AppContext['req'],
      reply: {} as AppContext['reply'],
      reqId: 'rid-test',
      ...contextDeps(),
      db,
      cloudinary: { cloudName: 'c', apiKey: 'k', apiSecret: 's' },
      session: {
        id: 'session-sample',
        userId: id,
        token: 'tok',
        expiresAt: new Date(Date.now() + 60_000),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      user: {
        id,
        email: `${id}@example.com`,
        name: id,
        emailVerified: true,
        image: null,
        themePreference: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
    return appRouter.createCaller(context);
  }

  async function activePlanId(): Promise<number> {
    const { items } = await caller().plans.list({ status: 'active' });
    expect(items).toHaveLength(1);
    return items[0]?.id ?? 0;
  }

  it('has a plan for today with every kind of slot', async () => {
    await reset();
    const plan = await caller().plans.get({ id: await activePlanId() });

    expect(new Set(plan.slots.map((slot) => slot.slotType))).toEqual(
      new Set(['empty', 'recipe', 'eat_out', 'takeaway', 'leftovers']),
    );
    const items = plan.slots.flatMap((slot) => slot.items);
    expect(items.some((item) => item.frozen > 0)).toBe(true);
    const fromStorage = items.filter((item) => item.fromStorage > 0);
    expect(fromStorage).toHaveLength(2);
    for (const item of fromStorage) {
      expect(item.reserved).toBe(item.fromStorage);
    }
    expect(plan.slots.some((slot) => slot.dinerUserIds.length === 2)).toBe(
      true,
    );
  });

  it('has a part-done shopping list whose ticks survive a read', async () => {
    await reset();
    const planId = await activePlanId();
    await caller().shopping.getForPlan({ planId });
    const list = await caller().shopping.getForPlan({ planId });
    const lines = ingredientLines(list);

    expect(lines.filter((line) => line.isChecked)).toHaveLength(7);
    expect(lines.filter((line) => line.isMarked)).toHaveLength(2);
    expect(lines.some((line) => !line.isChecked)).toBe(true);
    expect(lines.some((line) => line.shelfLifeWarning)).toBe(true);
    const line = (name: string) =>
      lines.find((entry) => entry.ingredient.name === name);
    expect(line('Basmati Rice')?.leftToBuy).toBe('0.000');
    expect(line('Chicken Thigh')?.reserved).toBe('600.000');
    expect(Number(line('Chicken Thigh')?.leftToBuy)).toBeGreaterThan(0);
    expect(stapleLines(list).length).toBeGreaterThan(0);
  });

  it('has last week’s list finished', async () => {
    await reset();
    const { items } = await caller().plans.list({ status: 'past' });
    const list = await caller().shopping.getForPlan({
      planId: items[0]?.id ?? 0,
    });
    const lines = ingredientLines(list);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.isChecked)).toBe(true);
  });

  it('holds stock in every location, and Staples in every state', async () => {
    await reset();
    const { items, staples, today } = await caller().storage.list();

    expect(new Set(items.map((item) => item.location))).toEqual(
      new Set(['freezer', 'fridge', 'pantry']),
    );
    const useBys = items.flatMap((item) => item.useBy ?? []);
    expect(useBys.some((useBy) => useBy < today)).toBe(true);
    expect(useBys).toContain(today);
    expect(useBys.some((useBy) => useBy > today)).toBe(true);
    expect(new Set(staples.map((staple) => staple.state))).toEqual(
      new Set(['in_stock', 'running_low', 'out']),
    );
  });

  it('has comments from both cooks, and related recipes', async () => {
    await reset();
    const [curry] = await db
      .select({ id: recipes.id })
      .from(recipes)
      .where(eq(recipes.name, 'Thai Green Chicken Curry'));
    const recipeId = curry?.id ?? 0;
    const comments = await db.select().from(recipeComments);
    expect(comments.filter((row) => row.recipeId === recipeId)).toHaveLength(2);
    expect(new Set(comments.map((row) => row.userId))).toEqual(
      new Set(MEMBERS),
    );
    expect(await db.select().from(relatedRecipes)).toHaveLength(2);
  });

  it('has scored, unscored and out-of-date recipes', async () => {
    await reset();
    const { recipes: due } = await caller().healthScores.due({});
    expect(new Set(due.map((recipe) => recipe.reason)).size).toBe(2);
    expect(due.length).toBeLessThan(10);
  });

  it('fills an empty household, then leaves it alone', async () => {
    const withTransaction = makeWithTransaction(db);
    await withTransaction(clearHousehold);
    expect(await runDevSeeds(withTransaction)).toEqual({ cooks: 2 });
    expect(await db.select().from(mealPlans)).toHaveLength(2);
    await db
      .update(recipes)
      .set({ name: 'My own dinner' })
      .where(eq(recipes.name, 'Fish Pie'));
    expect(await runDevSeeds(withTransaction)).toBeNull();
    const names = await db.select({ name: recipes.name }).from(recipes);
    expect(names).toContainEqual({ name: 'My own dinner' });
    expect(names).not.toContainEqual({ name: 'Fish Pie' });
  });

  it('keeps accounts on a reset, and works before anyone has one', async () => {
    await db.insert(sessions).values({
      id: 'signed-in',
      userId: 'member-1',
      token: 'token',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await reset();
    expect(await db.select().from(users)).toHaveLength(2);
    expect(await db.select().from(sessions)).toHaveLength(1);
    expect(await db.select().from(ingredients)).not.toHaveLength(0);

    await db.execute(sql`truncate table ${users} cascade`);
    await runSeeds(makeWithTransaction(db));
    expect(await reset()).toEqual({ cooks: 0 });
    expect(await db.select().from(mealPlans)).toHaveLength(2);
  });

  it('works for one cook', async () => {
    await db.delete(users).where(eq(users.id, 'member-2'));
    expect(await reset()).toEqual({ cooks: 1 });
    const plan = await caller().plans.get({ id: await activePlanId() });
    const tonight = plan.slots.find((slot) => slot.comment !== null);
    expect(tonight?.dinerUserIds).toEqual(['member-1']);
  });

  it('has recipes with gaps, and a long name', async () => {
    await reset();
    const rows = await db.execute<{
      name: string;
      picture: boolean;
      lines: number;
      steps: number;
    }>(sql`
      select r.name, r.image_url is not null as picture,
        (select count(*)::int from recipe_ingredients i where i.recipe_id = r.id) as lines,
        (select count(*)::int from recipe_method m where m.recipe_id = r.id) as steps
      from recipes r where not r.is_deleted
    `);
    const has = (test: (row: (typeof rows.rows)[number]) => boolean) =>
      rows.rows.some(test);
    expect(has((row) => row.picture)).toBe(true);
    expect(has((row) => !row.picture)).toBe(true);
    expect(has((row) => row.lines > 0 && row.steps === 0)).toBe(true);
    expect(has((row) => row.lines === 0)).toBe(true);
    expect(has((row) => row.name.length > 80)).toBe(true);
  });

  it('plans nothing before its recipe was added', async () => {
    await reset();
    const early = await db.execute(sql`
      select r.name from meal_plan_slot_items i
      join meal_plan_slots s on s.id = i.slot_id
      join recipes r on r.id = i.recipe_id
      where r.date_added > s.date
    `);
    expect(early.rows).toEqual([]);
  });

  it('won’t wipe a database with any other name', async () => {
    await db.execute(sql`create database loftys_larder_prod`);
    const uri = new URL(testDb?.container.getConnectionUri() ?? '');
    uri.pathname = '/loftys_larder_prod';
    const pool = new pg.Pool({ connectionString: uri.href, max: 1 });
    try {
      const other = drizzle(pool, { schema, casing: 'snake_case' });
      await expect(
        runDevSeeds(makeWithTransaction(other), { reset: true }),
      ).rejects.toThrow('Refusing to wipe the database "loftys_larder_prod"');
    } finally {
      await pool.end();
    }
  });

  it('has a large size with 120 recipes and a full 14-day plan', async () => {
    await reset('large');
    expect(await db.select().from(recipes)).toHaveLength(120);
    const plan = await caller().plans.get({ id: await activePlanId() });
    expect(plan.slots).toHaveLength(28);
    const list = await caller().shopping.getForPlan({ planId: plan.id });
    expect(ingredientLines(list).filter((line) => line.isChecked)).toHaveLength(
      7,
    );
  });
});

describe('the sample seed’s database check', () => {
  // Port 1 has nothing listening, so a script that skipped the check would
  // fail to connect instead.
  it('is made by the command itself', () => {
    const result = spawnSync(
      'pnpm',
      ['exec', 'tsx', 'scripts/seed.ts', '--reset'],
      {
        cwd: path.resolve(import.meta.dirname, '..'),
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: 'postgres://u:p@localhost:1/loftys_larder_prod',
        },
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('only runs on a local database');
  }, 30_000);

  it.each([
    'postgres://lofty:lofty@localhost:5433/lofty_dev',
    'postgres://lofty:lofty@127.0.0.1:5433/lofty_e2e',
  ])('allows %s', (url) => {
    expect(() => {
      assertLocalDatabase(url);
    }).not.toThrow();
  });

  it.each([
    // The production name, as `flyctl proxy` would show it.
    'postgres://user:pass@localhost:5432/loftys_larder_prod',
    'postgres://user:pass@db.example.com:5432/lofty_dev',
    'postgres://user:pass@localhost:5432/lofty_dev?host=db.example.com',
    'postgres://user:pass@localhost:5432',
  ])('refuses %s', (url) => {
    expect(() => {
      assertLocalDatabase(url);
    }).toThrow('only runs on a local database');
  });
});
