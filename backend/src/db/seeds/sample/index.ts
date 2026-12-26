import { and, eq, sql } from 'drizzle-orm';

import { CURRENT_HOUSEHOLD_ID } from '../../../config.ts';
import {
  addDays,
  formatCivilDate,
  todayInLondon,
} from '../../../lib/date-utils.ts';
import {
  formatFixed3FromMilli,
  parseMilliFromFixed3,
} from '../../../lib/shopping-aggregation.ts';
import { replaceLineReservations } from '../../../lib/shopping-storage.ts';
import { generateEmptySlotsForRange } from '../../../lib/slot-generation.ts';
import {
  reconcileSlotItemReservations,
  storageNeedsFor,
} from '../../../lib/slot-reservations.ts';
import { changeStored } from '../../../lib/slot-storing.ts';
import {
  insertSlotItems,
  replaceSlotDiners,
} from '../../../lib/slot-writes.ts';
import { users } from '../../schema/auth.ts';
import { ingredients } from '../../schema/ingredients.ts';
import {
  mealPlans,
  mealPlanSlotItems,
  mealPlanSlots,
} from '../../schema/meal-plans.ts';
import { recipeHealthScores } from '../../schema/recipe-health.ts';
import {
  recipeComments,
  recipeRatings,
  relatedRecipes,
} from '../../schema/recipe-social.ts';
import {
  recipeIngredients,
  recipeMethod,
  recipeMethodIngredients,
  recipes,
  recipeSources,
  recipeTagLinks,
  recipeTags,
} from '../../schema/recipes.ts';
import {
  ingredientCategories,
  mealOccasions,
  preparationTypes,
  unitsOfMeasurement,
} from '../../schema/reference.ts';
import { shoppingListItems } from '../../schema/shopping-list.ts';
import { stockItems } from '../../schema/storage.ts';
import type { Tx } from '../../withTransaction.ts';
import { assertWipeable } from '../local-database.ts';
import { SAMPLE_INGREDIENTS } from './ingredients.ts';
import {
  COVERED_FROM_STORAGE,
  CURRENT_PLAN,
  longPlan,
  MARKED,
  PREVIOUS_PLAN,
  SAMPLE_STOCK,
  TICKED,
  type SamplePlan,
  type SampleSlot,
  type SampleStock,
} from './plans.ts';
import {
  largeLibrary,
  RECIPE_COMMENTS,
  RELATED_RECIPES,
  SAMPLE_RECIPES,
  type SampleRecipe,
} from './recipes.ts';

// A made-up household for local development and the UX walkthrough, with every
// state the screens show. Dates count from the day it's seeded, so its plan
// is current for the next few days; `seed:reset` makes a fresh one. Never part of the production seed (`runReferenceSeeds`).

export const SAMPLE_SIZES = ['normal', 'large'] as const;
export type SampleSize = (typeof SAMPLE_SIZES)[number];

const LARGE_LIBRARY = 120;

type Ids = ReadonlyMap<string, number>;

// A name the sample data gets wrong stops the seed, rather than leaving a gap.
function idOf(ids: Ids, name: string): number {
  const id = ids.get(name);
  if (id === undefined) throw new Error(`sample seed: no "${name}"`);
  return id;
}

function byName(rows: readonly { id: number; name: string }[]): Ids {
  return new Map(rows.map((row) => [row.name, row.id]));
}

function onlyId(rows: readonly { id: number }[]): number {
  const [row] = rows;
  if (!row) throw new Error('sample seed: insert returned no row');
  return row.id;
}

// Everything the household owns, recipe drafts and import Originals included
// (they go by cascade). It empties whole tables, not one household's rows,
// because there is only one (DEC-17). Accounts and reference data stay. So
// does the model usage record, which can hold real spending; ids start again,
// so its old rows may name a new recipe or draft.
export async function clearHousehold(tx: Tx): Promise<void> {
  await assertWipeable(tx);
  await tx.execute(sql`
    truncate table
      ${mealPlans}, ${stockItems}, ${recipes}, ${recipeTags},
      ${recipeSources}, ${ingredients}
    restart identity cascade
  `);
}

export async function isHouseholdEmpty(tx: Tx): Promise<boolean> {
  const result = await tx.execute<{ used: boolean }>(sql`
    select exists (select 1 from ${recipes} where household_id = ${CURRENT_HOUSEHOLD_ID})
      or exists (select 1 from ${ingredients} where household_id = ${CURRENT_HOUSEHOLD_ID})
      or exists (select 1 from ${mealPlans} where household_id = ${CURRENT_HOUSEHOLD_ID}) as used
  `);
  return result.rows[0]?.used === false;
}

// Returns how many accounts it had to work with. With none, nobody is a diner
// or a cook, and there are no ratings or comments.
export async function seedSampleHousehold(
  tx: Tx,
  size: SampleSize = 'normal',
): Promise<number> {
  const today = todayInLondon();
  const members = (
    await tx.select({ id: users.id }).from(users).orderBy(users.createdAt)
  ).map((user) => user.id);
  const library =
    size === 'large' ? largeLibrary(LARGE_LIBRARY) : SAMPLE_RECIPES;

  const ingredientIds = await seedIngredients(tx);
  const recipeIds = await seedRecipes(tx, {
    library,
    ingredientIds,
    members,
    today,
  });
  const names = library
    .slice(SAMPLE_RECIPES.length)
    .map((recipe) => recipe.name);
  const extraStock = names.slice(0, 25).map(
    (recipe, index): SampleStock => ({
      item: { recipe },
      location: 'freezer',
      quantity: (index % 4) + 1,
      added: -index - 1,
    }),
  );
  await seedStock(tx, [...SAMPLE_STOCK, ...extraStock], {
    ingredientIds,
    recipeIds,
    today,
  });

  const planContext = { library, recipeIds, ingredientIds, members, today };
  const previousId = await seedPlan(tx, PREVIOUS_PLAN, planContext);
  const current = size === 'large' ? longPlan(names) : CURRENT_PLAN;
  const currentId = await seedPlan(tx, current, planContext);

  const staples = new Set(
    SAMPLE_INGREDIENTS.filter((item) => item.staple).map((item) => item.name),
  );
  const previousNeeds = planNeeds(PREVIOUS_PLAN, library);
  await tickLines(tx, previousId, previousNeeds, ingredientIds, {
    ticked: [...previousNeeds.keys()].filter((name) => !staples.has(name)),
    marked: [],
  });
  const currentNeeds = planNeeds(current, library);
  await tickLines(tx, currentId, currentNeeds, ingredientIds, {
    ticked: TICKED,
    marked: MARKED,
  });
  for (const name of COVERED_FROM_STORAGE) {
    const need = needOf(currentNeeds, name);
    await replaceLineReservations(
      tx,
      currentId,
      idOf(ingredientIds, name),
      {
        neededMilli: need.milli,
        neededOn: formatCivilDate(addDays(today, need.firstDay)),
      },
      { kind: 'all' },
    );
  }
  return members.length;
}

async function seedIngredients(tx: Tx): Promise<Ids> {
  const categories = byName(await tx.select().from(ingredientCategories));
  const units = byName(await tx.select().from(unitsOfMeasurement));
  const rows = await tx
    .insert(ingredients)
    .values(
      SAMPLE_INGREDIENTS.map((item) => ({
        householdId: CURRENT_HOUSEHOLD_ID,
        name: item.name,
        categoryId: idOf(categories, item.category),
        defaultUnitId: idOf(units, item.unit),
        isPlant: item.isPlant,
        averageShelfLifeDays: item.shelfLifeDays ?? null,
        stapleState: item.staple?.state ?? null,
        stapleLocation: item.staple?.location ?? null,
      })),
    )
    .returning({ id: ingredients.id, name: ingredients.name });
  return byName(rows);
}

// A plain drawing of a plate. It's inline, so it needs no network and the
// app's security policy allows it.
function picture(colour: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#e8e0d4"/><circle cx="200" cy="150" r="120" fill="#fff"/><circle cx="200" cy="150" r="88" fill="#${colour}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

async function seedRecipes(
  tx: Tx,
  context: {
    library: readonly SampleRecipe[];
    ingredientIds: Ids;
    members: readonly string[];
    today: Date;
  },
): Promise<Ids> {
  const { library, ingredientIds, members, today } = context;
  const preps = byName(await tx.select().from(preparationTypes));

  const sourceNames = new Set(library.flatMap((r) => r.source?.name ?? []));
  const sourceIds = byName(
    await tx
      .insert(recipeSources)
      .values(
        [...sourceNames].map((name) => ({
          householdId: CURRENT_HOUSEHOLD_ID,
          name,
        })),
      )
      .returning({ id: recipeSources.id, name: recipeSources.name }),
  );
  const tagNames = new Set(library.flatMap((r) => r.tags ?? []));
  const tagIds = byName(
    await tx
      .insert(recipeTags)
      .values(
        [...tagNames].map((name) => ({
          householdId: CURRENT_HOUSEHOLD_ID,
          name,
        })),
      )
      .returning({ id: recipeTags.id, name: recipeTags.name }),
  );

  const recipeIds = new Map<string, number>();
  for (const [index, recipe] of library.entries()) {
    // Before last week's plan, which already uses them.
    const added = addDays(today, index - library.length - 30);
    const [calories, protein, carbs, fat, saturatedFat, fibre, sugar, salt] =
      recipe.nutrition ?? [];
    const recipeId = onlyId(
      await tx
        .insert(recipes)
        .values({
          householdId: CURRENT_HOUSEHOLD_ID,
          name: recipe.name,
          description: recipe.description ?? null,
          imageUrl: recipe.colour ? picture(recipe.colour) : null,
          baseServings: recipe.servings,
          activeTimeMins: recipe.times?.[0] ?? null,
          totalTimeMins: recipe.times?.[1] ?? null,
          sourceId: recipe.source ? idOf(sourceIds, recipe.source.name) : null,
          sourceUrl: recipe.source?.url ?? null,
          sourceDetail: recipe.source?.detail ?? null,
          caloriesPerServing: calories ?? null,
          proteinPerServing: protein ?? null,
          carbsPerServing: carbs ?? null,
          fatPerServing: fat ?? null,
          saturatedFatPerServing: saturatedFat ?? null,
          fibrePerServing: fibre ?? null,
          sugarPerServing: sugar ?? null,
          saltPerServing: salt ?? null,
          nutritionIsEstimated: recipe.nutritionIsEstimated ?? false,
          addedByUserId: members[index % Math.max(members.length, 1)] ?? null,
          dateAdded: added,
          dateLastUpdated: added,
          isDeleted: recipe.isDeleted ?? false,
          isBase: recipe.isBase ?? false,
          baseRecipeId:
            recipe.baseRecipe === undefined
              ? null
              : idOf(recipeIds, recipe.baseRecipe),
        })
        .returning({ id: recipes.id }),
    );
    recipeIds.set(recipe.name, recipeId);

    if (recipe.lines.length > 0) {
      await tx.insert(recipeIngredients).values(
        recipe.lines.map((entry) => ({
          recipeId,
          ingredientId: idOf(ingredientIds, entry.ingredient),
          quantity: String(entry.quantity),
          prepTypeId: entry.prep ? idOf(preps, entry.prep) : null,
          isOptional: entry.isOptional ?? false,
        })),
      );
    }
    await seedMethod(tx, recipeId, recipe, ingredientIds);

    if (recipe.tags && recipe.tags.length > 0) {
      await tx
        .insert(recipeTagLinks)
        .values(
          recipe.tags.map((tag) => ({ recipeId, tagId: idOf(tagIds, tag) })),
        );
    }
    if (recipe.health) {
      await tx.insert(recipeHealthScores).values({
        recipeId,
        score: recipe.health.score,
        summary: recipe.health.summary,
        suggestion: recipe.health.suggestion ?? null,
        model: 'sample',
        isStale: recipe.health.isStale ?? false,
      });
    }
    const ratings = members.flatMap((userId, member) => {
      const rating = recipe.ratings?.[member];
      return rating === undefined ? [] : [{ recipeId, userId, rating }];
    });
    if (ratings.length > 0) await tx.insert(recipeRatings).values(ratings);
  }

  await tx.insert(relatedRecipes).values(
    RELATED_RECIPES.map(([one, two]) => {
      const ids = [idOf(recipeIds, one), idOf(recipeIds, two)];
      return {
        recipeOneId: Math.min(...ids),
        recipeTwoId: Math.max(...ids),
      };
    }),
  );
  const comments = RECIPE_COMMENTS.flatMap(({ recipe, member, comment }) => {
    const userId = members[member];
    return userId === undefined
      ? []
      : [{ recipeId: idOf(recipeIds, recipe), userId, comment }];
  });
  if (comments.length > 0) await tx.insert(recipeComments).values(comments);
  return recipeIds;
}

async function seedMethod(
  tx: Tx,
  recipeId: number,
  recipe: SampleRecipe,
  ingredientIds: Ids,
): Promise<void> {
  const onRecipe = new Set(recipe.lines.map((entry) => entry.ingredient));
  for (const [index, step] of recipe.method.entries()) {
    const methodStepId = onlyId(
      await tx
        .insert(recipeMethod)
        .values({
          recipeId,
          stepNumber: index + 1,
          instruction: step.instruction,
          tip: step.tip ?? null,
          safetyNote: step.safetyNote ?? null,
          prepAhead: step.prepAhead ?? null,
        })
        .returning({ id: recipeMethod.id }),
    );
    const links = (step.uses ?? []).map((use) => {
      const name = typeof use === 'string' ? use : use.ingredient;
      if (!onRecipe.has(name)) {
        throw new Error(`sample seed: "${name}" isn't in "${recipe.name}"`);
      }
      return {
        methodStepId,
        ingredientId: idOf(ingredientIds, name),
        quantity: typeof use === 'string' ? null : String(use.quantity),
      };
    });
    if (links.length > 0) {
      await tx.insert(recipeMethodIngredients).values(links);
    }
  }
}

async function seedStock(
  tx: Tx,
  stock: readonly SampleStock[],
  context: { ingredientIds: Ids; recipeIds: Ids; today: Date },
): Promise<void> {
  const { ingredientIds, recipeIds, today } = context;
  await tx.insert(stockItems).values(
    stock.map(({ item, location, quantity, added, useBy }) => ({
      householdId: CURRENT_HOUSEHOLD_ID,
      location,
      ingredientId:
        'ingredient' in item ? idOf(ingredientIds, item.ingredient) : null,
      recipeId: 'recipe' in item ? idOf(recipeIds, item.recipe) : null,
      quantity: String(quantity),
      addedOn: addDays(today, added),
      useBy: useBy === undefined ? null : addDays(today, useBy),
    })),
  );
}

interface PlanContext {
  recipeIds: Ids;
  members: readonly string[];
  today: Date;
}

async function seedPlan(
  tx: Tx,
  plan: SamplePlan,
  context: PlanContext,
): Promise<number> {
  const { members, today } = context;
  const startDate = addDays(today, plan.startDay);
  const endDate = addDays(today, plan.endDay);
  const planId = onlyId(
    await tx
      .insert(mealPlans)
      .values({
        householdId: CURRENT_HOUSEHOLD_ID,
        createdByUserId: members[0] ?? null,
        startDate,
        endDate,
      })
      .returning({ id: mealPlans.id }),
  );
  const occasionIds = byName(await tx.select().from(mealOccasions));
  await generateEmptySlotsForRange(tx, planId, startDate, endDate, [
    ...occasionIds.values(),
  ]);
  for (const slot of plan.slots) {
    await seedSlot(tx, planId, idOf(occasionIds, slot.occasion), slot, context);
  }
  return planId;
}

async function seedSlot(
  tx: Tx,
  planId: number,
  occasionId: number,
  slot: SampleSlot,
  { recipeIds, members, today }: PlanContext,
): Promise<void> {
  const date = addDays(today, slot.day);
  const leftoversSource = slot.leftoversSource ?? null;
  const slotId = onlyId(
    await tx
      .update(mealPlanSlots)
      .set({
        slotType: slot.type,
        leftoversSource,
        guestCount: slot.guests ?? 0,
        comment: slot.comment ?? null,
        chefUserId:
          slot.type === 'recipe'
            ? (members[Math.abs(slot.day) % Math.max(members.length, 1)] ??
              null)
            : null,
      })
      .where(
        and(
          eq(mealPlanSlots.planId, planId),
          eq(mealPlanSlots.date, date),
          eq(mealPlanSlots.occasionId, occasionId),
        ),
      )
      .returning({ id: mealPlanSlots.id }),
  );

  const diners = slot.diners ?? 'everyone';
  await replaceSlotDiners(
    tx,
    slotId,
    diners === 'nobody'
      ? []
      : diners === 'first'
        ? members.slice(0, 1)
        : members,
  );

  const dishes = slot.dishes ?? [];
  const items = dishes.map((dish, sortOrder) => ({
    recipeId: idOf(recipeIds, dish.recipe),
    prepared: dish.prepared,
    eaten: dish.eaten,
    fromStorage: dish.fromStorage ?? 0,
    sortOrder,
  }));
  const itemIds = await insertSlotItems(tx, slotId, items);

  for (const dish of dishes) {
    if (dish.frozen === undefined) continue;
    const recipeId = idOf(recipeIds, dish.recipe);
    const slotItemId = itemIds.get(recipeId);
    if (slotItemId === undefined) continue;
    // Stored on the day it was cooked.
    await changeStored(
      tx,
      { slotItemId, recipeId, location: 'freezer', from: 0, to: dish.frozen },
      date,
    );
    await tx
      .update(mealPlanSlotItems)
      .set({ frozen: dish.frozen })
      .where(eq(mealPlanSlotItems.id, slotItemId));
  }

  const needs = await storageNeedsFor(tx, {
    leftoversSource,
    items,
    itemIds,
    date,
  });
  await reconcileSlotItemReservations(tx, planId, needs, today);
}

interface Need {
  milli: bigint;
  firstDay: number;
}

// What a plan's list asks for, by ingredient. The list resets a tick whose
// amount doesn't match its own total, and the seed's test reads the list to
// check that none does.
function planNeeds(
  plan: SamplePlan,
  library: readonly SampleRecipe[],
): Map<string, Need> {
  const recipeByName = new Map(library.map((recipe) => [recipe.name, recipe]));
  const needs = new Map<string, Need>();
  for (const slot of plan.slots) {
    for (const dish of slot.dishes ?? []) {
      const recipe = recipeByName.get(dish.recipe);
      if (!recipe || dish.prepared === 0) continue;
      for (const entry of recipe.lines) {
        const amount = (entry.quantity * dish.prepared) / recipe.servings;
        const need = needs.get(entry.ingredient);
        needs.set(entry.ingredient, {
          milli: (need?.milli ?? 0n) + parseMilliFromFixed3(amount.toFixed(3)),
          firstDay: Math.min(need?.firstDay ?? slot.day, slot.day),
        });
      }
    }
  }
  return needs;
}

function needOf(needs: ReadonlyMap<string, Need>, name: string): Need {
  const need = needs.get(name);
  if (!need) throw new Error(`sample seed: the plan doesn't need "${name}"`);
  return need;
}

async function tickLines(
  tx: Tx,
  planId: number,
  needs: ReadonlyMap<string, Need>,
  ingredientIds: Ids,
  lines: { ticked: readonly string[]; marked: readonly string[] },
): Promise<void> {
  const row = (name: string, isMarked: boolean) => ({
    planId,
    ingredientId: idOf(ingredientIds, name),
    isChecked: true,
    isMarked,
    lastCheckedQuantity: formatFixed3FromMilli(needOf(needs, name).milli),
  });
  await tx
    .insert(shoppingListItems)
    .values([
      ...lines.ticked.map((name) => row(name, false)),
      ...lines.marked.map((name) => row(name, true)),
    ]);
}
