import type {
  PlanSlot,
  PlanSlotItem,
  RecipeListItem,
  UpdateSlotInput,
} from '@loftys-larder/shared';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { ShoppingCart } from 'lucide-react';
import { useMemo, useState } from 'react';

import { DndProvider } from '@/components/planner/dnd-provider.tsx';
import { HealthScoreAverageBadge } from '@/components/planner/health-score-average-badge.tsx';
import { PlannerGrid } from '@/components/planner/planner-grid.tsx';
import { PlantPointsBadge } from '@/components/planner/plant-points-badge.tsx';
import { RecipeBank } from '@/components/planner/recipe-bank.tsx';
import { SlotEditorSheet } from '@/components/planner/slot-editor-sheet.tsx';
import {
  StoreDialog,
  type StoreCounts,
} from '@/components/planner/store-dialog.tsx';
import { Button } from '@/components/ui/button.tsx';
import { useDayHealthScores } from '@/hooks/use-day-health-scores.ts';
import { useDayPlantPoints } from '@/hooks/use-day-plant-points.ts';
import { useIsLargeViewport } from '@/hooks/use-is-large-viewport.ts';
import { useOptimisticSlotRelocate } from '@/hooks/use-optimistic-slot-relocate.ts';
import {
  replaceSlot,
  useOptimisticSlotUpdate,
} from '@/hooks/use-optimistic-slot-update.ts';
import { deriveBaseBalances } from '@/lib/serving-variation-supply.ts';
import { describeStoredLimits } from '@/lib/stored-limits.ts';
import {
  clampRange,
  eachDateInRange,
  formatDayRangeLabel,
  isPastPlan,
} from '@/lib/date-utils.ts';
import { trpc } from '@/lib/trpc.ts';

export function PlannerPage(): React.ReactElement {
  const params = useParams({ from: '/_authed/plans/$planId' });
  const search = useSearch({ from: '/_authed/plans/$planId' });
  const planId = Number.parseInt(params.planId, 10);
  const idIsValid = Number.isInteger(planId) && planId > 0;

  // FEAT-40 — the bank and DnD travel together. At `lg+` the bank renders
  // alongside the grid and dnd-kit mounts; below `lg` the bank is hidden and
  // slot assignment routes through the editor sheet only.
  const isLargeViewport = useIsLargeViewport();

  const planQuery = trpc.plans.get.useQuery(
    { id: planId },
    { enabled: idIsValid },
  );
  const membersQuery = trpc.user.listHouseholdMembers.useQuery();

  const [editingSlotId, setEditingSlotId] = useState<number | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  // Why a lowered Freezer or Fridge count stopped short (FEAT-79).
  const [storedNotice, setStoredNotice] = useState<string | null>(null);
  // The dish whose "Store…" dialog is open, by slot-item id.
  const [storingItemId, setStoringItemId] = useState<number | null>(null);
  const [storeError, setStoreError] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const { update, isPending } = useOptimisticSlotUpdate({
    planId,
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : 'Slot update failed',
      );
    },
    onStoredLimits: (limits) => {
      setStoredNotice(describeStoredLimits(limits));
    },
  });

  const storeMutation = trpc.slots.store.useMutation({
    onSuccess: (data) => {
      const current = utils.plans.get.getData({ id: planId });
      if (current) {
        utils.plans.get.setData(
          { id: planId },
          replaceSlot(current, data.slot),
        );
      }
      void utils.storage.list.invalidate();
      setStoredNotice(describeStoredLimits(data.storedLimits));
      setStoringItemId(null);
    },
    onError: (err) => {
      setStoreError(err.message);
    },
  });

  const { relocate } = useOptimisticSlotRelocate({
    planId,
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : 'Slot relocation failed',
      );
    },
  });

  const editingSlot = useMemo<PlanSlot | null>(() => {
    if (editingSlotId === null) return null;
    return (
      planQuery.data?.slots.find((slot) => slot.id === editingSlotId) ?? null
    );
  }, [editingSlotId, planQuery.data]);

  // One pass per plan render — recomputed when the cache mutates. Treats cooked
  // base as a pool meals draw down (1:1) and walks the plan in cook-before-eat
  // order: `shortfallBySlot` flags slots that ate more base than was cooked so
  // far; `remainingByBase` is the end-of-plan leftover per base.
  const baseBalances = useMemo(
    () =>
      planQuery.data
        ? deriveBaseBalances(planQuery.data.slots)
        : {
            shortfallBySlot: new Map<number, number>(),
            shortfallByItem: new Map<number, number>(),
            remainingByBase: new Map<number, number>(),
          },
    [planQuery.data],
  );

  // Plant-points display (FEAT-41). Per-day badges via N batched `forDay`
  // queries; plan-total badge via a single `forPlan`. Cache invalidation on
  // slot mutations lives in the optimistic hooks themselves so the badges
  // refresh in lock-step with the slots they derive from.
  const visibleDateRange = useMemo(() => {
    if (!planQuery.data) return null;
    return clampRange(
      planQuery.data.startDate,
      planQuery.data.endDate,
      search.start,
      search.end,
    );
  }, [planQuery.data, search.start, search.end]);
  const visibleDates = useMemo(
    () =>
      visibleDateRange
        ? eachDateInRange(visibleDateRange.start, visibleDateRange.end)
        : [],
    [visibleDateRange],
  );
  const storingItem = useMemo<PlanSlotItem | null>(() => {
    if (storingItemId === null) return null;
    for (const slot of planQuery.data?.slots ?? []) {
      const found = slot.items.find((item) => item.id === storingItemId);
      if (found) return found;
    }
    return null;
  }, [storingItemId, planQuery.data]);

  const planTotalQuery = trpc.plants.forPlan.useQuery(
    { planId },
    { enabled: idIsValid && Boolean(planQuery.data) },
  );
  const dayPlantCounts = useDayPlantPoints(planId, visibleDates);
  const planHealthScoreQuery = trpc.healthScores.forPlan.useQuery(
    { planId },
    { enabled: idIsValid && Boolean(planQuery.data) },
  );
  const dayHealthScores = useDayHealthScores(planId, visibleDates);

  if (!idIsValid) {
    return <p role="alert">Invalid plan id.</p>;
  }
  if (planQuery.isLoading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading plan…
      </p>
    );
  }
  if (planQuery.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {planQuery.error.message}
      </p>
    );
  }
  if (!planQuery.data) return <p role="alert">Plan not found.</p>;

  const plan = planQuery.data;
  const visible = clampRange(
    plan.startDate,
    plan.endDate,
    search.start,
    search.end,
  );

  function handleSlotClick(slot: PlanSlot): void {
    setEditingSlotId(slot.id);
  }

  function handleSlotClear(slot: PlanSlot): void {
    setMutationError(null);
    setStoredNotice(null);
    // Full clear (meal + base) — empties the slot's items entirely.
    update({
      input: {
        slotId: slot.id,
        slotType: 'empty',
        leftoversSource: null,
        chefUserId: null,
        comment: null,
        items: [],
        dinerUserIds: [],
        guestCount: 0,
      },
      optimisticItems: [],
    });
  }

  function handleSave(
    input: UpdateSlotInput,
    options?: { optimisticItems?: PlanSlotItem[] },
  ): void {
    setMutationError(null);
    setStoredNotice(null);
    update({ input, optimisticItems: options?.optimisticItems });
    setEditingSlotId(null);
  }

  function handleStoreOpen(_slot: PlanSlot, item: PlanSlotItem): void {
    setMutationError(null);
    setStoredNotice(null);
    setStoreError(null);
    setStoringItemId(item.id);
  }

  function handleStoreSubmit(counts: StoreCounts): void {
    if (storingItemId === null) return;
    setStoreError(null);
    storeMutation.mutate({ slotItemId: storingItemId, ...counts });
  }

  function handleDragAssign({
    recipe,
    slot,
  }: {
    recipe: RecipeListItem;
    slot: PlanSlot;
  }): void {
    setMutationError(null);
    setStoredNotice(null);
    update(assignSingleEat(slot, recipe));
  }

  function handleDragRelocate({
    sourceSlot,
    destSlot,
  }: {
    sourceSlot: PlanSlot;
    destSlot: PlanSlot;
  }): void {
    setMutationError(null);
    setStoredNotice(null);
    relocate({ sourceSlotId: sourceSlot.id, destSlotId: destSlot.id });
  }

  const plannerSection = (
    <section
      className={
        isLargeViewport
          ? 'mx-auto grid w-full max-w-6xl gap-4 lg:grid-cols-[16rem_1fr]'
          : 'mx-auto flex w-full max-w-6xl flex-col gap-4'
      }
    >
      {isLargeViewport && (
        <div className="lg:max-h-[calc(100vh-6rem)] lg:overflow-hidden">
          <RecipeBank dndEnabled />
        </div>
      )}
      <div className="space-y-4">
        <header className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2">
            <h1 className="text-lg font-semibold md:text-2xl">
              {formatDayRangeLabel(plan.startDate, plan.endDate)}
            </h1>
            <PlantPointsBadge
              count={planTotalQuery.data?.count ?? null}
              variant="plan"
            />
            <HealthScoreAverageBadge
              value={planHealthScoreQuery.data ?? null}
              variant="plan"
            />
          </div>
          {!isPastPlan(plan.endDate) && (
            <Button asChild size="sm" variant="outline">
              <Link
                to="/plans/$planId/shopping"
                params={{ planId: String(plan.id) }}
                aria-label="Shopping list"
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                <span className="hidden md:inline">Shopping list</span>
              </Link>
            </Button>
          )}
        </header>
        {mutationError && (
          <p role="alert" className="text-sm text-destructive">
            {mutationError}
          </p>
        )}
        {storedNotice && (
          <p role="status" className="text-sm text-muted-foreground">
            {storedNotice}
          </p>
        )}
        {visible ? (
          <PlannerGrid
            slots={plan.slots}
            members={membersQuery.data?.members ?? []}
            rangeStart={visible.start}
            rangeEnd={visible.end}
            shortfallBySlot={baseBalances.shortfallBySlot}
            shortfallByItem={baseBalances.shortfallByItem}
            dayPlantCounts={dayPlantCounts}
            dayHealthScores={dayHealthScores}
            // Slot ↔ slot drag works at every viewport — touch-and-hold
            // (200 ms) lifts a populated slot, drops on another slot to
            // move or swap. Bank → slot still only at `lg+`, since the
            // bank itself is only mounted there.
            dndEnabled
            onSlotClick={handleSlotClick}
            onSlotClear={handleSlotClear}
            // While a slot save is in flight its dishes carry placeholder ids
            // until the server answers, so Store… waits for the real ones.
            onSlotItemStore={isPending ? undefined : handleStoreOpen}
          />
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            The selected date range is outside this plan.
          </p>
        )}
      </div>
      <SlotEditorSheet
        open={editingSlot !== null}
        slot={editingSlot}
        members={membersQuery.data?.members ?? []}
        isSaving={isPending}
        slots={plan.slots}
        onClose={() => {
          setEditingSlotId(null);
        }}
        onSave={handleSave}
      />
      <StoreDialog
        item={storingItem}
        remainingInPlan={
          storingItem
            ? (baseBalances.remainingByBase.get(storingItem.recipeId) ?? 0)
            : 0
        }
        isSaving={storeMutation.isPending}
        error={storeError}
        onClose={() => {
          setStoringItemId(null);
        }}
        onSubmit={handleStoreSubmit}
      />
    </section>
  );

  // DndProvider wraps the planner at every viewport so slot ↔ slot drag
  // works on phones and tablets too. The bank → slot path only triggers
  // when the bank is mounted (lg+), so on smaller viewports the only
  // active DnD interaction is slot relocate/swap.
  return (
    <DndProvider
      onAssignRecipeToSlot={handleDragAssign}
      onRelocateSlot={handleDragRelocate}
    >
      {plannerSection}
    </DndProvider>
  );
}

// Assign a single eaten dish to a slot (bank → slot drag-drop): the
// slot becomes a one-item "cooking in" occasion. Attendance already on the slot
// is preserved — assigning a dish doesn't change who's eating. The optimistic
// item previews the dish name until the server row settles.
function assignSingleEat(
  slot: PlanSlot,
  recipe: RecipeListItem,
): { input: UpdateSlotInput; optimisticItems: PlanSlotItem[] } {
  // Default quantities like the editor (DEC-91): `eaten` follows the slot
  // headcount, falling back to the recipe's base servings; a base cooks its
  // batch size, everything else cooks what it eats.
  const headcount = slot.dinerUserIds.length + slot.guestCount;
  const eaten = headcount > 0 ? headcount : recipe.baseServings;
  const prepared = recipe.isBase ? recipe.baseServings : eaten;
  return {
    input: {
      slotId: slot.id,
      slotType: 'recipe',
      leftoversSource: null,
      chefUserId: null,
      comment: null,
      items: [
        {
          recipeId: recipe.id,
          prepared,
          eaten,
          sortOrder: 0,
        },
      ],
      dinerUserIds: slot.dinerUserIds,
      guestCount: slot.guestCount,
    },
    optimisticItems: [
      {
        id: 1,
        recipeId: recipe.id,
        recipeName: recipe.name,
        recipeImageUrl: recipe.imageUrl,
        isBase: recipe.isBase,
        baseRecipeId: recipe.baseRecipeId,
        isDeleted: recipe.isDeleted,
        prepared,
        eaten,
        frozen: 0,
        chilled: 0,
        fromStorage: 0,
        reserved: 0,
        storageLocations: [],
        healthScore: recipe.healthScore,
        sortOrder: 0,
      },
    ],
  };
}
