import { TRPCError } from '@trpc/server';
import { and, eq, isNotNull, sql } from 'drizzle-orm';

import type {
  StapleState,
  StorageLocation,
} from '../../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../config.ts';
import { ingredients } from '../db/schema/ingredients.ts';
import {
  ingredientCategories,
  unitsOfMeasurement,
} from '../db/schema/reference.ts';
import { shoppingListItems } from '../db/schema/shopping-list.ts';
import { stockItems, stockReservations } from '../db/schema/storage.ts';
import type { Tx } from '../db/withTransaction.ts';
import { todayInLondon } from './date-utils.ts';
import { settleReservations } from './stock-settlement.ts';

// Staples (DEC-118): a state on an ingredient, kept in one Storage location,
// never a Stock item. The state is household-wide, so every plan's list sees
// the same one.

export interface Staple {
  ingredientId: number;
  name: string;
  category: { id: number; name: string };
  unitId: number;
  unitName: string;
  state: StapleState;
  location: StorageLocation;
}

export function needsRestock(state: StapleState): boolean {
  return state === 'running_low' || state === 'out';
}

export async function loadStaples(tx: Tx): Promise<Map<number, Staple>> {
  const rows = await tx
    .select({
      ingredientId: ingredients.id,
      name: ingredients.name,
      categoryId: ingredientCategories.id,
      categoryName: ingredientCategories.name,
      unitId: unitsOfMeasurement.id,
      unitName: unitsOfMeasurement.name,
      state: ingredients.stapleState,
      location: ingredients.stapleLocation,
    })
    .from(ingredients)
    .innerJoin(
      unitsOfMeasurement,
      eq(unitsOfMeasurement.id, ingredients.defaultUnitId),
    )
    .innerJoin(
      ingredientCategories,
      eq(ingredientCategories.id, ingredients.categoryId),
    )
    .where(
      and(
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
        isNotNull(ingredients.stapleState),
      ),
    );

  const staples = new Map<number, Staple>();
  for (const row of rows) {
    if (row.state === null || row.location === null) continue;
    staples.set(row.ingredientId, {
      ingredientId: row.ingredientId,
      name: row.name,
      category: { id: row.categoryId, name: row.categoryName },
      unitId: row.unitId,
      unitName: row.unitName,
      state: row.state,
      location: row.location,
    });
  }
  return staples;
}

// Locks the ingredient's row and reads its Staple state, null when it isn't a
// Staple. The lock serialises ticks on two plans' lists, so each stores the
// state it really replaced.
export async function lockStapleState(
  tx: Tx,
  ingredientId: number,
): Promise<StapleState | null> {
  const [row] = await tx
    .select({ state: ingredients.stapleState })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.id, ingredientId),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    )
    .for('no key update');
  return row?.state ?? null;
}

// The one side effect a tick has (DEC-118). Ticking a running-low or out
// Staple restocks it and returns the state it replaced, to keep on the check
// row. Ticking one already in stock keeps whatever was stored, so a replayed
// tick doesn't forget. Unticking puts the stored state back. Returns the
// Staple's state now, and what the check row should hold.
export async function applyStapleTick(
  tx: Tx,
  ingredientId: number,
  state: StapleState,
  isChecked: boolean,
  storedReplaced: StapleState | null,
): Promise<{ state: StapleState; replacedState: StapleState | null }> {
  if (isChecked) {
    if (!needsRestock(state)) return { state, replacedState: storedReplaced };
    await setState(tx, ingredientId, 'in_stock');
    return { state: 'in_stock', replacedState: state };
  }
  if (storedReplaced !== null) {
    await setState(tx, ingredientId, storedReplaced);
    if (needsRestock(storedReplaced)) await clearStapleTicks(tx, ingredientId);
  }
  return { state: storedReplaced ?? state, replacedState: null };
}

// A Staple that has run low or out needs buying again, so a tick made before
// that no longer means bought. Every write that leaves one low or out calls
// this. Unticks it on every plan, and forgets the replaced state, which an
// untick would otherwise put back over the new one. The caller holds the
// ingredient's row lock, as a tick does.
export async function clearStapleTicks(
  tx: Tx,
  ingredientId: number,
): Promise<void> {
  await tx
    .update(shoppingListItems)
    .set({
      isChecked: false,
      isMarked: false,
      lastCheckedQuantity: null,
      replacedStapleState: null,
    })
    .where(
      and(
        eq(shoppingListItems.ingredientId, ingredientId),
        eq(shoppingListItems.isChecked, true),
      ),
    );
}

async function setState(
  tx: Tx,
  ingredientId: number,
  state: StapleState,
): Promise<void> {
  await tx
    .update(ingredients)
    .set({ stapleState: state })
    .where(
      and(
        eq(ingredients.id, ingredientId),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
        isNotNull(ingredients.stapleState),
      ),
    );
}

// Marks, moves or unmarks a Staple (DEC-118). A Staple is never a Stock item,
// so marking a held ingredient deletes its Stock items, which releases their
// Reservations, once the cook has agreed. Moving keeps the state, and a new
// Staple starts in stock, unless `state` sets one.
export async function applyStapleLocation(
  tx: Tx,
  id: number,
  location: StorageLocation | null,
  deleteStock: boolean,
  state?: StapleState,
): Promise<void> {
  if (location === null) {
    await tx
      .update(ingredients)
      .set({ stapleState: null, stapleLocation: null })
      .where(
        and(
          eq(ingredients.id, id),
          eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
        ),
      );
    return;
  }

  // Settling locks Reservations before Stock items, the order every storage
  // path takes. The ingredient's row lock then holds off a Stock item being
  // added meanwhile.
  await settleReservations(tx, todayInLondon());
  const [current] = await tx
    .select({ stapleState: ingredients.stapleState })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.id, id),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    )
    .for('update');
  if (!current) return;

  if (current.stapleState === null) {
    const [held] = await tx
      .select({
        stockItems: sql<number>`count(distinct ${stockItems.id})::int`,
        reservations: sql<number>`count(${stockReservations.id})::int`,
      })
      .from(stockItems)
      .leftJoin(
        stockReservations,
        and(
          eq(stockReservations.stockItemId, stockItems.id),
          eq(stockReservations.householdId, CURRENT_HOUSEHOLD_ID),
        ),
      )
      .where(
        and(
          eq(stockItems.ingredientId, id),
          eq(stockItems.householdId, CURRENT_HOUSEHOLD_ID),
        ),
      );
    if (held && held.stockItems > 0) {
      if (!deleteStock) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'The ingredient is held in storage',
          cause: {
            code: 'INGREDIENT_STAPLE_HAS_STOCK',
            stockItems: held.stockItems,
            reservations: held.reservations,
          },
        });
      }
      await tx
        .delete(stockItems)
        .where(
          and(
            eq(stockItems.ingredientId, id),
            eq(stockItems.householdId, CURRENT_HOUSEHOLD_ID),
          ),
        );
    }
  }

  await tx
    .update(ingredients)
    .set({
      stapleLocation: location,
      stapleState: state ?? current.stapleState ?? 'in_stock',
    })
    .where(
      and(
        eq(ingredients.id, id),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    );
}
