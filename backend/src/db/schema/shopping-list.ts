import { sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  numeric,
  pgTable,
  primaryKey,
  timestamp,
} from 'drizzle-orm/pg-core';

import { ingredients } from './ingredients.ts';
import { mealPlans } from './meal-plans.ts';
import { stapleState } from './storage-enums.ts';

// Per-plan-per-ingredient checked state. Rows are lazy-created on the first
// call to `shopping.getForPlan(planId)` (DEC-30). Quantities themselves are
// recomputed from recipes on every read — the table only persists `isChecked`
// plus `lastCheckedQuantity`, the aggregated total recorded at the moment the
// line was checked. On a subsequent aggregation, a mismatch between the
// current total and `lastCheckedQuantity` silently resets the check (DEC-31).
export const shoppingListItems = pgTable(
  'shopping_list_items',
  {
    planId: integer()
      .notNull()
      .references(() => mealPlans.id, { onDelete: 'cascade' }),
    ingredientId: integer()
      .notNull()
      .references(() => ingredients.id, { onDelete: 'restrict' }),
    isChecked: boolean().notNull().default(false),
    lastCheckedQuantity: numeric({ precision: 10, scale: 3 }),
    // The Staple state a tick replaced with in stock, so unticking can put it
    // back (DEC-118). NULL when the tick changed nothing.
    replacedStapleState: stapleState(),
    // Ticked and to be gone through in the plan's Storage Review (DEC-118).
    isMarked: boolean().notNull().default(false),
    // Confirmed in a Storage Review, which covered all the line had left to
    // buy. It ends when the line has something to buy again.
    addedToStorage: boolean().notNull().default(false),
    // What the line's settled Reservations took out of storage (DEC-118). The
    // Reservations are gone by then, so without this the list would ask for
    // the food again.
    usedFromStorage: numeric({ precision: 10, scale: 3 })
      .notNull()
      .default('0'),
    createdAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`now()`)
      .$onUpdate(() => sql`now()`),
  },
  (table) => [primaryKey({ columns: [table.planId, table.ingredientId] })],
);
