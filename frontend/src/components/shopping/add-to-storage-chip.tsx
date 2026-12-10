import type { ShoppingListLine } from '@loftys-larder/shared';
import { Check, Plus } from 'lucide-react';

import { cn } from '@/lib/utils.ts';

// Marks a ticked line for the plan's Storage Review, or unmarks it (DEC-118).
// Nothing goes into storage until it's confirmed there. A line already added
// shows that instead, with nothing to tap.
export function AddToStorageChip({
  line,
  onToggleMark,
}: {
  line: ShoppingListLine;
  onToggleMark: (line: ShoppingListLine, nextMarked: boolean) => void;
}): React.ReactElement {
  if (line.addedToStorage) {
    return (
      <span
        data-shopping-added
        data-print-hide
        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"
      >
        <Check aria-hidden="true" className="size-3.5" />
        Added to storage
      </span>
    );
  }
  const Icon = line.isMarked ? Check : Plus;
  return (
    <button
      type="button"
      data-shopping-mark
      data-print-hide
      aria-pressed={line.isMarked}
      aria-label={`Add to storage: ${line.ingredient.name}`}
      onClick={() => {
        onToggleMark(line, !line.isMarked);
      }}
      className={cn(
        'inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        line.isMarked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-foreground hover:bg-accent hover:text-accent-foreground',
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      Add to storage
    </button>
  );
}
