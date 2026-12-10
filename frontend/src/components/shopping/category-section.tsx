import type {
  ShoppingListCategory,
  ShoppingListEntry,
  ShoppingListLine,
} from '@loftys-larder/shared';

import { ListLine } from './list-line.tsx';
import { StapleLine } from './staple-line.tsx';

export interface CategorySectionProps {
  category: ShoppingListCategory;
  onToggle: (line: ShoppingListEntry, nextChecked: boolean) => void;
  onToggleMark?: (line: ShoppingListLine, nextMarked: boolean) => void;
  queuedIngredientIds?: ReadonlySet<number>;
  onOpenStorage?: (line: ShoppingListLine) => void;
  canReserve?: boolean;
}

// Section per ingredient category. Headers and lines, Staples among them,
// render in the order the server returns.
export function CategorySection({
  category,
  onToggle,
  onToggleMark,
  queuedIngredientIds,
  onOpenStorage,
  canReserve,
}: CategorySectionProps): React.ReactElement {
  return (
    <section
      data-shopping-category
      data-category-id={category.category.id}
      className="space-y-1"
    >
      <h2 className="text-lg font-semibold tracking-tight">
        {category.category.name}
      </h2>
      <ul className="rounded-md border bg-card px-3">
        {category.lines.map((line) => {
          const isQueued =
            queuedIngredientIds?.has(line.ingredient.id) ?? false;
          return line.kind === 'staple' ? (
            <StapleLine
              key={line.ingredient.id}
              line={line}
              onToggle={onToggle}
              isQueued={isQueued}
            />
          ) : (
            <ListLine
              key={line.ingredient.id}
              line={line}
              onToggle={onToggle}
              isQueued={isQueued}
              onToggleMark={onToggleMark}
              onOpenStorage={onOpenStorage}
              canReserve={canReserve}
            />
          );
        })}
      </ul>
    </section>
  );
}
