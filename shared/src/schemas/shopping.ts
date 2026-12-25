import { z } from 'zod';

import {
  formUseBySchema,
  stapleStateSchema,
  stockQuantitySchema,
  storageLocationSchema,
} from './storage.ts';

// Shopping list DTOs. Read-side aggregation for a plan (DEC-19 scaling,
// DEC-24 cooks-base contributions, DEC-23 serving-variation no-double-count).
// Numeric quantities round-trip as decimal strings to avoid float drift;
// the same precedent as `recipeIngredientLineSchema.quantity`.
//
// Output is nested by category — `categories[].lines[]` — so the
// shopping-list view in FEAT-39 can render section headers directly,
// and so FEAT-37's shelf-life decoration attaches to a `line` shape
// that the UI already understands.

const planIdSchema = z.number().int().positive();
const slotIdSchema = z.number().int().positive();
const recipeIdSchema = z.number().int().positive();
const ingredientIdSchema = z.number().int().positive();
const unitIdSchema = z.number().int().positive();
const categoryIdSchema = z.number().int().positive();

const civilDateSchema = z.iso.date();
// numeric(10,3) on the wire as a string.
const quantitySchema = z.string();

export const shoppingListContributingSlotSchema = z.object({
  slotId: slotIdSchema,
  recipeId: recipeIdSchema,
  recipeName: z.string(),
  date: civilDateSchema,
  scaledQuantity: quantitySchema,
  // True when every line of this ingredient in the recipe is optional.
  isOptional: z.boolean(),
});
export type ShoppingListContributingSlot = z.infer<
  typeof shoppingListContributingSlotSchema
>;

// Shelf-life decoration on a line. Present only when the ingredient has a
// shelf life set AND at least one contributing slot lands strictly past the
// `(planStart + shelfLifeDays)` boundary (DEC-37). `daysOverflow` is the
// whole-day gap from the boundary to `latestNeededDate` (boundary +1 → 1).
// Absent — not `null` — when the ingredient fits within shelf life.
export const shelfLifeWarningSchema = z.object({
  latestNeededDate: civilDateSchema,
  daysOverflow: z.number().int().positive(),
});
export type ShelfLifeWarning = z.infer<typeof shelfLifeWarningSchema>;

// A Stock item the line could draw on (DEC-118), in the default draw order:
// Fridge items by soonest Use-by, then the oldest Freezer and Pantry items.
// `available` is what this line could reserve from it: its quantity less
// every other Reservation. `reservedByLine` is this line's own share.
export const shoppingLineStockItemSchema = z.object({
  stockItemId: z.number().int().positive(),
  location: storageLocationSchema,
  available: quantitySchema,
  reservedByLine: quantitySchema,
  addedOn: civilDateSchema,
  useBy: civilDateSchema.nullable(),
});
export type ShoppingLineStockItem = z.infer<typeof shoppingLineStockItemSchema>;

export const shoppingListLineSchema = z.object({
  kind: z.literal('ingredient'),
  ingredient: z.object({
    id: ingredientIdSchema,
    name: z.string(),
  }),
  unit: z.object({
    id: unitIdSchema,
    name: z.string(),
  }),
  totalQuantity: quantitySchema,
  contributingSlots: z.array(shoppingListContributingSlotSchema),
  // Persistent check-state for the line (DEC-30 lazy-create, DEC-31
  // quantity-bound reset). Always present on the read DTO; the procedure
  // performs any reset before returning, so the value reflects post-reset
  // truth.
  isChecked: z.boolean(),
  // True only when every contribution is optional — one required use makes
  // the whole line required.
  isOptional: z.boolean(),
  // Absent when the line is fully covered from storage: the warning is about
  // food still to buy (DEC-37).
  shelfLifeWarning: shelfLifeWarningSchema.optional(),
  // What this line has set aside from storage, what it has already used, and
  // what's left to buy: `totalQuantity - reserved - usedFromStorage`. The
  // DEC-31 tick records `leftToBuy`.
  reserved: quantitySchema,
  usedFromStorage: quantitySchema,
  leftToBuy: quantitySchema,
  // Covered from storage and nothing left to buy. The line shows "From storage" and has
  // no tick.
  fromStorage: z.boolean(),
  // Ticked and waiting in the plan's Storage Review.
  isMarked: z.boolean(),
  // Confirmed in a Storage Review, with nothing left to buy. Keeps its tick.
  addedToStorage: z.boolean(),
  // Empty when nothing is held. Includes items this line already reserves
  // from, even if nothing more is available.
  stockItems: z.array(shoppingLineStockItemSchema),
});
export type ShoppingListLine = z.infer<typeof shoppingListLineSchema>;

// A Staple on the list (DEC-118), in its ingredient's category. `neededQuantity`
// is the plan's amount, or null when the plan doesn't use it and it's listed
// only to restock. `replacedState` is the state this plan's tick replaced,
// set only while that tick stands, so the line can show what the tick did.
export const shoppingStapleLineSchema = z.object({
  kind: z.literal('staple'),
  ingredient: z.object({
    id: ingredientIdSchema,
    name: z.string(),
  }),
  unit: z.object({
    id: unitIdSchema,
    name: z.string(),
  }),
  location: storageLocationSchema,
  state: stapleStateSchema,
  neededQuantity: quantitySchema.nullable(),
  contributingSlots: z.array(shoppingListContributingSlotSchema),
  // As on an ingredient line; false when the plan doesn't use it.
  isOptional: z.boolean(),
  isChecked: z.boolean(),
  replacedState: stapleStateSchema.nullable(),
});
export type ShoppingStapleLine = z.infer<typeof shoppingStapleLineSchema>;

export const shoppingListEntrySchema = z.discriminatedUnion('kind', [
  shoppingListLineSchema,
  shoppingStapleLineSchema,
]);
export type ShoppingListEntry = z.infer<typeof shoppingListEntrySchema>;

export const shoppingListCategorySchema = z.object({
  category: z.object({
    id: categoryIdSchema,
    name: z.string(),
  }),
  lines: z.array(shoppingListEntrySchema),
});
export type ShoppingListCategory = z.infer<typeof shoppingListCategorySchema>;

export const getShoppingListForPlanInputSchema = z.object({
  planId: planIdSchema,
});
export type GetShoppingListForPlanInput = z.infer<
  typeof getShoppingListForPlanInputSchema
>;

export const getShoppingListForPlanResultSchema = z.object({
  planId: planIdSchema,
  // Every line, Staples included, by category.
  categories: z.array(shoppingListCategorySchema),
  // The "Check your Staples and storage" banner, until dismissed.
  showStorageGlance: z.boolean(),
});
export type GetShoppingListForPlanResult = z.infer<
  typeof getShoppingListForPlanResultSchema
>;

// Toggle a single line's checked state. The server stamps the current
// aggregated total into `last_checked_quantity` on transition to true and
// clears it on transition to false (DEC-31). The client never supplies the
// quantity — preventing a stale snapshot from poisoning the reset invariant.
export const toggleShoppingItemCheckedInputSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
  isChecked: z.boolean(),
  // Whether a ticked line is marked for the Storage Review. Omitted leaves it
  // alone; unticking always clears it.
  isMarked: z.boolean().optional(),
});
export type ToggleShoppingItemCheckedInput = z.infer<
  typeof toggleShoppingItemCheckedInputSchema
>;

export const toggleShoppingItemCheckedResultSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
  isChecked: z.boolean(),
  isMarked: z.boolean(),
  // What the tick left a Staple as, which the client can't always work out:
  // someone else may have changed it first. Null on an ordinary line.
  staple: z
    .object({
      state: stapleStateSchema,
      replacedState: stapleStateSchema.nullable(),
    })
    .nullable(),
});
export type ToggleShoppingItemCheckedResult = z.infer<
  typeof toggleShoppingItemCheckedResultSchema
>;

// What a line's sheet asks for (DEC-118). Each replaces the line's
// Reservations as a whole.
//   all:    what's needed, or everything available if less
//   none:   "Buy anyway"
//   amount: "Use some, buy the rest", drawn in the default order
//   draws:  the cook's own choice of items
export const lineReservationChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('amount'), amount: stockQuantitySchema }),
  z.object({
    kind: z.literal('draws'),
    draws: z
      .array(
        z.object({
          stockItemId: z.number().int().positive(),
          amount: stockQuantitySchema,
        }),
      )
      .min(1)
      .max(100),
  }),
]);
export type LineReservationChoice = z.infer<typeof lineReservationChoiceSchema>;

export const setLineReservationsInputSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
  choice: lineReservationChoiceSchema,
});
export type SetLineReservationsInput = z.infer<
  typeof setLineReservationsInputSchema
>;

export const setLineReservationsResultSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
  reserved: quantitySchema,
});
export type SetLineReservationsResult = z.infer<
  typeof setLineReservationsResultSchema
>;

export const dismissStorageGlanceInputSchema = z.object({
  planId: planIdSchema,
});
export type DismissStorageGlanceInput = z.infer<
  typeof dismissStorageGlanceInputSchema
>;

// One item of a plan's Storage Review (DEC-118). `marked` is a line marked on
// the list; `extra` is anything else the cook bought.
export const confirmReviewItemInputSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
  source: z.enum(['marked', 'extra']),
  outcome: z.discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('amount'),
        location: storageLocationSchema,
        quantity: stockQuantitySchema,
        addedOn: civilDateSchema,
        // Omitted: the default Use-by applies. Null: no Use-by.
        useBy: civilDateSchema.nullable().optional(),
      })
      .refine((value) => value.location === 'fridge' || value.useBy == null, {
        message: 'Only Fridge items have a Use-by',
        path: ['useBy'],
      }),
    z.object({
      kind: z.literal('staple'),
      location: storageLocationSchema,
      state: stapleStateSchema,
      // Set once the cook has agreed to delete the ingredient's Stock items.
      deleteStock: z.boolean().optional(),
    }),
  ]),
});
export type ConfirmReviewItemInput = z.infer<
  typeof confirmReviewItemInputSchema
>;

export const reviewItemResultSchema = z.object({
  planId: planIdSchema,
  ingredientId: ingredientIdSchema,
});
export type ReviewItemResult = z.infer<typeof reviewItemResultSchema>;

export const skipReviewItemInputSchema = reviewItemResultSchema;
export type SkipReviewItemInput = z.infer<typeof skipReviewItemInputSchema>;

// A Storage Review item's form. Nothing is assumed about where it went or
// how much was bought, so both start blank.
export const reviewItemFormSchema = z.object({
  location: z
    .union([storageLocationSchema, z.literal('')])
    .refine((value) => value !== '', 'Choose where it lives'),
  quantity: stockQuantitySchema,
  addedOn: civilDateSchema,
  useBy: formUseBySchema,
});
export type ReviewItemForm = z.input<typeof reviewItemFormSchema>;
