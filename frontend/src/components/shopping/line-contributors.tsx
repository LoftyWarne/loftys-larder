import type { ShoppingListContributingSlot } from '@loftys-larder/shared';

import { formatDayLabel } from '@/lib/date-utils.ts';
import { formatQuantity } from '@/lib/format-quantity.ts';

// The meals behind a line, behind a native `<details>` so the disclosure is
// keyboard-friendly and screen-reader-clean; print CSS hides it.
export function LineContributors({
  slots,
  unitName,
  lineIsOptional,
}: {
  slots: ShoppingListContributingSlot[];
  unitName: string;
  lineIsOptional: boolean;
}): React.ReactElement {
  return (
    <details
      data-shopping-contributors
      className="ml-8 text-sm text-muted-foreground"
    >
      <summary className="cursor-pointer select-none text-xs uppercase tracking-wide">
        From {String(slots.length)} meal
        {slots.length === 1 ? '' : 's'}
      </summary>
      <ul className="mt-1 space-y-0.5">
        {slots.map((slot) => (
          <li
            key={slot.slotId}
            className="flex flex-wrap items-baseline justify-between gap-x-3"
          >
            <span>
              {slot.recipeName}
              {/* Only worth calling out on a mixed line — a fully optional
                  line is already labelled above. */}
              {!lineIsOptional && slot.isOptional && ' (optional)'}
            </span>
            <span className="flex items-baseline gap-2 text-muted-foreground/80">
              <span>{formatDayLabel(slot.date)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {formatQuantity(slot.scaledQuantity, unitName)} {unitName}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
