import type { RecipeHealthScore } from '@loftys-larder/shared';

import { cn } from '@/lib/utils.ts';

// A recipe's AI health score as a "7/10" chip (DEC-112). One neutral colour
// for every score: traffic-light colours would read as the FSA scheme. It's
// never called an estimate, because a Health Score isn't one. Nothing shows
// for an unscored recipe. The compact one, for the planner, shows the number
// only: its muted, dashed look is what says out of date on screen.
export function HealthScoreChip({
  healthScore,
  isScoring = false,
  compact = false,
  className,
}: {
  healthScore: RecipeHealthScore | null;
  isScoring?: boolean;
  compact?: boolean;
  className?: string;
}): React.ReactElement | null {
  const chip = cn(
    'inline-flex items-center gap-1 rounded-full border font-medium',
    compact ? 'px-1.5 text-[10px]' : 'px-2 py-0.5 text-xs',
  );
  if (isScoring) {
    return (
      <span className={cn(chip, 'text-muted-foreground', className)}>
        Scoring…
      </span>
    );
  }
  if (!healthScore) return null;
  const { score, isStale } = healthScore;
  return (
    <span
      title="AI health score"
      className={cn(
        chip,
        isStale ? 'border-dashed text-muted-foreground' : 'text-foreground',
        className,
      )}
    >
      <span aria-hidden="true">{String(score)}/10</span>
      <span className="sr-only">
        AI health score {String(score)} out of 10
        {compact && isStale && ', out of date'}
      </span>
      {!compact && isStale && <span>· out of date</span>}
    </span>
  );
}
