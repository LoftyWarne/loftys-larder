import type {
  ShoppingListEntry,
  ShoppingListLine,
} from '@loftys-larder/shared';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { CategorySection } from '@/components/shopping/category-section.tsx';
import { ShoppingPlanPicker } from '@/components/shopping/plan-picker.tsx';
import { StorageGlanceBanner } from '@/components/shopping/storage-glance-banner.tsx';
import { StorageUseSheet } from '@/components/shopping/storage-use-sheet.tsx';
import { Button } from '@/components/ui/button.tsx';
import { useOfflineQueue } from '@/hooks/use-offline-queue.ts';
import { useOptimisticCheckToggle } from '@/hooks/use-optimistic-check-toggle.ts';
import { drainOfflineQueue } from '@/lib/offline-queue-drain.ts';
import { trpc } from '@/lib/trpc.ts';

export function ShoppingListPage(): React.ReactElement {
  const params = useParams({ from: '/_authed/plans/$planId_/shopping' });
  const planId = Number.parseInt(params.planId, 10);
  const idIsValid = Number.isInteger(planId) && planId > 0;

  const listQuery = trpc.shopping.getForPlan.useQuery(
    { planId },
    { enabled: idIsValid },
  );

  const [mutationError, setMutationError] = useState<string | null>(null);
  const offline = useOfflineQueue({ planId });
  const { toggle } = useOptimisticCheckToggle({
    planId,
    offlineQueueStore: offline.store,
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : 'Could not update line',
      );
    },
  });

  const [storageLineId, setStorageLineId] = useState<number | null>(null);
  const dismissGlance = trpc.shopping.dismissStorageGlance.useMutation();

  const drainMutation = trpc.shopping.toggleChecked.useMutation();
  const drainMutateAsyncRef = useRef(drainMutation.mutateAsync);
  drainMutateAsyncRef.current = drainMutation.mutateAsync;
  const utils = trpc.useUtils();

  // Drain on reconnect — and on mount if already online with queued entries.
  // Captive portals lie about `navigator.onLine` (FEAT-43 gotcha), so drain
  // failures stop short of clearing the entry; the next `online` flip retries.
  useEffect(() => {
    if (!offline.isOnline) return;
    const lifecycle = { cancelled: false };
    void (async () => {
      const result = await drainOfflineQueue(offline.store, (input) =>
        drainMutateAsyncRef.current(input),
      );
      if (lifecycle.cancelled) return;
      if (result.drained > 0 && idIsValid) {
        // A drained Staple tick restocks it (DEC-118).
        void utils.shopping.getForPlan.invalidate({ planId });
        void utils.storage.list.invalidate();
      }
    })();
    return () => {
      lifecycle.cancelled = true;
    };
  }, [offline.isOnline, offline.store, utils, planId, idIsValid]);

  function handleToggle(line: ShoppingListEntry, nextChecked: boolean): void {
    setMutationError(null);
    toggle({
      planId,
      ingredientId: line.ingredient.id,
      isChecked: nextChecked,
    });
  }

  function handleToggleMark(line: ShoppingListLine, nextMarked: boolean): void {
    setMutationError(null);
    toggle({
      planId,
      ingredientId: line.ingredient.id,
      isChecked: true,
      isMarked: nextMarked,
    });
  }

  if (!idIsValid) {
    return <p role="alert">Invalid plan id.</p>;
  }
  if (listQuery.isLoading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading shopping list…
      </p>
    );
  }
  if (listQuery.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {listQuery.error.message}
      </p>
    );
  }
  if (!listQuery.data) return <p role="alert">Shopping list not found.</p>;

  const list = listQuery.data;
  const hasLines = list.categories.some((cat) => cat.lines.length > 0);
  const markedCount = list.categories
    .flatMap((cat) => cat.lines)
    .filter(
      (line) => line.kind !== 'staple' && line.isChecked && line.isMarked,
    ).length;
  const reviewLabel =
    markedCount > 0
      ? `Storage review (${String(markedCount)})`
      : 'Storage review';
  const storageLine =
    list.categories
      .flatMap((cat) => cat.lines)
      .find(
        (line): line is ShoppingListLine =>
          line.kind !== 'staple' && line.ingredient.id === storageLineId,
      ) ?? null;

  function handleDismissGlance(): void {
    utils.shopping.getForPlan.setData({ planId }, (current) =>
      current ? { ...current, showStorageGlance: false } : current,
    );
    dismissGlance.mutate(
      { planId },
      {
        onError: () => {
          void utils.shopping.getForPlan.invalidate({ planId });
        },
      },
    );
  }

  return (
    <section
      data-shopping-list-page
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <header className="space-y-3" data-print-hide>
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Shopping list</h1>
          <p className="text-sm text-muted-foreground">
            Tap items off as you shop. The list refreshes when you reload.
          </p>
        </div>
        <ShoppingPlanPicker currentPlanId={planId} />
        {offline.isOnline ? (
          <Button asChild variant="outline">
            <Link
              to="/plans/$planId/storage-review"
              params={{ planId: String(planId) }}
            >
              {reviewLabel}
            </Link>
          </Button>
        ) : (
          <Button variant="outline" disabled>
            {reviewLabel}
          </Button>
        )}
        {!offline.isOnline && (
          <p
            data-shopping-offline-banner
            role="status"
            className="text-sm text-muted-foreground"
          >
            Offline — toggles will sync when you reconnect.
          </p>
        )}
      </header>
      {list.showStorageGlance && (
        <StorageGlanceBanner
          onDismiss={handleDismissGlance}
          dismissing={dismissGlance.isPending}
        />
      )}
      {mutationError && (
        <p role="alert" className="text-sm text-destructive">
          {mutationError}
        </p>
      )}
      {hasLines ? (
        <div className="space-y-6">
          {list.categories.map((cat) => (
            <CategorySection
              key={cat.category.id}
              category={cat}
              onToggle={handleToggle}
              onToggleMark={handleToggleMark}
              queuedIngredientIds={offline.queuedIngredientIds}
              onOpenStorage={(line) => {
                setStorageLineId(line.ingredient.id);
              }}
              canReserve={offline.isOnline}
            />
          ))}
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Nothing to shop for — this plan has no ingredient-bearing slots yet.
        </p>
      )}
      <StorageUseSheet
        planId={planId}
        line={storageLine}
        online={offline.isOnline}
        onClose={() => {
          setStorageLineId(null);
        }}
      />
    </section>
  );
}
