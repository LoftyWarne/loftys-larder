import type {
  CreateIngredientInput,
  ShoppingListLine,
  StorageLocation,
} from '@loftys-larder/shared';
import { Link, useParams } from '@tanstack/react-router';
import { useId, useRef, useState } from 'react';

import { IngredientForm } from '@/components/ingredient-form.tsx';
import {
  SearchableCombobox,
  type SearchableComboboxOption,
} from '@/components/searchable-combobox.tsx';
import {
  ReviewItemCard,
  type ReviewIngredient,
} from '@/components/shopping/review-item-card.tsx';
import { StapleStockDialog } from '@/components/storage/staple-stock-dialog.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { useOfflineQueue } from '@/hooks/use-offline-queue.ts';
import { useOnlineStatus } from '@/hooks/use-online-status.ts';
import { useStapleMarking } from '@/hooks/use-staple-marking.ts';
import { todayInLondon } from '@/lib/date-utils.ts';
import { getDomainErrorCode } from '@/lib/domain-error.ts';
import { applyQueuedToggles } from '@/lib/shopping-check-patch.ts';
import { trpc } from '@/lib/trpc.ts';

// A plan's Storage Review (DEC-118): the bought items marked on its list,
// plus anything extra, each confirmed into storage or skipped.
export function StorageReviewPage(): React.ReactElement {
  const params = useParams({ from: '/_authed/plans/$planId_/storage-review' });
  const planId = Number.parseInt(params.planId, 10);
  const idIsValid = Number.isInteger(planId) && planId > 0;

  const utils = trpc.useUtils();
  const online = useOnlineStatus();
  const queue = useOfflineQueue({ planId });
  const listQuery = trpc.shopping.getForPlan.useQuery(
    { planId },
    { enabled: idIsValid },
  );
  const storageQuery = trpc.storage.list.useQuery();
  const ingredientsQuery = trpc.ingredients.list.useQuery();
  const skipMutation = trpc.shopping.skipReviewItem.useMutation();
  const marking = useStapleMarking();
  const [extraIds, setExtraIds] = useState<readonly number[]>([]);
  const [status, setStatus] = useState('');
  const statusRef = useRef<HTMLParagraphElement>(null);

  if (!idIsValid) return <p role="alert">Invalid plan id.</p>;

  const error = listQuery.error ?? storageQuery.error ?? ingredientsQuery.error;
  // Not the server's, which may come from the offline cache.
  const today = todayInLondon();
  const list =
    listQuery.data && applyQueuedToggles(listQuery.data, queue.entries);
  const storage = storageQuery.data;
  const ingredients = ingredientsQuery.data;

  const marked =
    list?.categories
      .flatMap((cat) => cat.lines)
      .filter(
        (line): line is ShoppingListLine =>
          line.kind === 'ingredient' && line.isChecked && line.isMarked,
      ) ?? [];
  const markedIds = new Set(marked.map((line) => line.ingredient.id));
  const extras = extraIds.filter((id) => !markedIds.has(id));

  // Moves focus too, as the item it was on has gone, unless the cook has
  // already started on another.
  function announce(id: number, message: string): void {
    setStatus(message);
    const active = document.activeElement;
    const isElsewhere =
      active !== null &&
      active !== document.body &&
      active.closest(`[data-review-item="${String(id)}"]`) === null;
    if (!isElsewhere) statusRef.current?.focus();
  }

  async function refresh(): Promise<void> {
    await Promise.all([
      utils.shopping.getForPlan.invalidate(),
      utils.storage.list.invalidate(),
      utils.ingredients.list.invalidate(),
    ]);
  }

  function dropExtra(id: number): void {
    setExtraIds((ids) => ids.filter((other) => other !== id));
  }

  async function handleReviewed(id: number, message: string): Promise<void> {
    dropExtra(id);
    await refresh();
    announce(id, message);
  }

  async function handleDismiss(
    ingredient: ReviewIngredient,
    source: 'marked' | 'extra',
  ): Promise<void> {
    if (source === 'extra') {
      dropExtra(ingredient.id);
      announce(ingredient.id, `Removed ${ingredient.name}.`);
      return;
    }
    await skipMutation.mutateAsync({ planId, ingredientId: ingredient.id });
    await utils.shopping.getForPlan.invalidate({ planId });
    announce(ingredient.id, `Skipped ${ingredient.name}.`);
  }

  function heldIn(ingredientId: number): StorageLocation[] {
    return [
      ...new Set(
        (storage?.items ?? [])
          .filter(
            (item) =>
              item.target.kind === 'ingredient' &&
              item.target.ingredientId === ingredientId,
          )
          .map((item) => item.location),
      ),
    ];
  }

  function reviewIngredient(id: number): ReviewIngredient | null {
    const found = ingredients?.find((ingredient) => ingredient.id === id);
    if (!found) return null;
    return {
      id,
      name: found.name,
      unitName: found.defaultUnitName,
      averageShelfLifeDays: found.averageShelfLifeDays,
      stapleLocation: found.stapleLocation,
    };
  }

  function renderItem(
    id: number,
    source: 'marked' | 'extra',
  ): React.ReactElement | null {
    const ingredient = reviewIngredient(id);
    if (!ingredient) return null;
    return (
      <li key={id} data-review-item={id}>
        <ReviewItemCard
          planId={planId}
          ingredient={ingredient}
          source={source}
          heldIn={heldIn(id)}
          today={today}
          online={online}
          isUnsent={queue.entries.some(
            (entry) => entry.planId === planId && entry.ingredientId === id,
          )}
          marking={marking}
          onReviewed={(message) => handleReviewed(id, message)}
          onDismiss={() => handleDismiss(ingredient, source)}
        />
      </li>
    );
  }

  return (
    <section
      data-storage-review-page
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <header className="space-y-1">
        <Link
          to="/plans/$planId/shopping"
          params={{ planId: String(planId) }}
          className="text-sm text-primary underline-offset-2 hover:underline"
        >
          Back to the shopping list
        </Link>
        <h1 className="text-2xl font-semibold">Storage review</h1>
        <p className="text-sm text-muted-foreground">
          Add what you bought to storage. Nothing changes until you confirm it.
        </p>
      </header>

      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You’re offline. The storage review needs a connection.
        </p>
      )}
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm font-medium focus:outline-none"
      >
        {status}
      </p>

      {!list || !storage || !ingredients ? (
        // A refetch that fails keeps the items, and what's been typed in them.
        error ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t load the storage review. Reload to try again.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )
      ) : (
        <>
          {marked.length === 0 && extras.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing to review. Tick an item on the shopping list and tap “Add
              to storage”, or add something below.
            </p>
          ) : (
            <ul className="space-y-4" aria-label="To review">
              {marked.map((line) => renderItem(line.ingredient.id, 'marked'))}
              {extras.map((id) => renderItem(id, 'extra'))}
            </ul>
          )}
          <ExtraPicker
            disabled={!online}
            onPick={(id, name) => {
              if (markedIds.has(id) || extraIds.includes(id)) {
                setStatus(`${name} is already here.`);
                return;
              }
              setStatus('');
              setExtraIds((ids) => [...ids, id]);
            }}
          />
        </>
      )}
      <StapleStockDialog marking={marking} />
    </section>
  );
}

// Adds something bought that wasn't marked, creating the ingredient if it's
// new.
function ExtraPicker({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (id: number, name: string) => void;
}): React.ReactElement {
  const fieldId = useId();
  const utils = trpc.useUtils();
  const createMutation = trpc.ingredients.create.useMutation();
  const [creatingName, setCreatingName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string>();
  // A fresh picker after each pick, since the old one keeps the picked name.
  const [pickCount, setPickCount] = useState(0);
  const referencesQuery = trpc.ingredients.references.useQuery(undefined, {
    enabled: creatingName !== null,
  });
  const references = referencesQuery.data;

  function pick(id: number, name: string): void {
    setPickCount((count) => count + 1);
    onPick(id, name);
  }

  async function search(
    query: string,
  ): Promise<readonly SearchableComboboxOption[]> {
    const trimmed = query.trim();
    const rows = await utils.ingredients.list.fetch(
      trimmed ? { search: trimmed } : undefined,
    );
    return rows.map((row) => ({ id: row.id, label: row.name }));
  }

  async function create(values: CreateIngredientInput): Promise<void> {
    setNameError(undefined);
    let created;
    try {
      created = await createMutation.mutateAsync(values);
    } catch (caught) {
      if (getDomainErrorCode(caught) === 'INGREDIENT_NAME_TAKEN') {
        setNameError('An ingredient with this name already exists');
        return;
      }
      throw caught;
    }
    await utils.ingredients.list.invalidate();
    setCreatingName(null);
    pick(created.id, created.name);
  }

  return (
    <div className="space-y-1">
      <label htmlFor={`${fieldId}-extra`} className="text-sm font-medium">
        Bought something else?
      </label>
      <SearchableCombobox
        key={pickCount}
        id={`${fieldId}-extra`}
        value={null}
        onChange={(option) => {
          if (option) pick(option.id, option.label);
        }}
        searchQuery={search}
        placeholder="Search ingredients"
        disabled={disabled}
        onCreate={(query) => {
          setNameError(undefined);
          setCreatingName(query);
        }}
        createLabel={(query) => `Create “${query}”`}
      />
      <Dialog
        open={creatingName !== null}
        onOpenChange={(open) => {
          if (!open) setCreatingName(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New ingredient</DialogTitle>
            <DialogDescription>
              Adds a new ingredient to your household, then to this review.
            </DialogDescription>
          </DialogHeader>
          {creatingName !== null && references ? (
            <IngredientForm
              references={references}
              defaultValues={{
                name: creatingName,
                categoryId: references.categories[0]?.id ?? 0,
                defaultUnitId: references.units[0]?.id ?? 0,
                isPlant: false,
                averageShelfLifeDays: null,
              }}
              submitLabel="Create ingredient"
              nameError={nameError}
              onSubmit={create}
              showStaple={false}
              onCancel={() => {
                setCreatingName(null);
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
