import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import {
  STORAGE_LOCATIONS,
  type PlanSlotItem,
  type StorageLocation,
} from '../../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../config.ts';
import * as schema from '../db/schema/index.ts';
import { mealPlanSlotItems } from '../db/schema/meal-plans.ts';
import { recipeHealthScores } from '../db/schema/recipe-health.ts';
import { recipes } from '../db/schema/recipes.ts';
import { stockItems, stockReservations } from '../db/schema/storage.ts';
import type { Tx } from '../db/withTransaction.ts';

type DbHandle = NodePgDatabase<typeof schema> | Tx;

// Loads the dishes for a set of slots, joined to `recipes` for the denormalised
// fields the planner renders + the balance needs (`isBase`/`baseRecipeId`),
// and what each dish holds in storage now (FEAT-81).
// Ordered by `(slot, sort_order, id)` so each slot's items come back stable.
// Returned as a map keyed by slot id; slots with no items are simply absent.
export async function loadSlotItems(
  db: DbHandle,
  slotIds: readonly number[],
): Promise<Map<number, PlanSlotItem[]>> {
  const bySlot = new Map<number, PlanSlotItem[]>();
  if (slotIds.length === 0) return bySlot;

  const rows = await db
    .select({
      slotId: mealPlanSlotItems.slotId,
      id: mealPlanSlotItems.id,
      recipeId: mealPlanSlotItems.recipeId,
      prepared: mealPlanSlotItems.prepared,
      eaten: mealPlanSlotItems.eaten,
      frozen: mealPlanSlotItems.frozen,
      chilled: mealPlanSlotItems.chilled,
      fromStorage: mealPlanSlotItems.fromStorage,
      reserved: sql<string>`(select coalesce(sum(${stockReservations.amount}), 0)::numeric(10,3)::text from ${stockReservations} where ${stockReservations.slotItemId} = ${mealPlanSlotItems.id} and ${stockReservations.householdId} = ${CURRENT_HOUSEHOLD_ID})`,
      storageLocations: sql<
        string[]
      >`array(select distinct ${stockItems.location}::text from ${stockReservations} inner join ${stockItems} on ${stockItems.id} = ${stockReservations.stockItemId} where ${stockReservations.slotItemId} = ${mealPlanSlotItems.id} and ${stockReservations.householdId} = ${CURRENT_HOUSEHOLD_ID} order by 1)`,
      sortOrder: mealPlanSlotItems.sortOrder,
      recipeName: recipes.name,
      recipeImageUrl: recipes.imageUrl,
      isBase: recipes.isBase,
      baseRecipeId: recipes.baseRecipeId,
      isDeleted: recipes.isDeleted,
      healthScore: recipeHealthScores.score,
      healthScoreIsStale: recipeHealthScores.isStale,
    })
    .from(mealPlanSlotItems)
    .innerJoin(recipes, eq(mealPlanSlotItems.recipeId, recipes.id))
    .leftJoin(recipeHealthScores, eq(recipeHealthScores.recipeId, recipes.id))
    .where(inArray(mealPlanSlotItems.slotId, [...slotIds]))
    .orderBy(
      asc(mealPlanSlotItems.slotId),
      asc(mealPlanSlotItems.sortOrder),
      asc(mealPlanSlotItems.id),
    );

  for (const row of rows) {
    const item: PlanSlotItem = {
      id: row.id,
      recipeId: row.recipeId,
      recipeName: row.recipeName,
      recipeImageUrl: row.recipeImageUrl,
      isBase: row.isBase,
      baseRecipeId: row.baseRecipeId,
      isDeleted: row.isDeleted,
      prepared: row.prepared,
      eaten: row.eaten,
      frozen: row.frozen,
      chilled: row.chilled,
      fromStorage: row.fromStorage,
      reserved: Number(row.reserved),
      storageLocations: row.storageLocations.filter(isStorageLocation),
      healthScore:
        row.healthScore === null || row.healthScoreIsStale === null
          ? null
          : { score: row.healthScore, isStale: row.healthScoreIsStale },
      sortOrder: row.sortOrder,
    };
    const list = bySlot.get(row.slotId);
    if (list) list.push(item);
    else bySlot.set(row.slotId, [item]);
  }
  return bySlot;
}

function isStorageLocation(value: string): value is StorageLocation {
  return (STORAGE_LOCATIONS as readonly string[]).includes(value);
}
