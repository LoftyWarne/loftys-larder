import { z } from 'zod';

// Domain-specific error codes attached to TRPCError via `cause`. The standard
// tRPC code (e.g. CONFLICT) goes on `code`; the structured cause carries the
// domain code plus any metadata the UI needs (DEC-35, cross-cutting #11).
// First wired in FEAT-17 for ingredient deletion + uniqueness collisions.
export const DOMAIN_ERROR_CODES = [
  'INGREDIENT_IN_USE',
  'INGREDIENT_NAME_TAKEN',
  'SOURCE_NAME_TAKEN',
  'RECIPE_INGREDIENT_UNIT_MISMATCH',
  'RECIPE_INGREDIENT_NOT_FOUND',
  'RECIPE_STEP_AMOUNT_EXCEEDS_TOTAL',
  'RECIPE_BASE_XOR_VIOLATION',
  'RECIPE_BASE_NOT_FOUND',
  'RECIPE_BASE_NOT_PICKABLE',
  'RELATED_RECIPE_SELF_LINK',
  'RELATED_RECIPE_DUPLICATE',
  'RELATED_RECIPE_NOT_PICKABLE',
  'PLAN_DATE_OVERLAP',
  'PLAN_RANGE_TOO_LONG',
  'PLAN_DESTRUCTIVE_RANGE_CHANGE',
  'PLAN_PAST_NOT_EDITABLE',
  'SLOT_NOT_FOUND',
  'SLOT_RECIPE_NOT_PICKABLE',
  'SLOT_RECIPE_CROSS_HOUSEHOLD',
  'SLOT_CHEF_NOT_FOUND',
  'SLOT_DINER_NOT_FOUND',
  'SLOT_BASE_CROSS_HOUSEHOLD',
  'SLOT_BASE_NOT_PICKABLE',
  'SLOT_BASE_NOT_BASE',
  'SLOT_ITEM_EAT_ON_NON_RECIPE',
  'SLOT_ITEM_COOK_AHEAD_NOT_BASE',
  'ACCOUNT_DELETE_EMAIL_MISMATCH',
  'ACCOUNT_DELETE_REAUTH_REQUIRED',
  'SHOPPING_INGREDIENT_NOT_IN_PLAN',
  'IMPORT_NOT_A_RECIPE',
  // Metadata `reason`: `timeout`, `unavailable`, `invalid_proposal` or
  // `client_closed`.
  'IMPORT_TRY_AGAIN',
  // The provider refused the request itself, so trying again won't help.
  'IMPORT_REQUEST_REJECTED',
  'IMPORT_RATE_LIMITED',
  // A link that isn't https, or that leads to a private address.
  'IMPORT_LINK_NOT_ALLOWED',
  // The page refused the fetch, timed out, was too large or wasn't HTML.
  'IMPORT_LINK_UNREADABLE',
  // Metadata `pageCount` and `maxPages`: a PDF with more pages than an
  // import reads.
  'IMPORT_DOCUMENT_TOO_LONG',
  // Metadata `retryAfterSeconds`.
  'HEALTH_SCORE_RATE_LIMITED',
  // Metadata `reason`: `timeout`, `unavailable`, `invalid_result` or
  // `client_closed`.
  'HEALTH_SCORE_TRY_AGAIN',
  // Every model refused to score the recipe.
  'HEALTH_SCORE_NOT_SCORED',
  // The provider refused the request itself, so trying again won't help.
  'HEALTH_SCORE_REQUEST_REJECTED',
  // Metadata `retryAfterSeconds`.
  'MEAL_PLAN_RATE_LIMITED',
  // Suggest again for one slot. Metadata `retryAfterSeconds`.
  'MEAL_PLAN_SLOT_RATE_LIMITED',
  // Metadata `reason`: `timeout`, `unavailable`, `invalid_result` or
  // `client_closed`.
  'MEAL_PLAN_TRY_AGAIN',
  // Every model refused to propose a plan.
  'MEAL_PLAN_NOT_PROPOSED',
  // The provider refused the request itself, so trying again won't help.
  'MEAL_PLAN_REQUEST_REJECTED',
  // There are no pickable recipes to propose from.
  'MEAL_PLAN_NO_RECIPES',
  // A Batch Fixed meal cooks fewer portions than its slot's headcount.
  // Metadata `date`, `occasionId`.
  'MEAL_PLAN_BATCH_TOO_SMALL',
  'STOCK_ITEM_NOT_FOUND',
  'STOCK_TARGET_NOT_FOUND',
  'STOCK_PORTIONS_NOT_HALVES',
  'STOCK_ADDED_ON_FUTURE',
  // Lowering or deleting would leave Reservations uncovered. Metadata
  // `quantity`, `reserved`. Send again with `releaseReservations`.
  'STOCK_RESERVED',
  // Changing the unit would misread the amounts held in storage.
  'INGREDIENT_UNIT_IN_STOCK',
  // Marking a held ingredient as a Staple deletes its Stock items. Metadata
  // `stockItems`, `reservations`. Send again with `deleteStock`.
  'INGREDIENT_STAPLE_HAS_STOCK',
  // A Staple is never a Stock item.
  'STOCK_INGREDIENT_IS_STAPLE',
  // `setStapleState` on an ingredient that isn't a Staple.
  'INGREDIENT_NOT_STAPLE',
  // Deleting a plan would free food it has set aside from storage. Metadata
  // `reservations`, `stockItems`. Send again with `releaseReservations`.
  'PLAN_HAS_RESERVATIONS',
  // A shopping line's Reservation asks for more than is available or
  // needed. Metadata `available`, `needed`.
  'SHOPPING_RESERVE_TOO_MUCH',
  // A Storage Review item that has already been confirmed, skipped or
  // unticked.
  'SHOPPING_ALREADY_REVIEWED',
] as const;

export const domainErrorCodeSchema = z.enum(DOMAIN_ERROR_CODES);

export type DomainErrorCode = z.infer<typeof domainErrorCodeSchema>;

// Cause shape: `code` is required + typed; arbitrary metadata is allowed via
// passthrough so callers can carry extra context (e.g. a conflicting recipe
// id) without changing the schema.
export const domainErrorCauseSchema = z
  .object({ code: domainErrorCodeSchema })
  .loose();

export type DomainErrorCause = z.infer<typeof domainErrorCauseSchema>;
