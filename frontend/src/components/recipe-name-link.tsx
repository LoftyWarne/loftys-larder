import type { PlanSlotItem } from '@loftys-larder/shared';
import { Link } from '@tanstack/react-router';

import { useRecipePreview } from '@/lib/recipe-preview.ts';
import { dishServingsSearch } from '@/lib/slot-display.ts';

// A dish name, linking through to its recipe detail page. A recipe soft-deleted
// after assignment renders tagged "(deleted)" (DEC-21) and never links — there's
// no live recipe to open. Names stay plain text (DEC-49). A dish being cooked
// opens scaled to the portions prepared (DEC-98); one only eaten here
// (leftovers, `prepared = 0`) opens at the recipe's own servings. Under a
// RecipePreviewContext a plain tap opens the preview instead, while the link
// stays a link, so a modified click still opens the page in a new tab.
export function RecipeNameLink({
  item,
}: {
  item: Pick<
    PlanSlotItem,
    'recipeId' | 'recipeName' | 'isDeleted' | 'prepared'
  >;
}): React.ReactElement {
  const openPreview = useRecipePreview();
  if (item.isDeleted) {
    return (
      <>
        {item.recipeName}
        <span className="ml-1 text-xs text-muted-foreground">(deleted)</span>
      </>
    );
  }
  const search = dishServingsSearch(item);
  return (
    <Link
      to="/recipes/$recipeId"
      params={{ recipeId: String(item.recipeId) }}
      search={search}
      onClick={
        openPreview
          ? (event) => {
              if (isPlainClick(event)) {
                event.preventDefault();
                openPreview({
                  recipeId: item.recipeId,
                  recipeName: item.recipeName,
                  servings: search.servings ?? null,
                });
              }
            }
          : undefined
      }
      className="font-medium text-primary underline-offset-2 hover:underline focus-visible:underline"
    >
      {item.recipeName}
    </Link>
  );
}

function isPlainClick(event: React.MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
