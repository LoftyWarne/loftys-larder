import { useEffect, useMemo, useState } from 'react';

import { useOnlineStatus } from '@/hooks/use-online-status.ts';
import {
  getOfflineQueueStore,
  type OfflineQueueStore,
  type QueuedToggle,
} from '@/lib/offline-queue.ts';

// Bridges the offline queue store + the online flag into React. The store
// is the singleton from `getOfflineQueueStore()` by default; tests inject an
// in-memory implementation.

// Every tick passes through the queue, so one is only called pending once it
// has taken longer than a save normally does, or at once while offline.
const PENDING_AFTER_MS = 2_000;

export interface UseOfflineQueueResult {
  store: OfflineQueueStore;
  entries: readonly QueuedToggle[];
  // The plan's lines to show as waiting to sync.
  pendingIngredientIds: ReadonlySet<number>;
  isOnline: boolean;
}

export interface UseOfflineQueueOptions {
  planId: number;
  store?: OfflineQueueStore;
}

function sameEntries(
  a: readonly QueuedToggle[],
  b: readonly QueuedToggle[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) return false;
    if (
      left.planId !== right.planId ||
      left.ingredientId !== right.ingredientId ||
      left.isChecked !== right.isChecked ||
      left.isMarked !== right.isMarked ||
      left.queuedAt !== right.queuedAt
    ) {
      return false;
    }
  }
  return true;
}

export function useOfflineQueue({
  planId,
  store: injected,
}: UseOfflineQueueOptions): UseOfflineQueueResult {
  const store = useMemo(() => injected ?? getOfflineQueueStore(), [injected]);
  const [entries, setEntries] = useState<readonly QueuedToggle[]>([]);
  const isOnline = useOnlineStatus();

  useEffect(() => {
    let cancelled = false;
    function refresh(): void {
      void store.list().then((next) => {
        if (cancelled) return;
        setEntries((prev) => (sameEntries(prev, next) ? prev : next));
      });
    }
    refresh();
    const unsubscribe = store.subscribe(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [store]);

  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  useEffect(() => {
    const timers = entries.map((entry) => {
      const wait = entry.queuedAt + PENDING_AFTER_MS - Date.now();
      return setTimeout(
        () => {
          setCheckedAt(Date.now());
        },
        Math.max(0, wait),
      );
    });
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [entries]);

  const pendingIngredientIds = useMemo(() => {
    const ids = new Set<number>();
    for (const entry of entries) {
      if (entry.planId !== planId) continue;
      if (!isOnline || entry.queuedAt + PENDING_AFTER_MS <= checkedAt) {
        ids.add(entry.ingredientId);
      }
    }
    return ids;
  }, [entries, planId, isOnline, checkedAt]);

  return { store, entries, pendingIngredientIds, isOnline };
}
