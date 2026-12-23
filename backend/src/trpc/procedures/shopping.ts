import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';

import {
  confirmReviewItemInputSchema,
  dismissStorageGlanceInputSchema,
  getShoppingListForPlanInputSchema,
  getShoppingListForPlanResultSchema,
  reviewItemResultSchema,
  setLineReservationsInputSchema,
  setLineReservationsResultSchema,
  skipReviewItemInputSchema,
  toggleShoppingItemCheckedInputSchema,
  toggleShoppingItemCheckedResultSchema,
  type GetShoppingListForPlanResult,
  type ReviewItemResult,
  type SetLineReservationsResult,
  type ShoppingListCategory,
  type ShoppingListLine,
  type ShoppingStapleLine,
  type StapleState,
  type ToggleShoppingItemCheckedResult,
} from '../../../../shared/src/index.ts';
import { CURRENT_HOUSEHOLD_ID } from '../../config.ts';
import { ingredients } from '../../db/schema/ingredients.ts';
import {
  mealPlans,
  mealPlanSlotItems,
  mealPlanSlots,
} from '../../db/schema/meal-plans.ts';
import {
  ingredientCategories,
  unitsOfMeasurement,
} from '../../db/schema/reference.ts';
import { recipeIngredients, recipes } from '../../db/schema/recipes.ts';
import { shoppingListItems } from '../../db/schema/shopping-list.ts';
import { stockReservations } from '../../db/schema/storage.ts';
import { makeWithTransaction, type Tx } from '../../db/withTransaction.ts';
import {
  formatCivilDate,
  parseCivilDate,
  todayInLondon,
} from '../../lib/date-utils.ts';
import {
  aggregateContributions,
  compareIgnoreCase,
  formatFixed3FromMilli,
  parseMilliFromFixed3,
  type AggregatedShoppingListCategory,
  type AggregatedShoppingListLine,
  type ShoppingContribution,
} from '../../lib/shopping-aggregation.ts';
import {
  availableToLine,
  sortInDrawOrder,
  type HeldItem,
} from '../../lib/shopping-holdings.ts';
import {
  lineReservedMilli,
  loadLineHoldings,
  loadUsedFromStorage,
  reconcileLineReservations,
  replaceLineReservations,
  type LineNeed,
} from '../../lib/shopping-storage.ts';
import {
  applyStapleLocation,
  applyStapleTick,
  clearStapleTicks,
  loadStaples,
  lockStapleState,
  needsRestock,
  type Staple,
} from '../../lib/staples.ts';
import {
  assertAddedOnNotFuture,
  insertStockItem,
  loadStockableIngredient,
} from '../../lib/stock-items.ts';
import { settleReservations } from '../../lib/stock-settlement.ts';
import { protectedProcedure, router } from '../init.ts';

export const shoppingRouter = router({
  getForPlan: protectedProcedure
    .input(getShoppingListForPlanInputSchema)
    .output(getShoppingListForPlanResultSchema)
    .query(async ({ ctx, input }): Promise<GetShoppingListForPlanResult> => {
      const today = todayInLondon();
      const withTransaction = makeWithTransaction(ctx.db);
      // The aggregation read also writes — settling (cross-cutting #23),
      // releasing line Reservations the plan no longer needs, lazy-create
      // (DEC-30) and the quantity-bound check-state reset (DEC-31). One
      // transaction keeps concurrent first-reads from racing on the
      // `shopping_list_items` insert (cross-cutting concern #13).
      return await withTransaction(async (tx) => {
        await settleReservations(tx, today);
        const planRow = await loadHouseholdPlan(tx, input.planId);

        const contribs = await selectPreparedContributions(tx, planRow.id);

        // A pure sum per ingredient (DEC-18). Storage and Staples are a
        // second step, never folded into it.
        const aggregated = aggregateContributions(contribs, {
          planStart: planRow.startDate,
        });

        const staples = await loadStaples(tx);
        const { toBuy, staplesNeeded } = splitOffStaples(aggregated, staples);

        // Read before the Reservations, so that a confirmation landing between
        // the two is never mistaken for a line that has changed.
        const existingRows = await loadCheckRows(tx, planRow.id);
        const used = new Map(
          existingRows.map((row) => [
            row.ingredientId,
            parseMilliFromFixed3(row.usedFromStorage),
          ]),
        );
        const needs = new Map<number, LineNeed>();
        for (const cat of toBuy) {
          for (const line of cat.lines) {
            needs.set(line.ingredient.id, lineNeed(line, used));
          }
        }
        await reconcileLineReservations(tx, planRow.id, needs);
        const holdings = await loadLineHoldings(tx, planRow.id, [
          ...needs.keys(),
        ]);
        const withStorage = decorateWithStorage(toBuy, holdings, used);

        const lineTotals = new Map<number, string>();
        for (const cat of withStorage) {
          for (const line of cat.lines) {
            lineTotals.set(line.ingredient.id, line.leftToBuy);
          }
        }
        for (const line of staplesNeeded.values()) {
          lineTotals.set(line.ingredient.id, line.totalQuantity);
        }
        const checkRows = await reconcileCheckState(
          tx,
          planRow.id,
          lineTotals,
          existingRows,
        );

        const isCurrent = planRow.endDate >= today;
        return {
          planId: planRow.id,
          categories: placeStaples(
            decorateWithCheckState(withStorage, checkRows),
            staples,
            staplesNeeded,
            checkRows,
            isCurrent,
          ),
          showStorageGlance: planRow.storageGlanceDismissedAt === null,
        };
      });
    }),

  toggleChecked: protectedProcedure
    .input(toggleShoppingItemCheckedInputSchema)
    .output(toggleShoppingItemCheckedResultSchema)
    .mutation(
      async ({ ctx, input }): Promise<ToggleShoppingItemCheckedResult> => {
        const today = todayInLondon();
        const withTransaction = makeWithTransaction(ctx.db);
        return await withTransaction(async (tx) => {
          await settleReservations(tx, today);
          const planRow = await loadHouseholdPlan(tx, input.planId);
          const stapleState = await lockStapleState(tx, input.ingredientId);

          // Re-run the contribution SQL scoped to one ingredient so the
          // total we stamp is the server's authoritative current total
          // (DEC-31). A client-supplied quantity would let stale snapshots
          // poison the reset invariant. Zero rows here means the ingredient
          // no longer participates in the plan — refuse rather than plant
          // an orphan `shopping_list_items` row. A Staple can be on the list
          // without the plan needing it, to restock.
          const contributions = await selectIngredientContributions(
            tx,
            planRow.id,
            input.ingredientId,
          );
          if (contributions.length === 0 && stapleState === null) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'Ingredient does not contribute to this plan',
              cause: { code: 'SHOPPING_INGREDIENT_NOT_IN_PLAN' },
            });
          }

          // An ordinary line's tick records what's left to buy, so reserving
          // more from storage afterwards resets it. A Staple has no Stock
          // items, so its tick records the plan's amount, or nothing when
          // it's listed only to restock.
          let lastCheckedQuantity: string | null = null;
          if (input.isChecked && contributions.length > 0) {
            const total = parseMilliFromFixed3(
              computeIngredientTotal(contributions, planRow.startDate),
            );
            let covered = 0n;
            if (stapleState === null) {
              const used = await loadUsedFromStorage(tx, planRow.id);
              covered =
                (used.get(input.ingredientId) ?? 0n) +
                (await lineReservedMilli(tx, planRow.id, input.ingredientId));
            }
            lastCheckedQuantity = formatFixed3FromMilli(
              lessCovered(total, covered),
            );
          }

          const [existing] = await tx
            .select({
              isChecked: shoppingListItems.isChecked,
              isMarked: shoppingListItems.isMarked,
              addedToStorage: shoppingListItems.addedToStorage,
              replacedStapleState: shoppingListItems.replacedStapleState,
            })
            .from(shoppingListItems)
            .where(
              and(
                eq(shoppingListItems.planId, planRow.id),
                eq(shoppingListItems.ingredientId, input.ingredientId),
              ),
            )
            .for('update');

          // Ticks move no stock. A Staple's restock is the one exception.
          const staple =
            stapleState === null
              ? null
              : await applyStapleTick(
                  tx,
                  input.ingredientId,
                  stapleState,
                  input.isChecked,
                  existing?.replacedStapleState ?? null,
                );
          const replacedStapleState = staple?.replacedState ?? null;

          // A Staple's tick has already restocked it, and an added line has
          // already been reviewed, so neither can be marked.
          const isMarked =
            input.isChecked &&
            stapleState === null &&
            !(existing?.addedToStorage ?? false) &&
            (input.isMarked ?? existing?.isMarked ?? false);

          await tx
            .insert(shoppingListItems)
            .values({
              planId: planRow.id,
              ingredientId: input.ingredientId,
              isChecked: input.isChecked,
              isMarked,
              lastCheckedQuantity,
              replacedStapleState,
            })
            .onConflictDoUpdate({
              target: [
                shoppingListItems.planId,
                shoppingListItems.ingredientId,
              ],
              set: {
                isChecked: input.isChecked,
                isMarked,
                lastCheckedQuantity,
                replacedStapleState,
              },
            });

          return {
            planId: planRow.id,
            ingredientId: input.ingredientId,
            isChecked: input.isChecked,
            isMarked,
            staple,
          };
        });
      },
    ),

  setLineReservations: protectedProcedure
    .input(setLineReservationsInputSchema)
    .output(setLineReservationsResultSchema)
    .mutation(async ({ ctx, input }): Promise<SetLineReservationsResult> => {
      const today = todayInLondon();
      const withTransaction = makeWithTransaction(ctx.db);
      return await withTransaction(async (tx) => {
        await settleReservations(tx, today);
        const planRow = await loadHouseholdPlan(tx, input.planId);
        const contributions = await selectIngredientContributions(
          tx,
          planRow.id,
          input.ingredientId,
        );
        if (contributions.length === 0) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Ingredient does not contribute to this plan',
            cause: { code: 'SHOPPING_INGREDIENT_NOT_IN_PLAN' },
          });
        }
        const aggregated = aggregateContributions(contributions, {
          planStart: planRow.startDate,
        });
        const line = aggregated[0]?.lines[0];
        if (!line) {
          throw new Error(
            'shopping.setLineReservations: no line for a non-empty contribution set',
          );
        }
        const reserved = await replaceLineReservations(
          tx,
          planRow.id,
          input.ingredientId,
          lineNeed(line, await loadUsedFromStorage(tx, planRow.id)),
          input.choice,
        );
        return {
          planId: planRow.id,
          ingredientId: input.ingredientId,
          reserved: formatFixed3FromMilli(reserved),
        };
      });
    }),

  // Confirms one item of the plan's Storage Review (DEC-118). An amount
  // becomes a Stock item, with what the plan still needs reserved from it. A
  // Staple takes its location and state.
  confirmReviewItem: protectedProcedure
    .input(confirmReviewItemInputSchema)
    .output(reviewItemResultSchema)
    .mutation(async ({ ctx, input }): Promise<ReviewItemResult> => {
      const { ingredientId, outcome } = input;
      const today = todayInLondon();
      if (outcome.kind === 'amount') {
        assertAddedOnNotFuture(outcome.addedOn, today);
      }
      const withTransaction = makeWithTransaction(ctx.db);
      return await withTransaction(async (tx) => {
        await settleReservations(tx, today);
        const planRow = await loadHouseholdPlan(tx, input.planId);
        // Makes a second confirmation, or a tick, wait for this one.
        const stapleState = await lockIngredient(tx, ingredientId);

        const rowWhere = and(
          eq(shoppingListItems.planId, planRow.id),
          eq(shoppingListItems.ingredientId, ingredientId),
        );
        const [row] = await tx
          .select({
            isChecked: shoppingListItems.isChecked,
            isMarked: shoppingListItems.isMarked,
            addedToStorage: shoppingListItems.addedToStorage,
            usedFromStorage: shoppingListItems.usedFromStorage,
          })
          .from(shoppingListItems)
          .where(rowWhere);
        const contributions = await selectIngredientContributions(
          tx,
          planRow.id,
          ingredientId,
        );
        const line =
          contributions.length === 0
            ? undefined
            : aggregateContributions(contributions, {
                planStart: planRow.startDate,
              })[0]?.lines[0];
        // Only while it's still a line to buy. The plan may have dropped it, or
        // it may have become a Staple.
        const alreadyAdded =
          (row?.addedToStorage ?? false) &&
          line !== undefined &&
          stapleState === null;
        const waiting = row !== undefined && row.isChecked && row.isMarked;
        if (alreadyAdded || (input.source === 'marked' && !waiting)) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'This has already been reviewed',
            cause: { code: 'SHOPPING_ALREADY_REVIEWED' },
          });
        }

        // A mark is done with, whatever else happens to the row.
        let check: Partial<typeof shoppingListItems.$inferInsert> = {
          isMarked: false,
        };
        // A Staple the plan doesn't use is listed while it needs restocking.
        const isListed =
          line !== undefined ||
          (outcome.kind === 'staple' && needsRestock(outcome.state));

        if (outcome.kind === 'staple') {
          await applyStapleLocation(
            tx,
            ingredientId,
            outcome.location,
            outcome.deleteStock ?? false,
            outcome.state,
          );
          if (needsRestock(outcome.state)) {
            await clearStapleTicks(tx, ingredientId);
          }
          // Bought, so ticked if it's listed. The state was chosen here, so
          // unticking has none to put back.
          check = {
            isMarked: false,
            addedToStorage: false,
            isChecked: isListed,
            lastCheckedQuantity: line?.totalQuantity ?? null,
            replacedStapleState: null,
          };
        } else {
          const useByTarget = await loadStockableIngredient(tx, ingredientId);
          const stockItemId = await insertStockItem(tx, {
            target: { ingredientId },
            useByTarget,
            location: outcome.location,
            quantity: outcome.quantity,
            addedOn: outcome.addedOn,
            useBy: outcome.useBy,
          });
          if (line) {
            const need = lineNeed(
              line,
              new Map([
                [
                  ingredientId,
                  parseMilliFromFixed3(row?.usedFromStorage ?? '0'),
                ],
              ]),
            );
            const left = lessCovered(
              need.neededMilli,
              await lineReservedMilli(tx, planRow.id, ingredientId),
            );
            const added = parseMilliFromFixed3(outcome.quantity);
            const reserve = added < left ? added : left;
            if (reserve > 0n) {
              await tx.insert(stockReservations).values({
                householdId: CURRENT_HOUSEHOLD_ID,
                stockItemId,
                planId: planRow.id,
                ingredientId,
                amount: formatFixed3FromMilli(reserve),
                neededOn: parseCivilDate(need.neededOn),
              });
              const covered = reserve === left;
              check = {
                isMarked: false,
                isChecked: covered,
                addedToStorage: covered,
                lastCheckedQuantity: covered ? formatFixed3FromMilli(0n) : null,
              };
            }
          }
        }

        if (isListed) {
          await tx
            .insert(shoppingListItems)
            .values({ planId: planRow.id, ingredientId, ...check })
            .onConflictDoUpdate({
              target: [
                shoppingListItems.planId,
                shoppingListItems.ingredientId,
              ],
              set: check,
            });
        } else {
          await tx.update(shoppingListItems).set(check).where(rowWhere);
        }
        return { planId: planRow.id, ingredientId };
      });
    }),

  // Takes an item out of the plan's Storage Review. Storage doesn't change.
  skipReviewItem: protectedProcedure
    .input(skipReviewItemInputSchema)
    .output(reviewItemResultSchema)
    .mutation(async ({ ctx, input }): Promise<ReviewItemResult> => {
      const withTransaction = makeWithTransaction(ctx.db);
      return await withTransaction(async (tx) => {
        const planRow = await loadHouseholdPlan(tx, input.planId);
        await tx
          .update(shoppingListItems)
          .set({ isMarked: false })
          .where(
            and(
              eq(shoppingListItems.planId, planRow.id),
              eq(shoppingListItems.ingredientId, input.ingredientId),
            ),
          );
        return { planId: planRow.id, ingredientId: input.ingredientId };
      });
    }),

  dismissStorageGlance: protectedProcedure
    .input(dismissStorageGlanceInputSchema)
    .output(dismissStorageGlanceInputSchema)
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db
        .update(mealPlans)
        .set({ storageGlanceDismissedAt: sql`now()` })
        .where(
          and(
            eq(mealPlans.id, input.planId),
            eq(mealPlans.householdId, CURRENT_HOUSEHOLD_ID),
          ),
        )
        .returning({ id: mealPlans.id });
      const row = updated[0];
      if (!row) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Plan not found' });
      }
      return { planId: row.id };
    }),
});

// Locks an ingredient's row and returns its Staple state, null when it isn't a
// Staple.
async function lockIngredient(
  tx: Tx,
  ingredientId: number,
): Promise<StapleState | null> {
  const [row] = await tx
    .select({ stapleState: ingredients.stapleState })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.id, ingredientId),
        eq(ingredients.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    )
    .for('no key update');
  if (!row) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Ingredient not found',
      cause: { code: 'STOCK_TARGET_NOT_FOUND' },
    });
  }
  return row.stapleState;
}

interface PlanRow {
  id: number;
  startDate: Date;
  endDate: Date;
  storageGlanceDismissedAt: Date | null;
}

async function loadHouseholdPlan(tx: Tx, id: number): Promise<PlanRow> {
  const rows = await tx
    .select({
      id: mealPlans.id,
      startDate: mealPlans.startDate,
      endDate: mealPlans.endDate,
      storageGlanceDismissedAt: mealPlans.storageGlanceDismissedAt,
    })
    .from(mealPlans)
    .where(
      and(
        eq(mealPlans.id, id),
        eq(mealPlans.householdId, CURRENT_HOUSEHOLD_ID),
      ),
    )
    .limit(1)
    // Every shopping write needs the plan to stay, and its foreign keys would
    // take this lock anyway. Taking it first, before any Stock item or
    // Reservation, matches `plans.delete`, which locks the plan and then
    // cascades to its Reservations.
    .for('key share');
  const row = rows[0];
  if (!row) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Plan not found' });
  }
  return row;
}

// Contribution rows for the buy list (DEC-91): one row per (prepared item,
// recipe_ingredients line), scaled by the item's `prepared` (portions cooked —
// you buy for what you cook, not what you eat). Filtered to `prepared > 0`, so a
// leftovers / eat-out / takeaway consumption row (`prepared = 0`) contributes
// nothing without any slot-type guard. Each recipe contributes only its own
// ingredient rows — a serving variation's base flows in via the base dish's own
// prepared row, so no double-count. Recipes are joined without an `is_deleted`
// filter — historical plans still aggregate (DEC-21/22).
async function selectPreparedContributions(
  tx: Tx,
  planId: number,
): Promise<ShoppingContribution[]> {
  const rows = await itemContributionQuery(tx).where(
    and(
      sql`${mealPlanSlotItems.prepared} > 0`,
      eq(mealPlans.id, planId),
      eq(mealPlans.householdId, CURRENT_HOUSEHOLD_ID),
    ),
  );
  return rows.map(toContribution);
}

// The prepared contributions scoped to one ingredient. Used by `toggleChecked`
// to (a) prove the ingredient contributes and (b) compute the authoritative
// total.
async function selectIngredientContributions(
  tx: Tx,
  planId: number,
  ingredientId: number,
): Promise<ShoppingContribution[]> {
  const rows = await itemContributionQuery(tx).where(
    and(
      sql`${mealPlanSlotItems.prepared} > 0`,
      eq(mealPlans.id, planId),
      eq(mealPlans.householdId, CURRENT_HOUSEHOLD_ID),
      eq(ingredients.id, ingredientId),
    ),
  );
  return rows.map(toContribution);
}

// Shared join skeleton: slot items → recipe → ingredient lines, scaled by the
// item's `prepared`. The caller appends the full `WHERE` — drizzle `.where()`
// replaces rather than ANDs, so every predicate lives there.
function itemContributionQuery(tx: Tx) {
  return tx
    .select(contributionProjection)
    .from(mealPlanSlotItems)
    .innerJoin(mealPlanSlots, eq(mealPlanSlots.id, mealPlanSlotItems.slotId))
    .innerJoin(mealPlans, eq(mealPlans.id, mealPlanSlots.planId))
    .innerJoin(recipes, eq(recipes.id, mealPlanSlotItems.recipeId))
    .innerJoin(recipeIngredients, eq(recipeIngredients.recipeId, recipes.id))
    .innerJoin(ingredients, eq(ingredients.id, recipeIngredients.ingredientId))
    .innerJoin(
      ingredientCategories,
      eq(ingredientCategories.id, ingredients.categoryId),
    )
    .innerJoin(
      unitsOfMeasurement,
      eq(unitsOfMeasurement.id, ingredients.defaultUnitId),
    )
    .$dynamic();
}

const contributionProjection = {
  slotId: mealPlanSlots.id,
  slotDate: mealPlanSlots.date,
  recipeId: recipes.id,
  recipeName: recipes.name,
  ingredientId: ingredients.id,
  ingredientName: ingredients.name,
  categoryId: ingredientCategories.id,
  categoryName: ingredientCategories.name,
  unitId: unitsOfMeasurement.id,
  unitName: unitsOfMeasurement.name,
  averageShelfLifeDays: ingredients.averageShelfLifeDays,
  isOptional: recipeIngredients.isOptional,
  // numeric arithmetic preserves precision; round to the column's
  // numeric(10,3) scale so the helper's integer-milli math is exact.
  scaledQuantity: sql<string>`round(${recipeIngredients.quantity} * ${mealPlanSlotItems.prepared}::numeric / ${recipes.baseServings}::numeric, 3)`,
} as const;

interface ContributionRow {
  slotId: number;
  slotDate: Date;
  recipeId: number;
  recipeName: string;
  ingredientId: number;
  ingredientName: string;
  categoryId: number;
  categoryName: string;
  unitId: number;
  unitName: string;
  averageShelfLifeDays: number | null;
  isOptional: boolean;
  scaledQuantity: string;
}

function toContribution(row: ContributionRow): ShoppingContribution {
  return {
    slotId: row.slotId,
    slotDate: formatCivilDate(row.slotDate),
    recipeId: row.recipeId,
    recipeName: row.recipeName,
    ingredientId: row.ingredientId,
    ingredientName: row.ingredientName,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    unitId: row.unitId,
    unitName: row.unitName,
    averageShelfLifeDays: row.averageShelfLifeDays,
    isOptional: row.isOptional,
    scaledQuantity: row.scaledQuantity,
  };
}

// Single ingredient's contribution sum, expressed as a numeric(10,3) string
// for storage in `last_checked_quantity`. The aggregation helper already
// performs the milli arithmetic — reusing it here keeps the parsing /
// formatting rules in one place.
function computeIngredientTotal(
  contributions: ShoppingContribution[],
  planStart: Date,
): string {
  const aggregated = aggregateContributions(contributions, { planStart });
  const total = aggregated[0]?.lines[0]?.totalQuantity;
  if (!total) {
    throw new Error(
      'shopping.toggleChecked: aggregation produced no line for a non-empty contribution set',
    );
  }
  return total;
}

// Lazy-create + quantity-bound reset (DEC-30, DEC-31). Returns every check
// row for the plan, post-write, keyed by ingredient. A reset also forgets the
// Staple state a tick replaced, so it never changes a Staple's state, and the
// line's place in the Storage Review.
//
// Strategy (bulk SELECT-then-upsert):
//   1. The caller reads every existing row for the plan in one query, before
//      working out what's left to buy.
//   2. In memory, partition into: missing rows → insert (false / NULL);
//      checked-with-stale-total → reset (false / NULL); unchanged → no-op.
//   3. Bulk-insert the missing set with `ON CONFLICT DO NOTHING` (concurrent
//      first-reads).
//   4. Update the reset set, each row only if it's still as it was read.
//
// Only ingredients in `ingredientTotals` are reconciled. A Staple listed only
// to restock has no total, so its tick is never reset.
//
// Numeric equality is exact via integer-milli (`'1.5'` vs `'1.500'` compare
// equal); naive string compare would over-fire the reset.
interface CheckRow {
  isChecked: boolean;
  isMarked: boolean;
  addedToStorage: boolean;
  replacedStapleState: StapleState | null;
}

interface StoredCheckRow extends CheckRow {
  ingredientId: number;
  lastCheckedQuantity: string | null;
  usedFromStorage: string;
}

async function loadCheckRows(
  tx: Tx,
  planId: number,
): Promise<StoredCheckRow[]> {
  return tx
    .select({
      ingredientId: shoppingListItems.ingredientId,
      isChecked: shoppingListItems.isChecked,
      isMarked: shoppingListItems.isMarked,
      addedToStorage: shoppingListItems.addedToStorage,
      lastCheckedQuantity: shoppingListItems.lastCheckedQuantity,
      usedFromStorage: shoppingListItems.usedFromStorage,
      replacedStapleState: shoppingListItems.replacedStapleState,
    })
    .from(shoppingListItems)
    .where(eq(shoppingListItems.planId, planId));
}

function toCheckRow(row: StoredCheckRow): CheckRow {
  return {
    isChecked: row.isChecked,
    isMarked: row.isMarked,
    addedToStorage: row.addedToStorage,
    replacedStapleState: row.replacedStapleState,
  };
}

async function reconcileCheckState(
  tx: Tx,
  planId: number,
  ingredientTotals: Map<number, string>,
  existing: StoredCheckRow[],
): Promise<Map<number, CheckRow>> {
  const postWrite = new Map<number, CheckRow>(
    existing.map((row) => [row.ingredientId, toCheckRow(row)]),
  );
  const existingByIngredient = new Map(
    existing.map((row) => [row.ingredientId, row]),
  );

  const toInsert: { ingredientId: number }[] = [];
  const toReset: StoredCheckRow[] = [];
  const cleared: CheckRow = {
    isChecked: false,
    isMarked: false,
    addedToStorage: false,
    replacedStapleState: null,
  };

  for (const [ingredientId, currentTotal] of ingredientTotals) {
    const row = existingByIngredient.get(ingredientId);
    if (!row) {
      toInsert.push({ ingredientId });
      postWrite.set(ingredientId, cleared);
      continue;
    }
    const totalMilli = parseMilliFromFixed3(currentTotal);
    const staleTick =
      row.isChecked &&
      (row.lastCheckedQuantity === null ||
        parseMilliFromFixed3(row.lastCheckedQuantity) !== totalMilli);
    // Something to buy again, so there's something to review again.
    const staleAdded = row.addedToStorage && totalMilli > 0n;
    if (staleTick || staleAdded) {
      toReset.push(row);
      postWrite.set(ingredientId, cleared);
    }
  }

  if (toInsert.length > 0) {
    await tx
      .insert(shoppingListItems)
      .values(
        toInsert.map((entry) => ({
          planId,
          ingredientId: entry.ingredientId,
          isChecked: false,
          lastCheckedQuantity: null,
        })),
      )
      .onConflictDoNothing({
        target: [shoppingListItems.planId, shoppingListItems.ingredientId],
      });
  }

  // Each reset applies only to the row it was decided on. One ticked,
  // confirmed or settled meanwhile keeps what was just written.
  let missed = false;
  // Locked in one order, so two reads at once can't deadlock.
  toReset.sort((a, b) => a.ingredientId - b.ingredientId);
  for (const row of toReset) {
    const reset = await tx
      .update(shoppingListItems)
      .set({
        isChecked: false,
        isMarked: false,
        addedToStorage: false,
        lastCheckedQuantity: null,
        replacedStapleState: null,
      })
      .where(
        and(
          eq(shoppingListItems.planId, planId),
          eq(shoppingListItems.ingredientId, row.ingredientId),
          eq(shoppingListItems.isChecked, row.isChecked),
          eq(shoppingListItems.addedToStorage, row.addedToStorage),
          eq(shoppingListItems.usedFromStorage, row.usedFromStorage),
          sql`${shoppingListItems.lastCheckedQuantity} is not distinct from ${row.lastCheckedQuantity}::numeric`,
        ),
      )
      .returning({ ingredientId: shoppingListItems.ingredientId });
    if (reset.length === 0) missed = true;
  }
  if (missed) {
    for (const row of await loadCheckRows(tx, planId)) {
      postWrite.set(row.ingredientId, toCheckRow(row));
    }
  }

  return postWrite;
}

type StorageLine = Omit<
  ShoppingListLine,
  'isChecked' | 'isMarked' | 'addedToStorage' | 'kind'
>;

interface StorageCategory {
  category: ShoppingListCategory['category'];
  lines: StorageLine[];
}

function decorateWithCheckState(
  categories: StorageCategory[],
  checkRows: Map<number, CheckRow>,
): ShoppingListCategory[] {
  return categories.map((cat) => ({
    category: cat.category,
    lines: cat.lines.map((line) => {
      const row = checkRows.get(line.ingredient.id);
      return {
        kind: 'ingredient' as const,
        ...line,
        isChecked: row?.isChecked ?? false,
        isMarked: row?.isMarked ?? false,
        addedToStorage: row?.addedToStorage ?? false,
      };
    }),
  }));
}

// Takes Staples out of the lines to buy, which storage decorates. Staple
// lines go back into their categories afterwards.
function splitOffStaples(
  categories: AggregatedShoppingListCategory[],
  staples: Map<number, Staple>,
): {
  toBuy: AggregatedShoppingListCategory[];
  staplesNeeded: Map<number, AggregatedShoppingListLine>;
} {
  const staplesNeeded = new Map<number, AggregatedShoppingListLine>();
  const toBuy: AggregatedShoppingListCategory[] = [];
  for (const cat of categories) {
    const lines: AggregatedShoppingListLine[] = [];
    for (const line of cat.lines) {
      if (staples.has(line.ingredient.id)) {
        staplesNeeded.set(line.ingredient.id, line);
      } else {
        lines.push(line);
      }
    }
    if (lines.length > 0) toBuy.push({ category: cat.category, lines });
  }
  return { toBuy, staplesNeeded };
}

function lessCovered(totalMilli: bigint, coveredMilli: bigint): bigint {
  return totalMilli > coveredMilli ? totalMilli - coveredMilli : 0n;
}

function lineNeed(
  line: AggregatedShoppingListLine,
  used: Map<number, bigint>,
): LineNeed {
  const first = line.contributingSlots[0];
  if (!first) {
    throw new Error('shopping: a line with no contributing slot');
  }
  return {
    neededMilli: lessCovered(
      parseMilliFromFixed3(line.totalQuantity),
      used.get(line.ingredient.id) ?? 0n,
    ),
    neededOn: first.date,
  };
}

// The second step after the sum (DEC-118): what each line holds, has
// reserved or already used, and still has to buy. A line fully covered from storage drops its
// shelf-life warning, which is about food still to buy (DEC-37).
function decorateWithStorage(
  categories: AggregatedShoppingListCategory[],
  holdings: Map<number, HeldItem[]>,
  used: Map<number, bigint>,
): StorageCategory[] {
  return categories.map((cat) => ({
    category: cat.category,
    lines: cat.lines.map((line): StorageLine => {
      const held = sortInDrawOrder(holdings.get(line.ingredient.id) ?? []);
      const stockItems = held
        .filter(
          (item) => availableToLine(item) > 0n || item.reservedByLineMilli > 0n,
        )
        .map((item) => ({
          stockItemId: item.stockItemId,
          location: item.location,
          available: formatFixed3FromMilli(availableToLine(item)),
          reservedByLine: formatFixed3FromMilli(item.reservedByLineMilli),
          addedOn: item.addedOn,
          useBy: item.useBy,
        }));
      const reserved = held.reduce(
        (sum, item) => sum + item.reservedByLineMilli,
        0n,
      );
      const total = parseMilliFromFixed3(line.totalQuantity);
      const usedMilli = used.get(line.ingredient.id) ?? 0n;
      const covered = reserved + usedMilli;
      const left = lessCovered(total, covered);
      const fromStorage = covered > 0n && left === 0n;
      const { shelfLifeWarning, ...rest } = line;
      return {
        ...rest,
        ...(shelfLifeWarning && !fromStorage && { shelfLifeWarning }),
        reserved: formatFixed3FromMilli(reserved),
        usedFromStorage: formatFixed3FromMilli(usedMilli),
        leftToBuy: formatFixed3FromMilli(left),
        fromStorage,
        stockItems,
      };
    }),
  }));
}

// Places the Staple lines into their categories (DEC-118). Running-low and
// out Staples, and any ticked on this plan, are listed: those the plan needs
// always, the rest only while the plan hasn't ended. An in-stock Staple is
// listed only when the plan needs it.
function placeStaples(
  categories: ShoppingListCategory[],
  staples: Map<number, Staple>,
  staplesNeeded: Map<number, AggregatedShoppingListLine>,
  checkRows: Map<number, CheckRow>,
  isCurrent: boolean,
): ShoppingListCategory[] {
  const byCategory = new Map<number, ShoppingListCategory>(
    categories.map((cat) => [
      cat.category.id,
      { category: cat.category, lines: [...cat.lines] },
    ]),
  );
  for (const staple of staples.values()) {
    const needed = staplesNeeded.get(staple.ingredientId);
    const row = checkRows.get(staple.ingredientId);
    const isChecked = row?.isChecked ?? false;
    const replacedState = isChecked ? (row?.replacedStapleState ?? null) : null;
    const listed = needed
      ? true
      : (needsRestock(staple.state) || replacedState !== null) && isCurrent;
    if (!listed) continue;
    const line: ShoppingStapleLine = {
      kind: 'staple',
      ingredient: { id: staple.ingredientId, name: staple.name },
      unit: { id: staple.unitId, name: staple.unitName },
      location: staple.location,
      state: staple.state,
      neededQuantity: needed?.totalQuantity ?? null,
      contributingSlots: needed?.contributingSlots ?? [],
      isOptional: needed?.isOptional ?? false,
      isChecked,
      replacedState,
    };
    let cat = byCategory.get(staple.category.id);
    if (!cat) {
      cat = { category: staple.category, lines: [] };
      byCategory.set(staple.category.id, cat);
    }
    cat.lines.push(line);
  }
  return [...byCategory.values()]
    .map((cat) => ({
      category: cat.category,
      lines: cat.lines.sort((a, b) =>
        compareIgnoreCase(a.ingredient.name, b.ingredient.name),
      ),
    }))
    .sort((a, b) => compareIgnoreCase(a.category.name, b.category.name));
}
