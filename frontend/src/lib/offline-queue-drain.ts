import type {
  ToggleShoppingItemCheckedInput,
  ToggleShoppingItemCheckedResult,
} from '@loftys-larder/shared';
import { TRPCClientError } from '@trpc/client';

import {
  entryKey,
  type OfflineQueueStore,
  type QueuedToggle,
  toMutationInput,
} from './offline-queue.ts';

// Sends the queue to the server, one tick at a time and oldest first, so an
// older tap on a line can't land after a newer one. The queue is read again
// before each send, and an entry leaves it only once the server has answered.
// Tabs share the queue, so they take turns.

const FIRST_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 60_000;
// Long enough for a cold start.
const SEND_LIMIT_MS = 30_000;
const LOCK_NAME = 'loftys-larder-shopping-ticks';

export interface QueueDrainOptions {
  store: OfflineQueueStore;
  send: (
    input: ToggleShoppingItemCheckedInput,
    signal: AbortSignal,
  ) => Promise<ToggleShoppingItemCheckedResult>;
  // Neither is called for a tap that a newer one on the line has replaced.
  onSent: (result: ToggleShoppingItemCheckedResult) => void;
  onRefused: (entry: QueuedToggle, error: unknown) => void;
  // Ticks that had been waiting have now landed, so what's on screen may have
  // been read without them.
  onCaughtUp: () => void;
}

export interface QueueDrain {
  drain: () => void;
  // Resolves once no tick on the ingredient is on its way to the server.
  settled: (ingredientId: number) => Promise<void>;
  stop: () => void;
}

// The status the server answered with, or undefined if nothing came back.
export function answeredStatus(error: unknown): number | undefined {
  const data =
    error instanceof TRPCClientError
      ? (error.data as { httpStatus?: number } | null | undefined)
      : undefined;
  return data?.httpStatus;
}

// Goes by what the server said, never `navigator.onLine`, which can be wrong
// either way.
function readFailure(error: unknown): 'refused' | 'try_later' | 'unreachable' {
  const status = answeredStatus(error);
  // Signed out or rate limited, every other entry would fail the same way.
  if (status === undefined || status === 401 || status === 429) {
    return 'unreachable';
  }
  return status >= 500 || status === 408 || status === 499
    ? 'try_later'
    : 'refused';
}

function takeTurn<T>(work: () => Promise<T>): Promise<T> {
  return 'locks' in navigator
    ? navigator.locks.request(LOCK_NAME, work)
    : work();
}

export function createQueueDrain({
  store,
  send,
  onSent,
  onRefused,
  onCaughtUp,
}: QueueDrainOptions): QueueDrain {
  let running = false;
  let again = false;
  let stopped = false;
  let retryMs = FIRST_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  // Whether entries may have waited: left from an earlier visit, or by a send
  // that failed.
  let waited = true;

  let inFlight: { ingredientId: number; done: Promise<unknown> } | null = null;

  // The signal alone isn't enough: a request batched with others is aborted
  // only when all of them are, and one that hangs would hold up the queue.
  async function sendInTime(
    entry: QueuedToggle,
  ): Promise<ToggleShoppingItemCheckedResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('No answer in time'));
      }, SEND_LIMIT_MS);
    });
    const answer = Promise.race([
      send(toMutationInput(entry), controller.signal),
      limit,
    ]);
    inFlight = {
      ingredientId: entry.ingredientId,
      done: answer.catch(() => undefined),
    };
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
      inFlight = null;
    }
  }

  // Sends the oldest entry not in `failed`.
  async function sendNext(
    failed: Set<string>,
  ): Promise<'sent' | 'dropped' | 'failed' | 'unreachable' | 'none'> {
    const tapKey = ({ planId, ingredientId, queuedAt }: QueuedToggle) =>
      `${entryKey(planId, ingredientId)}@${String(queuedAt)}`;
    const entry = (await store.list()).find(
      (each) => !failed.has(tapKey(each)),
    );
    // `stop` may have been called during any of the awaits before this.
    if (!entry || isStopped()) return 'none';
    const { planId, ingredientId, queuedAt } = entry;
    try {
      const result = await sendInTime(entry);
      await store.remove(planId, ingredientId, queuedAt);
      if (store.isLatest(entry)) onSent(result);
      return 'sent';
    } catch (error) {
      const failure = readFailure(error);
      if (failure === 'refused') {
        await store.remove(planId, ingredientId, queuedAt);
        if (store.isLatest(entry)) onRefused(entry, error);
        return 'dropped';
      }
      failed.add(tapKey(entry));
      return failure === 'unreachable' ? 'unreachable' : 'failed';
    }
  }

  // Whether everything queued was answered, and whether anything landed.
  async function sendAll(): Promise<{ emptied: boolean; sent: boolean }> {
    const failed = new Set<string>();
    let sent = false;
    for (;;) {
      const outcome = await takeTurn(() => sendNext(failed));
      if (outcome === 'sent') sent = true;
      if (outcome === 'none' || outcome === 'unreachable') {
        return { emptied: failed.size === 0, sent };
      }
    }
  }

  function takeAgain(): boolean {
    const asked = again;
    again = false;
    return asked;
  }

  function isStopped(): boolean {
    return stopped;
  }

  async function run(): Promise<void> {
    running = true;
    clearTimeout(retryTimer);
    let emptied = false;
    do {
      const pass = await sendAll().catch(() => ({
        emptied: false,
        sent: false,
      }));
      emptied = pass.emptied;
      if (isStopped()) break;
      if (pass.sent && waited) onCaughtUp();
      waited = !emptied;
    } while (takeAgain());
    running = false;
    if (isStopped()) return;
    if (emptied) {
      retryMs = FIRST_RETRY_MS;
      return;
    }
    retryTimer = setTimeout(drain, retryMs);
    retryMs = Math.min(retryMs * 2, LONGEST_RETRY_MS);
  }

  function drain(): void {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    void run();
  }

  return {
    drain,
    settled: async (ingredientId) => {
      if (inFlight?.ingredientId === ingredientId) await inFlight.done;
    },
    stop: () => {
      stopped = true;
      clearTimeout(retryTimer);
    },
  };
}
