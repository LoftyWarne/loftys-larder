import type { ShoppingStapleLine, StapleState } from '@loftys-larder/shared';

import { STAPLE_STATE_LABELS } from '@/components/storage/staple-state-toggle.tsx';
import { cn } from '@/lib/utils.ts';

import { IN_LOCATION } from './holdings-chip.tsx';

const STYLES: Record<StapleState, string> = {
  in_stock: 'border border-border text-muted-foreground',
  running_low: 'bg-warning text-warning-foreground',
  out: 'bg-destructive text-destructive-foreground',
};

function stateWords(state: StapleState): string {
  return STAPLE_STATE_LABELS[state].toLowerCase();
}

// Where a Staple is kept and its state ("In pantry: running low"). While a
// tick that restocked it stands, it shows what the tick did
// ("In pantry: running low → in stock"). Once the Staple's state changes on
// the Storage screen, the tick no longer explains it, so only the current
// state shows. The words always name the state, so colour is never the only
// signal (DEC-55).
function stapleChipText(line: ShoppingStapleLine): string {
  const state =
    line.isChecked && line.replacedState !== null && line.state === 'in_stock'
      ? `${stateWords(line.replacedState)} → ${stateWords(line.state)}`
      : stateWords(line.state);
  return `${IN_LOCATION[line.location]}: ${state}`;
}

export function StapleChip({
  line,
}: {
  line: ShoppingStapleLine;
}): React.ReactElement {
  return (
    <span
      data-shopping-staple-chip
      data-staple-state={line.state}
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
        STYLES[line.state],
      )}
    >
      {stapleChipText(line)}
    </span>
  );
}
