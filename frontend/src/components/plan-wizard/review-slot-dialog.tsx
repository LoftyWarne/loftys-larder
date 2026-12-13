import { useState } from 'react';

import { RecipePicker } from '@/components/plan-wizard/recipe-picker.tsx';
import { ReviewSlotNote } from '@/components/plan-wizard/review-slot-note.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { formatLongDayLabel } from '@/lib/date-utils.ts';
import type { RecipeChoice, ReviewPlanSlot } from '@/lib/plan-wizard.ts';
import type { RecipePreviewTarget } from '@/lib/recipe-preview.ts';
import { dishServingsSearch } from '@/lib/slot-display.ts';

// What Plan Review offers for one slot: view its recipes, swap, suggest
// again, discard or restore. Anything else is done in the planner after Apply.
export interface ReviewSlotDialogProps {
  reviewSlot: ReviewPlanSlot | null;
  onClose: () => void;
  onSwap: (recipe: RecipeChoice) => void;
  onSuggestAgain: () => void;
  onDiscard: () => void;
  onRestore: () => void;
  onViewRecipe: (target: RecipePreviewTarget) => void;
  suggestPending: boolean;
  suggestError: string | null;
  // Suggest again needs a connection (DEC-117).
  offline: boolean;
}

export function ReviewSlotDialog({
  reviewSlot,
  onClose,
  ...actions
}: ReviewSlotDialogProps): React.ReactElement {
  return (
    <Dialog
      open={reviewSlot !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        {reviewSlot && (
          <ReviewSlotActions
            key={`${reviewSlot.slot.date}|${String(reviewSlot.slot.occasionId)}`}
            reviewSlot={reviewSlot}
            {...actions}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReviewSlotActions({
  reviewSlot,
  onSwap,
  onSuggestAgain,
  onDiscard,
  onRestore,
  onViewRecipe,
  suggestPending,
  suggestError,
  offline,
}: Omit<ReviewSlotDialogProps, 'reviewSlot' | 'onClose'> & {
  reviewSlot: ReviewPlanSlot;
}): React.ReactElement {
  const [swapping, setSwapping] = useState(false);
  const { slot, kind } = reviewSlot;
  const dish = slot.items[0]?.recipeName;
  const canRestore = kind === 'swapped' || kind === 'discarded';
  const viewable = slot.items.filter((item) => !item.isDeleted);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {slot.occasionName}, {formatLongDayLabel(slot.date)}
        </DialogTitle>
        <DialogDescription>{dish ?? 'Nothing planned here.'}</DialogDescription>
      </DialogHeader>
      <ReviewSlotNote kind={kind} reason={reviewSlot.reason} />
      {viewable.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {viewable.map((item) => (
            <Button
              key={item.id}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onViewRecipe({
                  recipeId: item.recipeId,
                  recipeName: item.recipeName,
                  servings: dishServingsSearch(item).servings ?? null,
                });
              }}
            >
              {viewable.length === 1
                ? 'View recipe'
                : `View ${item.recipeName}`}
            </Button>
          ))}
        </div>
      )}
      {swapping && !suggestPending && (
        <RecipePicker ariaLabel="Swap for a recipe" onPick={onSwap} />
      )}
      {suggestError && (
        <p role="alert" className="text-sm text-destructive">
          {suggestError}
        </p>
      )}
      {offline && reviewSlot.canSuggestAgain && (
        <p className="text-sm text-muted-foreground">
          You’re offline. Suggest again needs a connection.
        </p>
      )}
      <DialogFooter className="flex-wrap gap-2">
        {canRestore && (
          <Button
            type="button"
            variant="outline"
            onClick={onRestore}
            disabled={suggestPending}
          >
            Restore suggestion
          </Button>
        )}
        {kind === 'suggested' && (
          <Button
            type="button"
            variant="outline"
            onClick={onDiscard}
            disabled={suggestPending}
          >
            Discard
          </Button>
        )}
        {reviewSlot.canSuggestAgain && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSwapping(false);
              onSuggestAgain();
            }}
            disabled={suggestPending || offline}
          >
            {suggestPending ? 'Suggesting…' : 'Suggest again'}
          </Button>
        )}
        {reviewSlot.canSwap && !swapping && (
          <Button
            type="button"
            onClick={() => {
              setSwapping(true);
            }}
            disabled={suggestPending}
          >
            Swap
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
