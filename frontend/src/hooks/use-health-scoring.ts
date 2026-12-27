import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { londonClockTimeAfter } from '@/lib/date-utils.ts';
import { getDomainErrorCause } from '@/lib/domain-error.ts';
import { trpc } from '@/lib/trpc.ts';

// Health scoring from the browser (DEC-112). After a save and from the recipe
// page, recipes are scored one at a time in the background, so a cook never
// waits on one; "Score them" on Settings runs two at a time. Both keep their
// state above the routes, so it outlives a page being swapped out (DEC-09).
// Nothing is scored while offline: what's left stays unscored or out of date.

export type HealthScoreFailure =
  | { kind: 'rate_limited'; retryAfterSeconds: number }
  | { kind: 'not_scored' }
  | { kind: 'nothing_to_score' }
  | { kind: 'try_again' };

export interface HealthScoring {
  // Recipes waiting to be scored or being scored.
  scoringIds: ReadonlySet<number>;
  // Why a cook's Score or Rescore didn't give a score. Automatic scoring
  // fails silently.
  failures: ReadonlyMap<number, HealthScoreFailure>;
  // After Save & Finish or "Create recipe": scores whichever of the recipe
  // and its serving variations need a score.
  scoreAfterSave: (recipeId: number) => void;
  // Score or Rescore on the recipe page.
  score: (recipeId: number, rescore: boolean) => void;
}

interface QueuedScore {
  recipeId: number;
  rescore: boolean;
  // Asked for by a cook, so a failure is shown.
  byCook: boolean;
}

const inert: HealthScoring = {
  scoringIds: new Set(),
  failures: new Map(),
  scoreAfterSave: () => undefined,
  score: () => undefined,
};

export const HealthScoringContext = createContext<HealthScoring>(inert);

export function useHealthScoring(): HealthScoring {
  return useContext(HealthScoringContext);
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine;
}

function toFailure(error: unknown): HealthScoreFailure {
  const cause = getDomainErrorCause(error);
  switch (cause?.code) {
    case 'HEALTH_SCORE_RATE_LIMITED': {
      const seconds: unknown = cause.retryAfterSeconds;
      return {
        kind: 'rate_limited',
        retryAfterSeconds: typeof seconds === 'number' ? seconds : 0,
      };
    }
    case 'HEALTH_SCORE_NOT_SCORED':
      return { kind: 'not_scored' };
    default:
      return { kind: 'try_again' };
  }
}

type Utils = ReturnType<typeof trpc.useUtils>;

// Everything that shows a recipe's score. The day and plan Health Scores of
// any plan may use this recipe.
async function invalidateScored(utils: Utils, recipeId: number): Promise<void> {
  await Promise.all([
    utils.recipes.get.invalidate({ id: recipeId }),
    utils.recipes.list.invalidate(),
    // The first score makes the recipes page's Health Score filter appear.
    utils.recipes.hasHealthScores.invalidate(),
    utils.healthScores.forDay.invalidate(),
    utils.healthScores.forPlan.invalidate(),
    // Each planner dish carries its recipe's score.
    utils.plans.get.invalidate(),
  ]);
}

// The provider's state. One instance, in `HealthScoringProvider`.
export function useHealthScoringQueue(): HealthScoring {
  const utils = trpc.useUtils();
  const { mutateAsync: scoreRecipe } = trpc.healthScores.score.useMutation();
  const [scoringIds, setScoringIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [failures, setFailures] = useState<
    ReadonlyMap<number, HealthScoreFailure>
  >(() => new Map());
  const queue = useRef<QueuedScore[]>([]);
  const running = useRef(false);

  const drain = useCallback(async (): Promise<void> => {
    if (running.current) return;
    running.current = true;
    try {
      for (
        let next = queue.current.shift();
        next !== undefined;
        next = queue.current.shift()
      ) {
        const item = next;
        if (!isOnline()) {
          queue.current = [];
          setScoringIds(new Set());
          return;
        }
        let failure: HealthScoreFailure | null = null;
        try {
          const result = await scoreRecipe({
            recipeId: item.recipeId,
            rescore: item.rescore,
          });
          if (result.outcome === 'nothing_to_score') {
            failure = { kind: 'nothing_to_score' };
          }
        } catch (error) {
          failure = toFailure(error);
        }
        if (failure && item.byCook) {
          const shown = failure;
          setFailures((previous) =>
            new Map(previous).set(item.recipeId, shown),
          );
        }
        // Saved again while it was being scored: it's queued once more.
        if (!queue.current.some((q) => q.recipeId === item.recipeId)) {
          setScoringIds((previous) => {
            const ids = new Set(previous);
            ids.delete(item.recipeId);
            return ids;
          });
        }
        await Promise.all([
          invalidateScored(utils, item.recipeId),
          // Settings counts what's due.
          utils.healthScores.due.invalidate(),
        ]);
      }
    } finally {
      running.current = false;
    }
  }, [scoreRecipe, utils]);

  const enqueue = useCallback(
    (items: readonly QueuedScore[]): void => {
      if (items.length === 0) return;
      for (const item of items) {
        const queued = queue.current.find((q) => q.recipeId === item.recipeId);
        if (queued) {
          queued.rescore ||= item.rescore;
          queued.byCook ||= item.byCook;
        } else {
          queue.current.push({ ...item });
        }
      }
      setScoringIds((previous) => {
        const ids = new Set(previous);
        for (const item of items) ids.add(item.recipeId);
        return ids;
      });
      setFailures((previous) => {
        const next = new Map(previous);
        for (const item of items) next.delete(item.recipeId);
        return next;
      });
      void drain();
    },
    [drain],
  );

  const scoreAfterSave = useCallback(
    (recipeId: number): void => {
      if (!isOnline()) return;
      void utils.healthScores.due.fetch({ recipeId }, { staleTime: 0 }).then(
        (due) => {
          enqueue(
            due.recipes.map((row) => ({
              recipeId: row.recipeId,
              rescore: false,
              byCook: false,
            })),
          );
        },
        // Left unscored or out of date, for the next save or Rescore.
        () => undefined,
      );
    },
    [enqueue, utils],
  );

  const score = useCallback(
    (recipeId: number, rescore: boolean): void => {
      if (!isOnline()) return;
      enqueue([{ recipeId, rescore, byCook: true }]);
    },
    [enqueue],
  );

  return useMemo(
    () => ({ scoringIds, failures, scoreAfterSave, score }),
    [scoringIds, failures, scoreAfterSave, score],
  );
}

// "Score them" on Settings (DEC-112): every recipe that needs a score, two at
// a time, until they're done or the hourly limit stops it. It's Settings' own
// run, apart from the queue above, so Stop and leaving Settings never drop an
// automatic score.

const BACKFILL_CONCURRENCY = 2;

// `httpBatchLink` puts calls started together into one request, and the faster
// score would then wait for the slower, so the second starts a little later.
const BACKFILL_STAGGER_MS = 50;

export type BackfillEnd =
  | { kind: 'complete' }
  | { kind: 'stopped' }
  | { kind: 'offline' }
  | { kind: 'rate_limited'; resumeAt: string }
  | { kind: 'not_started' };

interface BackfillTally {
  total: number;
  scored: number;
  failed: number;
  // Edited or deleted during the run, or already being scored.
  skipped: number;
}

export type BackfillState =
  | { phase: 'idle' }
  // `tally` is null until the list of recipes is in.
  // `stopping` is why no more calls start, while the last ones finish.
  | {
      phase: 'running';
      tally: BackfillTally | null;
      stopping: BackfillEnd | null;
    }
  | { phase: 'done'; tally: BackfillTally | null; end: BackfillEnd };

interface BackfillRun {
  // Why no more calls start, or null while they do.
  end: BackfillEnd | null;
  // The signal dropped at some point, so a failed call may never have landed.
  lostSignal: boolean;
}

export interface HealthScoreBackfill {
  state: BackfillState;
  start: () => void;
  stop: () => void;
}

const inertBackfill: HealthScoreBackfill = {
  state: { phase: 'idle' },
  start: () => undefined,
  stop: () => undefined,
};

export const HealthScoreBackfillContext =
  createContext<HealthScoreBackfill>(inertBackfill);

export function useHealthScoreBackfill(): HealthScoreBackfill {
  return useContext(HealthScoreBackfillContext);
}

// The provider's state, one instance in `HealthScoringProvider`. It sits above
// the page, which is remounted when the screen crosses `lg`, so what stops a
// run is leaving Settings and not the page unmounting.
export function useHealthScoreBackfillRun({
  scoringIds,
  isOnSettings,
}: {
  // What the queue above is scoring.
  scoringIds: ReadonlySet<number>;
  isOnSettings: boolean;
}): HealthScoreBackfill {
  const utils = trpc.useUtils();
  const { mutateAsync: scoreRecipe } = trpc.healthScores.score.useMutation();
  const scoringIdsRef = useRef(scoringIds);
  const current = useRef<BackfillRun | null>(null);
  const [state, setState] = useState<BackfillState>({ phase: 'idle' });

  useEffect(() => {
    scoringIdsRef.current = scoringIds;
  }, [scoringIds]);

  // No more calls start; the ones in flight finish.
  const endRun = useCallback((end: BackfillEnd): void => {
    if (!current.current) return;
    const stopping = (current.current.end ??= end);
    setState((previous) =>
      previous.phase === 'running' ? { ...previous, stopping } : previous,
    );
  }, []);

  const stop = useCallback((): void => {
    endRun({ kind: 'stopped' });
  }, [endRun]);

  // A result is for the visit that saw it.
  useEffect(() => {
    if (isOnSettings) return;
    stop();
    setState((previous) =>
      previous.phase === 'done' ? { phase: 'idle' } : previous,
    );
  }, [isOnSettings, stop]);

  // Signing out takes the provider with it.
  useEffect(() => stop, [stop]);

  const runBackfill = useCallback(
    async (run: BackfillRun): Promise<void> => {
      let recipeIds: number[];
      try {
        // No retry: offline, a retry waits for the signal, and the run would
        // carry on by itself when it came back.
        const due = await utils.healthScores.due.fetch(
          {},
          { staleTime: 0, retry: false },
        );
        recipeIds = due.recipes.map((row) => row.recipeId);
      } catch {
        setState({
          phase: 'done',
          tally: null,
          end: { kind: run.lostSignal ? 'offline' : 'not_started' },
        });
        return;
      }
      const tally: BackfillTally = {
        total: recipeIds.length,
        scored: 0,
        failed: 0,
        skipped: 0,
      };
      const publish = (): void => {
        setState({
          phase: 'running',
          tally: { ...tally },
          stopping: run.end,
        });
      };
      publish();

      const worker = async (): Promise<void> => {
        while (run.end === null) {
          const recipeId = recipeIds.shift();
          if (recipeId === undefined) return;
          if (scoringIdsRef.current.has(recipeId)) {
            tally.skipped += 1;
            publish();
            continue;
          }
          try {
            const { outcome } = await scoreRecipe({
              recipeId,
              rescore: false,
            });
            if (outcome === 'scored' || outcome === 'current') {
              tally.scored += 1;
            } else {
              tally.skipped += 1;
            }
            void invalidateScored(utils, recipeId);
          } catch (error) {
            // A call the signal dropped is left, not failed, even if the
            // signal is back by now.
            if (run.lostSignal) return;
            const failure = toFailure(error);
            if (failure.kind === 'rate_limited') {
              run.end ??= {
                kind: 'rate_limited',
                resumeAt: londonClockTimeAfter(failure.retryAfterSeconds),
              };
              publish();
              return;
            }
            tally.failed += 1;
          }
          publish();
        }
      };

      await Promise.all(
        Array.from({ length: BACKFILL_CONCURRENCY }, async (_, index) => {
          if (index > 0) {
            await new Promise((resolve) => {
              setTimeout(resolve, index * BACKFILL_STAGGER_MS);
            });
          }
          await worker();
        }),
      );

      const finished = tally.scored + tally.failed + tally.skipped;
      void utils.healthScores.due.invalidate();
      setState({
        phase: 'done',
        tally,
        // A Stop that came after the last recipe changed nothing.
        end:
          finished === tally.total || run.end === null
            ? { kind: 'complete' }
            : run.end,
      });
    },
    [scoreRecipe, utils],
  );

  const start = useCallback((): void => {
    if (current.current || !isOnline()) return;
    const run: BackfillRun = { end: null, lostSignal: false };
    current.current = run;
    const onOffline = (): void => {
      run.lostSignal = true;
      endRun({ kind: 'offline' });
    };
    window.addEventListener('offline', onOffline);
    setState({ phase: 'running', tally: null, stopping: null });
    void runBackfill(run).finally(() => {
      window.removeEventListener('offline', onOffline);
      current.current = null;
    });
  }, [endRun, runBackfill]);

  return useMemo(() => ({ state, start, stop }), [state, start, stop]);
}
