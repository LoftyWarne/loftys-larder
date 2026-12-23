import type { ToggleShoppingItemCheckedInput } from '@loftys-larder/shared';

import {
  getOfflineQueueStore,
  type OfflineQueueStore,
} from '@/lib/offline-queue.ts';
import { applyCheckPatch } from '@/lib/shopping-check-patch.ts';
import { trpc } from '@/lib/trpc.ts';

// Sibling of `useOptimisticSlotUpdate` (cross-cutting #7) for the shopping
// list's ticks. It shows a tick at once and saves it to the queue on this
// device, online or not. Sending it, and settling or undoing it on the
// server's answer, is `useOfflineQueueSync`'s job, which outlives this page.

export interface OptimisticCheckToggleOptions {
  planId: number;
  // Defaults to the shared store; tests pass their own.
  offlineQueueStore?: OfflineQueueStore;
}

export interface UseOptimisticCheckToggleResult {
  toggle: (input: ToggleShoppingItemCheckedInput) => void;
}

export function useOptimisticCheckToggle({
  planId,
  offlineQueueStore,
}: OptimisticCheckToggleOptions): UseOptimisticCheckToggleResult {
  const utils = trpc.useUtils();
  const store = offlineQueueStore ?? getOfflineQueueStore();

  async function show(input: ToggleShoppingItemCheckedInput): Promise<void> {
    await utils.shopping.getForPlan.cancel({ planId });
    utils.shopping.getForPlan.setData({ planId }, (list) =>
      list
        ? applyCheckPatch(
            list,
            input.ingredientId,
            input.isChecked,
            input.isMarked,
          )
        : list,
    );
  }

  return {
    toggle: (input) => {
      // Queued before anything is awaited, so taps are saved in the order made.
      void store.enqueue(input);
      void show(input);
    },
  };
}
