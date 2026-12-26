import { MIN_HEALTH_SCORES } from '@loftys-larder/shared';
import { useId } from 'react';

import type { RecipeFilters } from '@/lib/recipe-filters.ts';

import { FilterPopover } from './filter-popover.tsx';

export interface HealthScoreFilterProps {
  value: RecipeFilters['minHealthScore'];
  // False when no listed recipe has a score, so there's nothing to pick.
  hasScores: boolean;
  onChange: (next: RecipeFilters['minHealthScore']) => void;
}

export function HealthScoreFilter({
  value,
  hasScores,
  onChange,
}: HealthScoreFilterProps): React.ReactElement | null {
  const name = useId();
  if (!hasScores && value === undefined) return null;

  return (
    <FilterPopover
      label="Health score"
      summary={value === undefined ? null : `${String(value)}+`}
      onClear={() => {
        onChange(undefined);
      }}
    >
      <fieldset className="flex flex-col gap-0.5">
        <legend className="sr-only">Health score</legend>
        {[undefined, ...MIN_HEALTH_SCORES].map((minimum) => (
          <label
            key={minimum ?? 'any'}
            className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-sm hover:bg-accent"
          >
            <input
              type="radio"
              name={name}
              checked={value === minimum}
              onChange={() => {
                onChange(minimum);
              }}
              className="h-4 w-4 accent-primary"
            />
            {minimum === undefined ? 'Any' : `${String(minimum)}+`}
          </label>
        ))}
      </fieldset>
    </FilterPopover>
  );
}
