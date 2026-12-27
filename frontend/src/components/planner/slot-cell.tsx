import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { PlanSlot, PlanSlotItem } from '@loftys-larder/shared';
import { PackagePlus, Plus, Refrigerator, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { CookLink } from '@/components/cook-link.tsx';
import { HealthScoreChip } from '@/components/health-score-chip.tsx';
import { RecipeNameLink } from '@/components/recipe-name-link.tsx';
import { RecipeTypeBadge } from '@/components/planner/recipe-type-badge.tsx';
import { SlotCommentLine } from '@/components/planner/slot-comment-line.tsx';
import {
  bareLeftoversSource,
  dishQtyLabel,
  LEFTOVERS_SOURCE_LABEL,
  showsStorageMark,
  takesFromStorage,
} from '@/lib/slot-display.ts';
import { cn } from '@/lib/utils.ts';

// Reusable slot card (DEC-89). A slot's dishes — the eaten meal and any base
// cooked ahead — are one list now: tapping the card opens the slot editor where
// both are managed. FEAT-40 adds optional DnD on the card (the drag handle);
// click semantics are untouched. Live dish names link to their recipe, and a
// dish being cooked links to cook mode (DEC-116).
export interface SlotCellProps {
  slot: PlanSlot;
  onClick: () => void;
  onClear?: () => void;
  // How many base servings this slot's meals run short by, if any (slot total,
  // used for the a11y description).
  shortBy?: number;
  // Per-dish shortfall (slot-item id → servings short), so the nudge renders
  // under the dish in question.
  shortfallByItem?: ReadonlyMap<number, number>;
  isSelected?: boolean;
  dndEnabled?: boolean;
  // "Store…" on a dish (FEAT-79): send portions to the Freezer or the Fridge.
  // Offered on a dish with portions spare or already stored.
  onStoreItem?: (item: PlanSlotItem) => void;
  // Future content regions — leave open for downstream FEATs.
  chefChip?: ReactNode;
  commentLine?: ReactNode;
}

const STATE_LABEL: Record<Exclude<PlanSlot['slotType'], 'recipe'>, string> = {
  empty: 'Empty',
  eat_out: 'Eat out',
  takeaway: 'Takeaway',
  leftovers: 'Leftovers',
};

export function SlotCell({
  slot,
  onClick,
  onClear,
  shortBy,
  shortfallByItem,
  isSelected = false,
  dndEnabled = false,
  onStoreItem,
  chefChip,
  commentLine,
}: SlotCellProps): React.ReactElement {
  const showClear = onClear !== undefined && slot.slotType !== 'empty';
  // Hooks are unconditional so a tier flip on rotation doesn't violate the
  // rules-of-hooks; `disabled` is the real gate.
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `slot-drop:${String(slot.id)}`,
    data: { kind: 'slot', slot },
    disabled: !dndEnabled,
  });
  const {
    setNodeRef: setDragRef,
    attributes,
    listeners,
    isDragging,
  } = useDraggable({
    id: `slot-drag:${String(slot.id)}`,
    data: { kind: 'slot', slot },
    disabled: !dndEnabled || slot.slotType === 'empty',
  });
  return (
    <div
      ref={setDropRef}
      data-slot-id={slot.id}
      data-slot-type={slot.slotType}
      className={cn(
        'group relative flex h-full min-h-20 w-full flex-col rounded-md border border-input bg-card text-sm transition hover:border-primary',
        slot.slotType === 'empty' && 'border-dashed',
        isSelected && 'border-primary ring-2 ring-ring',
        isOver && 'border-primary ring-2 ring-primary',
        isDragging && 'opacity-40',
      )}
    >
      {/* The editor/drag button fills the card underneath the content, so the
          dish-name links can sit above it: a link nested inside a <button> is
          invalid, and keeping links off the drag node means tapping a name
          navigates without opening the editor or lifting the card. */}
      <button
        type="button"
        ref={setDragRef}
        // Without DnD the card is a plain button, not a disabled draggable.
        {...(dndEnabled ? attributes : {})}
        {...listeners}
        onClick={onClick}
        aria-label={describeSlotForA11y(slot, shortBy)}
        className={cn(
          'absolute inset-0 rounded-md focus:outline-none focus:ring-2 focus:ring-ring',
          dndEnabled && slot.slotType !== 'empty'
            ? 'cursor-grab'
            : 'cursor-pointer',
        )}
      />
      <div
        className={cn(
          'pointer-events-none relative flex flex-1 flex-col items-stretch gap-1 p-2 text-left [&_a]:pointer-events-auto',
          showClear && 'pr-8',
          slot.slotType === 'empty' && 'text-muted-foreground italic',
        )}
      >
        <SlotBody
          slot={slot}
          shortfallByItem={shortfallByItem}
          onStoreItem={onStoreItem}
        />
        {chefChip}
        {commentLine ?? <SlotCommentLine comment={slot.comment} />}
      </div>
      {showClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label={`Clear ${describeSlotForA11y(slot, shortBy)}`}
          className="absolute top-1 right-1 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function SlotBody({
  slot,
  shortfallByItem,
  onStoreItem,
}: {
  slot: PlanSlot;
  shortfallByItem?: ReadonlyMap<number, number>;
  onStoreItem?: (item: PlanSlotItem) => void;
}): React.ReactElement {
  if (slot.slotType === 'leftovers') {
    const dish = slot.items[0];
    const short = dish ? shortfallByItem?.get(dish.id) : undefined;
    const bare = bareLeftoversSource(slot.leftoversSource);
    const fromStorage = slot.leftoversSource === 'storage';
    return (
      <div className="flex flex-col gap-0.5">
        <span
          className="flex items-center gap-1 text-xs text-muted-foreground"
          data-testid="leftovers-label"
        >
          {dish && showsStorageMark(dish) && (
            <Refrigerator aria-hidden className="size-3" />
          )}
          {fromStorage ? 'Leftovers from storage' : 'Leftovers'}
        </span>
        <span className="min-w-0 font-medium break-words">
          {dish ? (
            <>
              <RecipeNameLink item={dish} /> {dishQtyLabel(dish)}
              <DishHealthScore item={dish} />
            </>
          ) : bare ? (
            LEFTOVERS_SOURCE_LABEL[bare]
          ) : (
            '—'
          )}
        </span>
        {short !== undefined && short > 0 && dish && (
          <ShortfallNudge
            shortBy={short}
            needsBase={dishNeedsBase(dish)}
            fromStorage={takesFromStorage(dish)}
          />
        )}
      </div>
    );
  }
  if (slot.items.length > 0) {
    return (
      <div className="flex flex-col gap-0.5">
        {slot.items.map((item) => {
          const short = shortfallByItem?.get(item.id);
          return (
            <div key={item.id} className="flex flex-col gap-0.5">
              <span
                className="flex items-start gap-1 leading-tight"
                data-testid="slot-item-row"
              >
                <span className="min-w-0 self-center break-words">
                  <RecipeNameLink item={item} />
                  <span className="ml-1 text-xs text-muted-foreground">
                    {showsStorageMark(item) && (
                      <Refrigerator
                        aria-hidden
                        className="mr-0.5 inline size-3 align-[-2px]"
                        data-testid="slot-item-from-storage"
                      />
                    )}
                    {dishQtyLabel(item)}
                  </span>
                  <DishHealthScore item={item} />
                </span>
                <CookLink item={item} />
                {onStoreItem && canStore(item) && (
                  <StoreButton
                    item={item}
                    onClick={() => {
                      onStoreItem(item);
                    }}
                  />
                )}
                <RecipeTypeBadge recipe={item} className="ml-auto" />
              </span>
              {short !== undefined && short > 0 && (
                <ShortfallNudge
                  shortBy={short}
                  needsBase={dishNeedsBase(item)}
                  fromStorage={takesFromStorage(item)}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }
  if (slot.slotType === 'recipe') {
    // Defensive: a `recipe` slot with no items (concurrent edit + cache lag).
    // Render a hint so the user can still target the slot.
    return <span>Recipe</span>;
  }
  if (slot.slotType === 'empty') {
    return (
      <span className="flex flex-1 items-center justify-center gap-1 text-muted-foreground not-italic transition group-hover:text-primary">
        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="font-medium">Add meal</span>
      </span>
    );
  }
  return <span>{STATE_LABEL[slot.slotType]}</span>;
}

function DishHealthScore({ item }: { item: PlanSlotItem }): React.ReactElement {
  return (
    <HealthScoreChip
      healthScore={item.healthScore}
      compact
      className="ml-1 align-middle"
    />
  );
}

// The shortfall nudge shown on the card and read out for a11y: the slot is
// planned to eat/use more of a recipe than has been cooked up to this point in
// the plan (DEC-91). Kept short but self-explanatory. A dish drawing on a base
// pool (a serving variation, or a base eaten directly) names the base.
function shortfallText(
  shortBy: number,
  needsBase = false,
  fromStorage = false,
): string {
  const unit = shortBy === 1 ? 'serving' : 'servings';
  const cause = fromStorage
    ? 'not enough held in storage'
    : needsBase
      ? 'not enough base cooked yet'
      : 'not enough cooked yet';
  return `Short ${String(shortBy)} ${unit} — ${cause}`;
}

// A dish can be stored from while it has portions spare, and its stored ones
// taken back while it has any.
function canStore(item: PlanSlotItem): boolean {
  const stored = item.frozen + item.chilled;
  return item.prepared - item.eaten - stored > 0 || stored > 0;
}

function StoreButton({
  item,
  onClick,
}: {
  item: PlanSlotItem;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Store ${item.recipeName}…`}
      title="Store…"
      className="pointer-events-auto inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <PackagePlus aria-hidden className="size-4" />
    </button>
  );
}

// A dish is short on a base pool when it's a base or a variation of one; a plain
// standalone is short on its own supply.
function dishNeedsBase(item: PlanSlotItem): boolean {
  return item.isBase || item.baseRecipeId !== null;
}

// (dish quantity + leftovers-source labels now live in `lib/slot-display.ts`,
// shared with the home page meal list.)

// Per-dish shortfall nudge, rendered under the dish it applies to.
function ShortfallNudge({
  shortBy,
  needsBase,
  fromStorage = false,
}: {
  shortBy: number;
  needsBase: boolean;
  fromStorage?: boolean;
}): React.ReactElement {
  return (
    <span
      className="text-xs text-amber-700 dark:text-amber-400"
      data-testid="slot-item-shortfall"
    >
      ⚠ {shortfallText(shortBy, needsBase, fromStorage)}
    </span>
  );
}

function describeSlotForA11y(slot: PlanSlot, shortBy?: number): string {
  const short =
    shortBy !== undefined && shortBy > 0
      ? `, ${shortfallText(shortBy).toLowerCase()}`
      : '';
  const note =
    slot.comment !== null && slot.comment !== ''
      ? `, comment: ${slot.comment}`
      : '';
  const headcount = slot.dinerUserIds.length + slot.guestCount;
  const eating = headcount > 0 ? `, ${String(headcount)} eating` : '';
  const base = `${slot.occasionName} on ${slot.date}`;
  if (slot.slotType === 'leftovers') {
    const dish = slot.items[0];
    const bare = bareLeftoversSource(slot.leftoversSource);
    const what = dish
      ? `${dish.recipeName} ${dishQtyLabel(dish)}`
      : bare
        ? LEFTOVERS_SOURCE_LABEL[bare]
        : 'unset';
    const kind =
      slot.leftoversSource === 'storage'
        ? 'leftovers from storage'
        : 'leftovers';
    return `${base}: ${kind}, ${what}${short}${eating}${note}`;
  }
  if (slot.items.length > 0) {
    const names = slot.items
      .map((item) => describeItemForA11y(item))
      .join(', ');
    return `${base}: ${names}${short}${eating}${note}`;
  }
  if (slot.slotType === 'recipe') {
    return `${base}: recipe${short}${eating}${note}`;
  }
  if (slot.slotType === 'empty') {
    return `${base}: empty slot${eating}${note}`;
  }
  return `${base}: ${STATE_LABEL[slot.slotType]}${short}${eating}${note}`;
}

function describeItemForA11y(item: PlanSlotItem): string {
  // A prepared-only dish (nothing eaten here) is a batch cooked for later.
  return item.eaten <= 0 ? `prepped ${item.recipeName}` : item.recipeName;
}
