import type { HealthScoreDueReason } from '@loftys-larder/shared';

import { Button } from '@/components/ui/button.tsx';
import {
  useHealthScoreBackfill,
  type BackfillState,
} from '@/hooks/use-health-scoring.ts';
import { useOnlineStatus } from '@/hooks/use-online-status.ts';
import { trpc } from '@/lib/trpc.ts';

const REASON_LABELS: Record<HealthScoreDueReason, string> = {
  not_scored: 'not scored',
  out_of_date: 'out of date',
  older_scorer: 'scored by an older scorer',
};

type Done = Extract<BackfillState, { phase: 'done' }>;

// Settings' Health scores section (DEC-112): how many recipes need a score,
// and "Score them".
export function HealthScoreBackfill(): React.ReactElement {
  const due = trpc.healthScores.due.useQuery({});
  const { state, start, stop } = useHealthScoreBackfill();
  const isOnline = useOnlineStatus();
  const isRunning = state.phase === 'running';
  const recipes = due.data?.recipes;

  return (
    <section
      aria-labelledby="health-scores-heading"
      className="space-y-3 rounded-md border p-4"
    >
      <h2 id="health-scores-heading" className="text-base font-semibold">
        Health scores
      </h2>

      {isRunning ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm">
            {progressText(state)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.stopping !== null}
            onClick={stop}
          >
            Stop
          </Button>
        </div>
      ) : (
        <>
          {state.phase === 'done' && (
            <p role="status" className="text-sm font-medium">
              {resultText(state)}
            </p>
          )}
          {!recipes ? (
            <p className="text-sm text-muted-foreground">
              {!isOnline
                ? 'Scoring needs a connection'
                : due.isError
                  ? 'Couldn’t check which recipes need a score.'
                  : 'Checking which recipes need a score…'}
            </p>
          ) : recipes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Every recipe has a current score.
            </p>
          ) : (
            <>
              <div className="text-sm">
                <p>
                  {count(recipes.length, 'recipe')}{' '}
                  {recipes.length === 1 ? 'needs' : 'need'} a health score
                </p>
                <ul className="text-muted-foreground">
                  {reasonCounts(recipes).map(([reason, total]) => (
                    <li key={reason}>
                      {total} {REASON_LABELS[reason]}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!isOnline}
                  onClick={start}
                >
                  Score them
                </Button>
                {!isOnline && (
                  <span className="text-xs text-muted-foreground">
                    Scoring needs a connection
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Stay on this page while it runs. One run can use up the hourly
                limit, which is shared with automatic scoring and Rescore.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function reasonCounts(
  recipes: readonly { reason: HealthScoreDueReason }[],
): [HealthScoreDueReason, number][] {
  return (Object.keys(REASON_LABELS) as HealthScoreDueReason[])
    .map((reason): [HealthScoreDueReason, number] => [
      reason,
      recipes.filter((recipe) => recipe.reason === reason).length,
    ])
    .filter(([, total]) => total > 0);
}

function count(total: number, noun: string): string {
  return `${String(total)} ${noun}${total === 1 ? '' : 's'}`;
}

function progressText({
  tally,
  stopping,
}: Extract<BackfillState, { phase: 'running' }>): string {
  if (stopping?.kind === 'offline') return 'Offline. Stopping…';
  if (stopping) return 'Stopping…';
  if (!tally) return 'Scoring…';
  const finished = tally.scored + tally.failed + tally.skipped;
  return `Scoring… ${String(finished)} of ${String(tally.total)}`;
}

function resultText({ tally, end }: Done): string {
  if (!tally) {
    return end.kind === 'offline'
      ? 'Stopped because you’re offline.'
      : 'The run didn’t start. Try again.';
  }
  const parts: string[] = [];
  if (end.kind === 'rate_limited') parts.push('Reached the hourly limit.');
  if (end.kind === 'offline') parts.push('Stopped because you’re offline.');
  if (end.kind === 'stopped') parts.push('Stopped.');
  parts.push(`Scored ${count(tally.scored, 'recipe')}.`);
  if (tally.failed > 0) parts.push(`${String(tally.failed)} failed.`);
  if (tally.skipped > 0) {
    parts.push(
      `${String(tally.skipped)} skipped, as edited, deleted or already being scored.`,
    );
  }
  const left = tally.total - tally.scored - tally.failed - tally.skipped;
  if (left > 0) parts.push(`${String(left)} left.`);
  if (end.kind === 'rate_limited') {
    parts.push(`You can carry on after ${end.resumeAt}.`);
  }
  return parts.join(' ');
}
