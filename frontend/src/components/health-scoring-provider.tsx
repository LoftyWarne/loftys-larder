import {
  HealthScoreBackfillContext,
  HealthScoringContext,
  useHealthScoreBackfillRun,
  useHealthScoringQueue,
} from '@/hooks/use-health-scoring.ts';

export function HealthScoringProvider({
  isOnSettings,
  children,
}: {
  // Leaving Settings stops its "Score them" run.
  isOnSettings: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  const scoring = useHealthScoringQueue();
  const backfill = useHealthScoreBackfillRun({
    scoringIds: scoring.scoringIds,
    isOnSettings,
  });
  return (
    <HealthScoringContext.Provider value={scoring}>
      <HealthScoreBackfillContext.Provider value={backfill}>
        {children}
      </HealthScoreBackfillContext.Provider>
    </HealthScoringContext.Provider>
  );
}
