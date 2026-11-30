import type {
  MealPlanCandidate,
  MealPlanRequest,
  MealPlanSlotCandidate,
  MealPlanSlotRequest,
} from '../../../../shared/src/index.ts';
import {
  MealPlannerRequestError,
  MealPlannerTimeoutError,
  MealPlannerUnavailableError,
  type MealPlanner,
  type MealPlanning,
} from './types.ts';

// Canned outcomes for backend tests and e2e, chosen by a marker in the Brief.
// Otherwise the library's recipes are proposed in turn, one per slot that
// isn't fixed and has someone eating. With `batch`, the first such slot cooks
// double its headcount and the next eats the rest as leftovers. For one slot,
// the first recipe not already suggested there is cooked for its headcount;
// with `repeat`, an already suggested one, and no dish when there's none.
// With `storage`, the first such slot eats the first held dish from storage,
// and the next cooks the first variation whose base is held, from that base.
export const FAKE_PLANNER_MARKERS = {
  refused: '[fake:refused]',
  timeout: '[fake:timeout]',
  unavailable: '[fake:unavailable]',
  invalid: '[fake:invalid]',
  rejected: '[fake:rejected]',
  batch: '[fake:batch]',
  repeat: '[fake:repeat]',
  storage: '[fake:storage]',
} as const;

export const FAKE_PLANNER_MODEL = 'fake';

export const FAKE_PLANNER_REASON = 'Not planned for a while.';
export const FAKE_PLANNER_SUMMARY = 'A varied week from your library.';
export const FAKE_PLANNER_SLOT_REASON = 'Something different for this meal.';

const usage = { model: FAKE_PLANNER_MODEL, inputTokens: 0, outputTokens: 0 };

export function createFakeMealPlanner(): MealPlanner {
  return {
    adapter: 'fake',
    model: FAKE_PLANNER_MODEL,
    propose(request, signal) {
      return Promise.resolve().then(() => proposeFake(request, signal));
    },
    proposeSlot(request, signal) {
      return Promise.resolve().then(() => proposeFakeSlot(request, signal));
    },
  };
}

type Marker = keyof typeof FAKE_PLANNER_MARKERS;

// The canned failures, shared by both calls. Returns an outcome when one
// applies.
function cannedOutcome(
  brief: string | null,
  signal: AbortSignal,
): { has: (marker: Marker) => boolean; outcome: MealPlanning | null } {
  if (signal.aborted) throw new MealPlannerTimeoutError();
  const has = (marker: Marker) =>
    (brief ?? '').includes(FAKE_PLANNER_MARKERS[marker]);
  if (has('timeout')) throw new MealPlannerTimeoutError();
  if (has('unavailable')) throw new MealPlannerUnavailableError(529);
  if (has('rejected')) {
    throw new MealPlannerRequestError(
      400,
      'invalid_request_error',
      'Fake rejection',
      'req_fake',
    );
  }
  if (has('refused')) {
    return { has, outcome: { outcome: { kind: 'refused' }, usage } };
  }
  if (has('invalid')) {
    return {
      has,
      outcome: {
        outcome: { kind: 'candidate', candidate: { slots: 'none' } },
        usage,
      },
    };
  }
  return { has, outcome: null };
}

function proposeFakeSlot(
  request: MealPlanSlotRequest,
  signal: AbortSignal,
): MealPlanning {
  const { has, outcome } = cannedOutcome(request.brief, signal);
  if (outcome) return outcome;
  const target = request.slots.find(
    (slot) =>
      slot.date === request.target.date &&
      slot.occasion === request.target.occasion,
  );
  const avoid = new Set(request.avoidRecipeIds);
  const recipe = has('repeat')
    ? request.recipes.find((candidate) => avoid.has(candidate.id))
    : (request.recipes.find((candidate) => !avoid.has(candidate.id)) ??
      request.recipes[0]);
  if (!target || !recipe) {
    return { outcome: { kind: 'candidate', candidate: { dish: null } }, usage };
  }
  const candidate: MealPlanSlotCandidate = {
    dish: {
      kind: 'cook',
      recipeId: recipe.id,
      prepared: target.headcount,
      useHeldBase: false,
      reason: FAKE_PLANNER_SLOT_REASON,
    },
  };
  return { outcome: { kind: 'candidate', candidate }, usage };
}

function proposeFake(
  request: MealPlanRequest,
  signal: AbortSignal,
): MealPlanning {
  const { has, outcome } = cannedOutcome(request.brief, signal);
  if (outcome) return outcome;
  const open = request.slots.filter(
    (slot) => slot.fixed === null && slot.headcount > 0,
  );
  const batch = has('batch');
  const heldDish = has('storage')
    ? request.storage.find((entry) => entry.recipeId !== null)
    : undefined;
  const heldBases = new Set(
    request.storage.flatMap((entry) =>
      entry.isBase && entry.location !== 'pantry' && entry.recipeId !== null
        ? [entry.recipeId]
        : [],
    ),
  );
  const onHeldBase = has('storage')
    ? request.recipes.find(
        (recipe) =>
          recipe.baseRecipeId !== null && heldBases.has(recipe.baseRecipeId),
      )
    : undefined;
  const candidate: MealPlanCandidate = {
    slots: open.flatMap((slot, index): MealPlanCandidate['slots'] => {
      if (index === 0 && heldDish?.recipeId) {
        return [
          {
            date: slot.date,
            occasion: slot.occasion,
            kind: 'storage',
            recipeId: heldDish.recipeId,
            prepared: 0,
            useHeldBase: false,
            reason: FAKE_PLANNER_REASON,
          },
        ];
      }
      if (index === 1 && onHeldBase) {
        return [
          {
            date: slot.date,
            occasion: slot.occasion,
            kind: 'cook',
            recipeId: onHeldBase.id,
            prepared: slot.headcount,
            useHeldBase: true,
            reason: FAKE_PLANNER_REASON,
          },
        ];
      }
      const first = request.recipes[0];
      if (batch && index === 1 && first) {
        return [
          {
            date: slot.date,
            occasion: slot.occasion,
            kind: 'leftovers',
            recipeId: first.id,
            prepared: 0,
            useHeldBase: false,
            reason: FAKE_PLANNER_REASON,
          },
        ];
      }
      const recipe = request.recipes[index % request.recipes.length];
      return recipe
        ? [
            {
              date: slot.date,
              occasion: slot.occasion,
              kind: 'cook',
              recipeId: recipe.id,
              prepared:
                batch && index === 0 ? slot.headcount * 2 : slot.headcount,
              useHeldBase: false,
              reason: FAKE_PLANNER_REASON,
            },
          ]
        : [];
    }),
    summary: FAKE_PLANNER_SUMMARY,
  };
  return { outcome: { kind: 'candidate', candidate }, usage };
}
