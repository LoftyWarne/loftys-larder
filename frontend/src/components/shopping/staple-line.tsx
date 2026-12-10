import type { ShoppingStapleLine } from '@loftys-larder/shared';

import { Checkbox } from '@/components/ui/checkbox.tsx';
import { formatQuantity } from '@/lib/format-quantity.ts';
import { cn } from '@/lib/utils.ts';

import { LineContributors } from './line-contributors.tsx';
import { StapleChip } from './staple-chip.tsx';

// The chip stays out of the struck-through part of a ticked line, so what the
// tick did stays readable. No fading: struck muted text already falls to the
// edge of AA contrast in the dark theme.
const STRUCK = 'text-muted-foreground line-through';

// A Staple's row, in its category with the other lines (DEC-118). It's
// ticked like any line, and a tick on a running-low or out Staple restocks
// it. A Staple is never a Stock item, so it has no holdings chip and is never
// "From storage". The amount is what the plan needs, absent when the Staple is
// listed only to restock.
export function StapleLine({
  line,
  onToggle,
  isQueued = false,
}: {
  line: ShoppingStapleLine;
  onToggle: (line: ShoppingStapleLine, nextChecked: boolean) => void;
  isQueued?: boolean;
}): React.ReactElement {
  const checkboxId = `shopping-line-${String(line.ingredient.id)}`;
  const unit = line.unit.name;
  return (
    <li
      data-shopping-line
      data-shopping-staple
      data-ingredient-id={line.ingredient.id}
      className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0"
    >
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={checkboxId}
          checked={line.isChecked}
          onCheckedChange={(value) => {
            onToggle(line, value === true);
          }}
          aria-label={`Mark ${line.ingredient.name} as ${line.isChecked ? 'not bought' : 'bought'}`}
        />
        <label
          htmlFor={checkboxId}
          className={cn(
            'flex flex-1 cursor-pointer flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-base',
          )}
        >
          <span className={cn(line.isChecked && STRUCK)}>
            <span className="font-medium">{line.ingredient.name}</span>
            {line.isOptional && (
              <span
                data-shopping-optional
                className="ml-2 text-sm text-muted-foreground"
              >
                (optional)
              </span>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {line.neededQuantity !== null && (
              <span
                data-shopping-total
                className={cn('tabular-nums', line.isChecked && STRUCK)}
              >
                {formatQuantity(line.neededQuantity, unit)} {unit}
              </span>
            )}
            <StapleChip line={line} />
            {isQueued && (
              <span
                data-shopping-pending-sync
                data-print-hide
                role="status"
                aria-label="Pending sync"
                className="rounded-sm bg-muted px-1.5 py-0.5 text-xs uppercase tracking-wide text-muted-foreground"
              >
                Pending sync
              </span>
            )}
          </span>
        </label>
      </div>
      {line.contributingSlots.length > 0 && (
        <LineContributors
          slots={line.contributingSlots}
          unitName={unit}
          lineIsOptional={line.isOptional}
        />
      )}
    </li>
  );
}
