import type { GetShoppingListForPlanResult } from '@loftys-larder/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  answeredStatus,
  createQueueDrain,
  type QueueDrain,
} from '@/lib/offline-queue-drain.ts';
import {
  getOfflineQueueStore,
  type QueuedToggle,
  restoreToggles,
} from '@/lib/offline-queue.ts';
import { applyCheckPatch } from '@/lib/shopping-check-patch.ts';
import { trpc } from '@/lib/trpc.ts';

// Sends queued shopping-list ticks from any signed-in screen: as each is made,
// when the app opens, comes back to the front or reconnects, and on a timer
// while any are left.

export interface RefusedToggle {
  planId: number;
  message: string;
}

export interface OfflineQueueSync {
  // The last tick the server refused, until the cook ticks something else.
  refused: RefusedToggle | null;
  clearRefused: () => void;
  // Before a Staple is saved as running low or out (DEC-118): ticks on it that
  // haven't been sent no longer count, and one on its way must land first.
  // Returns what it dropped, for `restoreTicks` if the save fails.
  dropTicks: (ingredientId: number) => Promise<QueuedToggle[]>;
  restoreTicks: (
    dropped: readonly QueuedToggle[],
    error: unknown,
  ) => Promise<void>;
}

function dropTicks(ingredientId: number): Promise<QueuedToggle[]> {
  return getOfflineQueueStore().dropIngredient(ingredientId);
}

async function restoreTicks(
  dropped: readonly QueuedToggle[],
  error: unknown,
): Promise<void> {
  // With no answer, the save may have gone through, and a tick put back would
  // undo it.
  if (answeredStatus(error) === undefined) return;
  await restoreToggles(getOfflineQueueStore(), dropped);
}

export const OfflineQueueSyncContext = createContext<OfflineQueueSync>({
  refused: null,
  clearRefused: () => undefined,
  dropTicks,
  restoreTicks,
});

export function useOfflineQueueSyncState(): OfflineQueueSync {
  return useContext(OfflineQueueSyncContext);
}

function hasStaple(
  list: GetShoppingListForPlanResult,
  ingredientId: number,
): boolean {
  return list.categories.some((category) =>
    category.lines.some(
      (line) => line.kind === 'staple' && line.ingredient.id === ingredientId,
    ),
  );
}

export function useOfflineQueueSync(): OfflineQueueSync {
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;
  const [refused, setRefused] = useState<RefusedToggle | null>(null);
  const queueRef = useRef<QueueDrain | null>(null);

  useEffect(() => {
    const store = getOfflineQueueStore();
    const queue = createQueueDrain({
      store,
      send: (input, signal) =>
        utilsRef.current.client.shopping.toggleChecked.mutate(input, {
          signal,
        }),
      onSent: (result) => {
        const { shopping, storage } = utilsRef.current;
        const { planId, ingredientId } = result;
        const list = shopping.getForPlan.getData({ planId });
        if (!list) return;
        // Enough to settle the one line without a refetch (DEC-36).
        shopping.getForPlan.setData(
          { planId },
          applyCheckPatch(
            list,
            ingredientId,
            result.isChecked,
            result.isMarked,
            result.staple,
          ),
        );
        // A Staple's tick changes its state (DEC-118), which the Storage
        // screen shows.
        if (hasStaple(list, ingredientId)) void storage.list.invalidate();
      },
      onRefused: ({ planId }, error) => {
        setRefused({
          planId,
          message:
            error instanceof Error ? error.message : 'Could not update line',
        });
        void utilsRef.current.shopping.getForPlan.invalidate({ planId });
      },
      onCaughtUp: () => {
        void utilsRef.current.shopping.getForPlan.invalidate();
        void utilsRef.current.storage.list.invalidate();
      },
    });
    queueRef.current = queue;
    function handleVisible(): void {
      if (document.visibilityState === 'visible') queue.drain();
    }
    const unsubscribe = store.subscribe(queue.drain);
    window.addEventListener('online', queue.drain);
    document.addEventListener('visibilitychange', handleVisible);
    queue.drain();
    return () => {
      queue.stop();
      unsubscribe();
      window.removeEventListener('online', queue.drain);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, []);

  const clearRefused = useCallback(() => {
    setRefused(null);
  }, []);
  const dropAndSettle = useCallback(async (ingredientId: number) => {
    const dropped = await dropTicks(ingredientId);
    await queueRef.current?.settled(ingredientId);
    return dropped;
  }, []);
  return useMemo(
    () => ({ refused, clearRefused, dropTicks: dropAndSettle, restoreTicks }),
    [refused, clearRefused, dropAndSettle],
  );
}
