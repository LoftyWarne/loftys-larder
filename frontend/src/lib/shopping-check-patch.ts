import type {
  GetShoppingListForPlanResult,
  ShoppingListEntry,
  ShoppingStapleLine,
  ToggleShoppingItemCheckedResult,
} from '@loftys-larder/shared';

import type { QueuedToggle } from './offline-queue.ts';

// Mirrors the server's tick (DEC-118): ticking a running-low or out Staple
// restocks it and keeps the state it replaced; unticking puts that state
// back. A guess until the server answers with the state it left.
function patchStaple(
  line: ShoppingStapleLine,
  isChecked: boolean,
): ShoppingStapleLine {
  if (line.isChecked === isChecked) return line;
  if (isChecked) {
    return line.state === 'in_stock'
      ? { ...line, isChecked }
      : { ...line, isChecked, state: 'in_stock', replacedState: line.state };
  }
  return line.replacedState === null
    ? { ...line, isChecked }
    : { ...line, isChecked, state: line.replacedState, replacedState: null };
}

type StapleResult = ToggleShoppingItemCheckedResult['staple'];

function patchEntry(
  line: ShoppingListEntry,
  isChecked: boolean,
  isMarked: boolean | undefined,
  staple: StapleResult,
): ShoppingListEntry {
  return line.kind === 'staple'
    ? staple
      ? { ...line, ...staple, isChecked }
      : patchStaple(line, isChecked)
    : {
        ...line,
        isChecked,
        isMarked: isChecked && (isMarked ?? line.isMarked),
      };
}

export function applyCheckPatch(
  list: GetShoppingListForPlanResult,
  ingredientId: number,
  isChecked: boolean,
  isMarked: boolean | undefined,
  staple: StapleResult = null,
): GetShoppingListForPlanResult {
  return {
    ...list,
    categories: list.categories.map((cat) => ({
      ...cat,
      lines: cat.lines.map((line) =>
        line.ingredient.id === ingredientId
          ? patchEntry(line, isChecked, isMarked, staple)
          : line,
      ),
    })),
  };
}

// The list as it will be once the plan's queued ticks land. A list read while
// some are still waiting doesn't have them yet. Applying one twice is safe.
export function applyQueuedToggles(
  list: GetShoppingListForPlanResult,
  entries: readonly QueuedToggle[],
): GetShoppingListForPlanResult {
  return entries
    .filter((entry) => entry.planId === list.planId)
    .reduce(
      (current, entry) =>
        applyCheckPatch(
          current,
          entry.ingredientId,
          entry.isChecked,
          entry.isMarked,
        ),
      list,
    );
}
