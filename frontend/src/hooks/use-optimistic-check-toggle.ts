import type {
  GetShoppingListForPlanResult,
  ShoppingListEntry,
  ShoppingStapleLine,
  ToggleShoppingItemCheckedInput,
} from '@loftys-larder/shared';

import {
  getOfflineQueueStore,
  type OfflineQueueStore,
} from '@/lib/offline-queue.ts';
import { trpc } from '@/lib/trpc.ts';

// Sibling of `useOptimisticSlotUpdate` (cross-cutting #7) for the shopping
// list's check toggles. The slot hook's preview args are plan-DTO-shaped, so
// rather than generalise, the shopping path runs through its own hook with the
// same `onMutate` / `onError` / `onSettled` skeleton — server-truth on settle,
// no invalidation (DEC-36 LWW). When the mutation fails because the browser
// is offline (`navigator.onLine === false`) we keep the optimistic patch and
// enqueue the input for reconnect-drain (FEAT-43) instead of rolling back —
// online failures keep the rollback path.

export interface OptimisticCheckToggleOptions {
  planId: number;
  /**
   * Surface the mutation error to the page — caller renders an inline message
   * the same way `PlannerPage` does for slot mutations. Suppressed when the
   * failure is recognised as an offline-only network error.
   */
  onError?: (error: unknown) => void;
  /**
   * Override the queue store (test seam). Defaults to the shared singleton.
   */
  offlineQueueStore?: OfflineQueueStore;
}

export interface UseOptimisticCheckToggleResult {
  toggle: (input: ToggleShoppingItemCheckedInput) => void;
  isPending: boolean;
}

function isOffline(): boolean {
  if (typeof navigator === 'undefined') return false;
  return !navigator.onLine;
}

export function useOptimisticCheckToggle({
  planId,
  onError,
  offlineQueueStore,
}: OptimisticCheckToggleOptions): UseOptimisticCheckToggleResult {
  const utils = trpc.useUtils();
  const store = offlineQueueStore ?? getOfflineQueueStore();

  const mutation = trpc.shopping.toggleChecked.useMutation({
    onMutate: async (input) => {
      await utils.shopping.getForPlan.cancel({ planId });
      const previous = utils.shopping.getForPlan.getData({ planId });
      if (!previous) {
        return { previous: undefined };
      }
      utils.shopping.getForPlan.setData(
        { planId },
        applyCheckPatch(
          previous,
          input.ingredientId,
          input.isChecked,
          input.isMarked,
        ),
      );
      return { previous };
    },
    onError: (err, input, ctx) => {
      if (isOffline()) {
        // Keep the optimistic patch; queue the toggle for reconnect-drain.
        void store.enqueue({
          planId: input.planId,
          ingredientId: input.ingredientId,
          isChecked: input.isChecked,
          // A tick starts unmarked. Said outright, as this entry may replace
          // a queued untick that would have cleared the mark.
          isMarked: input.isMarked ?? false,
        });
        return;
      }
      if (ctx?.previous) {
        utils.shopping.getForPlan.setData({ planId }, ctx.previous);
      }
      onError?.(err);
    },
    onSuccess: (_data, input) => {
      // Successful mutation supersedes any queued entry for the same line —
      // protects against a live toggle racing the reconnect-drain.
      void store.remove(input.planId, input.ingredientId);
      // A Staple's tick changes its state (DEC-118), which the Storage
      // screen shows.
      const list = utils.shopping.getForPlan.getData({ planId });
      if (list && isStapleLine(list, input.ingredientId)) {
        void utils.storage.list.invalidate();
      }
    },
    onSettled: (data, _error, input) => {
      // The server response only carries the line's check-state and mark
      // — enough to reconcile the one line without a refetch (DEC-36 LWW).
      if (!data) return;
      const current = utils.shopping.getForPlan.getData({ planId });
      if (!current) return;
      utils.shopping.getForPlan.setData(
        { planId },
        applyCheckPatch(
          current,
          data.ingredientId,
          data.isChecked,
          // A plain tick's answer may arrive after the line has been marked.
          input.isMarked === undefined ? undefined : data.isMarked,
        ),
      );
    },
  });

  return {
    toggle: (input) => {
      mutation.mutate(input);
    },
    isPending: mutation.isPending,
  };
}

function isStapleLine(
  list: GetShoppingListForPlanResult,
  ingredientId: number,
): boolean {
  return list.categories.some((cat) =>
    cat.lines.some(
      (line) => line.kind === 'staple' && line.ingredient.id === ingredientId,
    ),
  );
}

// Mirrors the server's tick (DEC-118): ticking a running-low or out Staple
// restocks it and keeps the state it replaced; unticking puts that state
// back. A repeat of the line's current check-state changes nothing, so
// reapplying the patch on settle is safe.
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

function patchEntry(
  line: ShoppingListEntry,
  isChecked: boolean,
  isMarked: boolean | undefined,
): ShoppingListEntry {
  return line.kind === 'staple'
    ? patchStaple(line, isChecked)
    : {
        ...line,
        isChecked,
        isMarked: isChecked && (isMarked ?? line.isMarked),
      };
}

function applyCheckPatch(
  list: GetShoppingListForPlanResult,
  ingredientId: number,
  isChecked: boolean,
  isMarked: boolean | undefined,
): GetShoppingListForPlanResult {
  return {
    ...list,
    categories: list.categories.map((cat) => ({
      ...cat,
      lines: cat.lines.map((line) =>
        line.ingredient.id === ingredientId
          ? patchEntry(line, isChecked, isMarked)
          : line,
      ),
    })),
  };
}
