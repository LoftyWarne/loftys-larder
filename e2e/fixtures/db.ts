import pg from 'pg';

// One pool per Node process. Specs and global-setup share it.
let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set — e2e cannot connect to Postgres');
  }
  pool = new pg.Pool({ connectionString, max: 4 });
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

// The display name stamped onto the e2e user (see setUserName). Specs assert
// the home greeting against it, so it lives next to the writer to stay in sync.
export const E2E_USER_NAME = 'E2E Tester';

// Better Auth creates a code-signed-in user with an empty `name`. The authed
// gate (authed-layout) bounces every authed route to /welcome until a name is
// set, so specs that expect to land on the app need one stamped in. Auth
// tables survive resetHouseholdData, so a single call in global-setup holds
// for the whole run.
export async function setUserName(email: string, name: string): Promise<void> {
  await getPool().query(`update users set name = $2 where email = $1`, [
    email,
    name,
  ]);
}

// Single-household constant from backend/src/config.ts. Duplicated rather than
// imported so the e2e workspace stays independent of backend source paths.
export const HOUSEHOLD_ID = '00000000-0000-4000-8000-000000000001';

// Wipe every household-scoped row between specs while leaving auth (users /
// sessions), the seeded household, and reference data untouched. RESTART
// IDENTITY keeps serial PKs deterministic across specs.
//
// The previous spec's automatic health score can still be in its write
// transaction, holding a read lock on `recipes` while waiting for
// `recipe_method`, which the truncate has already locked. Postgres breaks the
// cycle by cancelling one side; if it picks the truncate, try again.
export async function resetHouseholdData(): Promise<void> {
  const attempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      await truncateHouseholdData();
      return;
    } catch (err) {
      if (!isDeadlock(err) || attempt >= attempts) throw err;
    }
  }
}

function isDeadlock(err: unknown): boolean {
  return err instanceof pg.DatabaseError && err.code === '40P01';
}

async function truncateHouseholdData(): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query(`
      truncate table
        model_usage,
        stock_reservations,
        stock_items,
        shopping_list_items,
        meal_plan_slot_diners,
        meal_plan_slot_items,
        meal_plan_slots,
        meal_plans,
        recipe_method_ingredients,
        recipe_method,
        recipe_ingredients,
        recipe_tag_links,
        recipe_tags,
        recipes,
        recipe_sources,
        ingredients
      restart identity cascade
    `);
  } finally {
    client.release();
  }
}

export interface CreatedRecipe {
  id: number;
  name: string;
  baseServings: number;
  isBase: boolean;
  baseRecipeId: number | null;
}

export interface IngredientSpec {
  name: string;
  quantity: string;
  unit: string;
  category: string;
  isPlant?: boolean;
}

// A method step and the recipe ingredients it uses, by name. A missing
// quantity is stored as NULL ("not stated").
export interface MethodStepSpec {
  instruction: string;
  ingredients?: { name: string; quantity?: string }[];
}

export interface CreateRecipeSpec {
  name: string;
  baseServings: number;
  isBase?: boolean;
  baseRecipeId?: number;
  // A household source, created by name if it doesn't exist yet.
  source?: string;
  activeTimeMins?: number;
  totalTimeMins?: number;
  ingredients: IngredientSpec[];
  method?: MethodStepSpec[];
}

async function ensureSource(
  client: pg.PoolClient,
  name: string,
): Promise<number> {
  const existing = await client.query<{ id: number }>(
    `select id from recipe_sources where household_id = $1 and name = $2`,
    [HOUSEHOLD_ID, name],
  );
  const existingId = existing.rows[0]?.id;
  if (existingId !== undefined) return existingId;

  const inserted = await client.query<{ id: number }>(
    `insert into recipe_sources (household_id, name) values ($1, $2)
     returning id`,
    [HOUSEHOLD_ID, name],
  );
  const row = inserted.rows[0];
  if (!row) throw new Error(`Failed to insert source ${name}`);
  return row.id;
}

// Insert (or reuse) an ingredient row scoped to the household. The pre-existing
// reference rows (ingredient_categories, units_of_measurement) supply the FKs.
async function ensureIngredient(
  client: pg.PoolClient,
  spec: IngredientSpec,
): Promise<number> {
  const existing = await client.query<{ id: number }>(
    `select id from ingredients
     where household_id = $1 and lower(name) = lower($2)`,
    [HOUSEHOLD_ID, spec.name],
  );
  const existingId = existing.rows[0]?.id;
  if (existingId !== undefined) return existingId;

  const inserted = await client.query<{ id: number }>(
    `insert into ingredients (household_id, name, category_id, default_unit_id, is_plant)
     values (
       $1,
       $2,
       (select id from ingredient_categories where name = $3),
       (select id from units_of_measurement where name = $4),
       $5
     )
     returning id`,
    [HOUSEHOLD_ID, spec.name, spec.category, spec.unit, spec.isPlant ?? false],
  );
  const row = inserted.rows[0];
  if (!row) {
    throw new Error(`Failed to insert ingredient ${spec.name}`);
  }
  return row.id;
}

// A household ingredient on its own, for specs that need one to match
// against (the `fake` import reader matches the household's first one).
export async function createIngredient(
  spec: Omit<IngredientSpec, 'quantity'>,
): Promise<number> {
  const client = await getPool().connect();
  try {
    return await ensureIngredient(client, { ...spec, quantity: '0' });
  } finally {
    client.release();
  }
}

export interface StockItemSpec {
  location: 'freezer' | 'fridge' | 'pantry';
  ingredientId?: number;
  recipeId?: number;
  quantity: string;
  addedOn: string;
  useBy?: string | null;
}

// A Stock item on its own, for the Storage screen.
export async function createStockItem(spec: StockItemSpec): Promise<number> {
  const result = await getPool().query<{ id: number }>(
    `insert into stock_items
       (household_id, location, ingredient_id, recipe_id, quantity, added_on, use_by)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id`,
    [
      HOUSEHOLD_ID,
      spec.location,
      spec.ingredientId ?? null,
      spec.recipeId ?? null,
      spec.quantity,
      spec.addedOn,
      spec.useBy ?? null,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error('createStockItem: insert returned no row');
  return row.id;
}

// Create a recipe + its ingredient rows in one transaction. Returns the recipe
// id so specs can build slot assignments by referring back to it.
export async function createRecipe(
  spec: CreateRecipeSpec,
): Promise<CreatedRecipe> {
  const client = await getPool().connect();
  try {
    await client.query('begin');

    const sourceId =
      spec.source === undefined
        ? null
        : await ensureSource(client, spec.source);
    const recipeInsert = await client.query<{ id: number }>(
      `insert into recipes (
         household_id, name, base_servings, is_base, base_recipe_id,
         source_id, active_time_mins, total_time_mins
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id`,
      [
        HOUSEHOLD_ID,
        spec.name,
        spec.baseServings,
        spec.isBase ?? false,
        spec.baseRecipeId ?? null,
        sourceId,
        spec.activeTimeMins ?? null,
        spec.totalTimeMins ?? null,
      ],
    );
    const recipeRow = recipeInsert.rows[0];
    if (!recipeRow) throw new Error(`Failed to insert recipe ${spec.name}`);

    const ingredientIdByName = new Map<string, number>();
    for (const ingredient of spec.ingredients) {
      const ingredientId = await ensureIngredient(client, ingredient);
      ingredientIdByName.set(ingredient.name, ingredientId);
      await client.query(
        `insert into recipe_ingredients (recipe_id, ingredient_id, quantity)
         values ($1, $2, $3)`,
        [recipeRow.id, ingredientId, ingredient.quantity],
      );
    }

    for (const [index, step] of (spec.method ?? []).entries()) {
      const stepInsert = await client.query<{ id: number }>(
        `insert into recipe_method (recipe_id, step_number, instruction)
         values ($1, $2, $3) returning id`,
        [recipeRow.id, index + 1, step.instruction],
      );
      const stepRow = stepInsert.rows[0];
      if (!stepRow) throw new Error(`Failed to insert step ${String(index)}`);
      for (const link of step.ingredients ?? []) {
        const ingredientId = ingredientIdByName.get(link.name);
        if (ingredientId === undefined) {
          throw new Error(`Step ingredient ${link.name} is not on the recipe`);
        }
        await client.query(
          `insert into recipe_method_ingredients (method_step_id, ingredient_id, quantity)
           values ($1, $2, $3)`,
          [stepRow.id, ingredientId, link.quantity ?? null],
        );
      }
    }

    await client.query('commit');
    return {
      id: recipeRow.id,
      name: spec.name,
      baseServings: spec.baseServings,
      isBase: spec.isBase ?? false,
      baseRecipeId: spec.baseRecipeId ?? null,
    };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// A stored AI health score, as the scoring mutation would write it.
export async function setHealthScore(
  recipeId: number,
  spec: {
    score: number;
    summary: string;
    suggestion: string | null;
    isStale?: boolean;
  },
): Promise<void> {
  await getPool().query(
    `insert into recipe_health_scores
       (recipe_id, score, summary, suggestion, model, is_stale)
     values ($1, $2, $3, $4, 'claude-opus-5-5', $5)`,
    [
      recipeId,
      spec.score,
      spec.summary,
      spec.suggestion,
      spec.isStale ?? false,
    ],
  );
}

export interface CreatedPlan {
  id: number;
  startDate: string;
  endDate: string;
  slotsByDateAndOccasion: Map<string, number>;
}

function slotKey(date: string, occasionName: string): string {
  return `${date}|${occasionName}`;
}

// Insert a plan and an empty slot for every (date, meal_occasion) in the
// range. Mirrors backend `generateEmptySlotsForRange`. The map lets specs
// look up the slot id they want to populate without an extra query.
export async function createPlan(
  startDate: string,
  endDate: string,
): Promise<CreatedPlan> {
  const client = await getPool().connect();
  try {
    await client.query('begin');

    const planInsert = await client.query<{ id: number }>(
      `insert into meal_plans (household_id, start_date, end_date)
       values ($1, $2::date, $3::date) returning id`,
      [HOUSEHOLD_ID, startDate, endDate],
    );
    const planRow = planInsert.rows[0];
    if (!planRow) throw new Error('Failed to insert meal plan');

    const occasions = await client.query<{ id: number; name: string }>(
      `select id, name from meal_occasions order by id`,
    );

    const slotsByDateAndOccasion = new Map<string, number>();

    const dates = enumerateDates(startDate, endDate);
    for (const date of dates) {
      for (const occasion of occasions.rows) {
        const slot = await client.query<{ id: number }>(
          `insert into meal_plan_slots (plan_id, date, occasion_id, slot_type)
           values ($1, $2::date, $3, 'empty') returning id`,
          [planRow.id, date, occasion.id],
        );
        const slotRow = slot.rows[0];
        if (!slotRow) throw new Error('Failed to insert slot');
        slotsByDateAndOccasion.set(slotKey(date, occasion.name), slotRow.id);
      }
    }

    await client.query('commit');
    return {
      id: planRow.id,
      startDate,
      endDate,
      slotsByDateAndOccasion,
    };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

export interface AssignRecipeSpec {
  slotId: number;
  recipeId: number;
  numberOfServings: number;
}

// Mark a slot as a `recipe` meal and add the recipe as its eaten dish. In the
// composable-slot model (DEC-89/DEC-91) the dish lives in meal_plan_slot_items;
// an eaten dish cooked here has prepared == eaten.
export async function assignRecipeToSlot(
  spec: AssignRecipeSpec,
): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query(
      `update meal_plan_slots set slot_type = 'recipe' where id = $1`,
      [spec.slotId],
    );
    await insertSlotItem(client, {
      slotId: spec.slotId,
      recipeId: spec.recipeId,
      prepared: spec.numberOfServings,
      eaten: spec.numberOfServings,
    });
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// Add a base cooked ahead in this slot. The slot stays type='empty' — a
// prepared-only dish (nothing eaten here) contributes to the shopping list and
// balance without the slot itself being an eaten meal (DEC-91).
export async function setCooksBaseOnSlot(spec: {
  slotId: number;
  cooksBaseRecipeId: number;
  cooksBaseServings: number;
}): Promise<void> {
  await insertSlotItem(getPool(), {
    slotId: spec.slotId,
    recipeId: spec.cooksBaseRecipeId,
    prepared: spec.cooksBaseServings,
    eaten: 0,
  });
}

// Append a dish to a slot, computing the next sort_order so repeated calls on
// one slot stay ordered.
async function insertSlotItem(
  db: pg.Pool | pg.PoolClient,
  item: {
    slotId: number;
    recipeId: number;
    prepared: number;
    eaten: number;
  },
): Promise<void> {
  await db.query(
    `insert into meal_plan_slot_items (slot_id, recipe_id, prepared, eaten, sort_order)
     values (
       $1, $2, $3, $4,
       coalesce(
         (select max(sort_order) + 1 from meal_plan_slot_items where slot_id = $1),
         0
       )
     )`,
    [item.slotId, item.recipeId, item.prepared, item.eaten],
  );
}

function enumerateDates(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const out: string[] = [];
  for (
    let cursor = new Date(start);
    cursor.getTime() <= end.getTime();
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    out.push(cursor.toISOString().slice(0, 10));
  }
  return out;
}
