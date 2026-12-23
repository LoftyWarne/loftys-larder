import {
  OfflineQueueSyncContext,
  useOfflineQueueSync,
} from '@/hooks/use-offline-queue-sync.ts';

export function OfflineQueueSyncProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const sync = useOfflineQueueSync();
  return (
    <OfflineQueueSyncContext.Provider value={sync}>
      {children}
    </OfflineQueueSyncContext.Provider>
  );
}
