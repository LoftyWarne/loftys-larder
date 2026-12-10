import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';

import {
  defaultUseBy,
  type StorageLocation,
  type UseByTarget,
} from '../../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../config.ts';
import { ingredients } from '../db/schema/ingredients.ts';
import { stockItems } from '../db/schema/storage.ts';
import type { Tx } from '../db/withTransaction.ts';
import { parseCivilDate } from './date-utils.ts';

// Adding Stock items (DEC-118), from the Storage screen or a Storage Review.

export function assertAddedOnNotFuture(addedOn: string, today: Date): void {
  if (parseCivilDate(addedOn) > today) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'An item can’t be added after today',
      cause: { code: 'STOCK_ADDED_ON_FUTURE' },
    });
  }
}

// Loads an ingredient that can be held as stock: it exists and isn't a Staple.
export async function loadStockableIngredient(
  tx: Tx,
  ingredientId: number,
): Promise<UseByTarget> {
  const [row] = await tx
    .select({
      averageShelfLifeDays: ingredients.averageShelfLifeDays,
      stapleState: ingredients.stapleState,
    })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.id, ingredientId),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    )
    // Holds off the ingredient's delete or unit change until the item is in,
    // so their storage guards see it.
    .for('key share');
  if (!row) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Ingredient not found',
      cause: { code: 'STOCK_TARGET_NOT_FOUND' },
    });
  }
  if (row.stapleState !== null) {
    throw new TRPCError({
      code: 'CONFLICT',
      message: 'A Staple is tracked by its state, not as stock',
      cause: { code: 'STOCK_INGREDIENT_IS_STAPLE' },
    });
  }
  return {
    kind: 'ingredient',
    averageShelfLifeDays: row.averageShelfLifeDays,
  };
}

export async function insertStockItem(
  tx: Tx,
  item: {
    target: { ingredientId: number } | { recipeId: number };
    useByTarget: UseByTarget;
    location: StorageLocation;
    quantity: string;
    addedOn: string;
    // Undefined takes the default Use-by. Only the Fridge has one.
    useBy?: string | null | undefined;
  },
): Promise<number> {
  let useBy: string | null = null;
  if (item.location === 'fridge') {
    useBy =
      item.useBy === undefined
        ? defaultUseBy(item.addedOn, item.useByTarget)
        : item.useBy;
  }
  const [row] = await tx
    .insert(stockItems)
    .values({
      householdId: CURRENT_HOUSEHOLD_ID,
      location: item.location,
      ingredientId:
        'ingredientId' in item.target ? item.target.ingredientId : null,
      recipeId: 'recipeId' in item.target ? item.target.recipeId : null,
      quantity: item.quantity,
      addedOn: parseCivilDate(item.addedOn),
      useBy: useBy === null ? null : parseCivilDate(useBy),
    })
    .returning({ id: stockItems.id });
  if (!row) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Insert returned no row',
    });
  }
  return row.id;
}
