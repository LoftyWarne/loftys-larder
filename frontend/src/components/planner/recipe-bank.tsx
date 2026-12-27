import { useDraggable } from '@dnd-kit/core';
import type { ListRecipesCursor, RecipeListItem } from '@loftys-larder/shared';
import { useEffect, useState } from 'react';

import { HealthScoreChip } from '@/components/health-score-chip.tsx';
import { Button } from '@/components/ui/button.tsx';
import { TagFilter } from '@/components/tag-filter.tsx';
import { Input } from '@/components/ui/input.tsx';
import { trpc } from '@/lib/trpc.ts';
import { cn } from '@/lib/utils.ts';

const SEARCH_DEBOUNCE_MS = 200;
const PAGE_SIZE = 30;

export interface RecipeBankProps {
  // When true, each row registers as a dnd-kit draggable so it can be dragged
  // onto a slot — the only way the bank assigns a recipe.
  dndEnabled?: boolean;
}

export function RecipeBank({
  dndEnabled = false,
}: RecipeBankProps): React.ReactElement {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tagIds, setTagIds] = useState<number[]>([]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(handle);
    };
  }, [searchInput]);

  const listQuery = trpc.recipes.list.useInfiniteQuery(
    {
      search: debouncedSearch || undefined,
      tagIds: tagIds.length > 0 ? tagIds : undefined,
      includePickerHidden: true,
      limit: PAGE_SIZE,
    },
    {
      getNextPageParam: (lastPage): ListRecipesCursor | undefined =>
        lastPage.nextCursor ?? undefined,
    },
  );

  const recipes = listQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const hasSearch = debouncedSearch.length > 0 || tagIds.length > 0;

  return (
    <aside
      aria-label="Recipe bank"
      className="flex h-full flex-col gap-3 rounded-md border border-input bg-card p-3"
    >
      <Input
        type="search"
        placeholder="Search recipes"
        aria-label="Search recipes"
        value={searchInput}
        onChange={(event) => {
          setSearchInput(event.target.value);
        }}
      />

      <TagFilter selectedIds={tagIds} onChange={setTagIds} />

      {listQuery.isLoading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading recipes…
        </p>
      )}

      {listQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load recipes: {listQuery.error.message}
        </p>
      )}

      {!listQuery.isLoading && !listQuery.error && recipes.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {hasSearch ? 'No recipes match your search.' : 'No recipes yet.'}
        </p>
      )}

      <ul
        aria-label="Pickable recipes"
        className="flex flex-1 flex-col gap-2 overflow-y-auto"
      >
        {recipes.map((recipe) => (
          <RecipeBankRow
            key={recipe.id}
            recipe={recipe}
            dndEnabled={dndEnabled}
          />
        ))}
      </ul>

      {listQuery.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void listQuery.fetchNextPage();
          }}
          disabled={listQuery.isFetchingNextPage}
        >
          {listQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </aside>
  );
}

interface RecipeBankRowProps {
  recipe: RecipeListItem;
  dndEnabled: boolean;
}

function RecipeBankRow({
  recipe,
  dndEnabled,
}: RecipeBankRowProps): React.ReactElement {
  // Hook always called; `disabled` short-circuits the drag when we're not in
  // desktop tier. Keeping the hook unconditional satisfies the rules-of-hooks
  // when `dndEnabled` flips on a viewport resize.
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `recipe:${String(recipe.id)}`,
    data: { kind: 'recipe', recipe },
    disabled: !dndEnabled,
  });
  return (
    <li>
      <button
        type="button"
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        className={cn(
          'flex w-full items-center gap-3 rounded-md border border-input bg-background p-2 text-left transition hover:border-primary focus:outline-none focus:ring-2 focus:ring-ring',
          dndEnabled && 'cursor-grab',
          isDragging && 'opacity-40',
        )}
      >
        {recipe.imageUrl !== null && (
          <img
            src={recipe.imageUrl}
            alt=""
            className="h-12 w-12 shrink-0 rounded object-cover"
          />
        )}
        <span className="flex flex-col">
          <span className="font-medium">{recipe.name}</span>
          <span className="text-xs text-muted-foreground">
            {String(recipe.baseServings)} servings
            {recipe.isBase && ' · base'}
            <HealthScoreChip
              healthScore={recipe.healthScore}
              compact
              className="ml-1 align-middle"
            />
          </span>
        </span>
      </button>
    </li>
  );
}
