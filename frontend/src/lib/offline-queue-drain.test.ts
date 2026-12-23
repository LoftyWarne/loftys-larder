import type {
  ToggleShoppingItemCheckedInput,
  ToggleShoppingItemCheckedResult,
} from '@loftys-larder/shared';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueueDrain, type QueueDrain } from './offline-queue-drain.ts';
import {
  createInMemoryQueueStore,
  type OfflineQueueStore,
} from './offline-queue.ts';

function answered(httpStatus: number): Error {
  const error = new TRPCClientError('refused');
  Object.assign(error, { data: { httpStatus } });
  return error;
}

function resultOf(
  input: ToggleShoppingItemCheckedInput,
): ToggleShoppingItemCheckedResult {
  return { ...input, isMarked: false, staple: null };
}

const send =
  vi.fn<
    (
      input: ToggleShoppingItemCheckedInput,
      signal: AbortSignal,
    ) => Promise<ToggleShoppingItemCheckedResult>
  >();
const onSent = vi.fn();
const onRefused = vi.fn();
const onCaughtUp = vi.fn();
let store: OfflineQueueStore;
let queue: QueueDrain;

async function tap(ingredientId: number, isChecked = true): Promise<void> {
  await store.enqueue({ planId: 1, ingredientId, isChecked });
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function sentTicks(): [number, boolean][] {
  return send.mock.calls.map(([input]) => [
    input.ingredientId,
    input.isChecked,
  ]);
}

// A request the test answers itself.
function holdNextSend(): (settleWith?: Error) => void {
  let finish: (error?: Error) => void = () => undefined;
  send.mockImplementationOnce(
    (input) =>
      new Promise((resolve, reject) => {
        finish = (error) => {
          if (error) reject(error);
          else resolve(resultOf(input));
        };
      }),
  );
  return (error) => {
    finish(error);
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  send.mockImplementation((input) => Promise.resolve(resultOf(input)));
  store = createInMemoryQueueStore();
  queue = createQueueDrain({ store, send, onSent, onRefused, onCaughtUp });
});

afterEach(() => {
  queue.stop();
  vi.useRealTimers();
});

describe('createQueueDrain', () => {
  it('sends the oldest first and removes each once it’s answered', async () => {
    await store.enqueue({
      planId: 1,
      ingredientId: 10,
      isChecked: true,
      queuedAt: 200,
    });
    await store.enqueue({
      planId: 1,
      ingredientId: 11,
      isChecked: false,
      queuedAt: 100,
    });
    queue.drain();
    await settle();
    expect(sentTicks()).toEqual([
      [11, false],
      [10, true],
    ]);
    expect(await store.list()).toEqual([]);
    expect(onSent).toHaveBeenCalledTimes(2);
  });

  it('drops a tick the server refuses, and sends the ones behind it', async () => {
    await tap(10);
    await tap(11);
    send.mockRejectedValueOnce(answered(404));
    queue.drain();
    await settle();
    expect(sentTicks()).toEqual([
      [10, true],
      [11, true],
    ]);
    expect(await store.list()).toEqual([]);
    expect(onRefused).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ingredientId: 10 }),
      expect.any(TRPCClientError),
    );
  });

  it('keeps a tick the server failed on, and still sends the ones behind it', async () => {
    await tap(10);
    await tap(11);
    send.mockRejectedValueOnce(answered(500));
    queue.drain();
    await settle();
    expect(await store.list()).toMatchObject([{ ingredientId: 10 }]);
    expect(onRefused).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await store.list()).toEqual([]);
  });

  it.each([
    ['there’s no answer', new TypeError('Failed to fetch')],
    ['the cook is signed out', answered(401)],
    ['the server says to slow down', answered(429)],
  ])('stops and keeps everything when %s', async (_name, error) => {
    await tap(10);
    await tap(11);
    send.mockRejectedValueOnce(error);
    queue.drain();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await store.list()).toHaveLength(2);
  });

  it('tries again by itself, less often each time', async () => {
    await tap(10);
    send.mockRejectedValue(new TypeError('Failed to fetch'));
    queue.drain();
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('sends the newest tap when a line changes while others are sending', async () => {
    await tap(10);
    await tap(11, true);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    await tap(11, false);
    finish();
    await settle();
    expect(sentTicks()).toEqual([
      [10, true],
      [11, false],
    ]);
  });

  it('sends a tap made while an older one on its line is in flight, after it', async () => {
    await tap(10, true);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    await tap(10, false);
    queue.drain();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);

    finish();
    await settle();
    expect(sentTicks()).toEqual([
      [10, true],
      [10, false],
    ]);
    // The older answer would have flicked the line back to ticked.
    expect(onSent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ isChecked: false }),
    );
    expect(await store.list()).toEqual([]);
  });

  it('keeps a newer tap when the older one in flight fails', async () => {
    await tap(10, true);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    await tap(10, false);
    finish(new TypeError('Failed to fetch'));
    await settle();
    expect(await store.list()).toMatchObject([{ isChecked: false }]);
  });

  it('says it has caught up after ticks that waited, not after live ones', async () => {
    await tap(10);
    queue.drain();
    await settle();
    expect(onCaughtUp).toHaveBeenCalledTimes(1);

    await tap(11);
    queue.drain();
    await settle();
    expect(onCaughtUp).toHaveBeenCalledTimes(1);

    await tap(12);
    send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    queue.drain();
    await settle();
    queue.drain();
    await settle();
    expect(onCaughtUp).toHaveBeenCalledTimes(2);
  });

  it('moves on from a request that never answers, even when aborting it does nothing', async () => {
    await tap(10);
    holdNextSend();
    queue.drain();
    await settle();
    const signal = send.mock.calls[0]?.[1];
    await vi.advanceTimersByTimeAsync(29_000);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await store.list()).toEqual([]);
  });

  it('says when a tick on its way has landed', async () => {
    await tap(10);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    const landed = vi.fn();
    void queue.settled(10).then(landed);
    const other = vi.fn();
    void queue.settled(11).then(other);
    await settle();
    expect(other).toHaveBeenCalled();
    expect(landed).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(landed).toHaveBeenCalled();
  });

  it('says nothing of a refused tick that a newer tap has replaced', async () => {
    await tap(10, true);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    await tap(10, false);
    finish(answered(404));
    await settle();
    expect(onRefused).not.toHaveBeenCalled();
    expect(sentTicks()).toEqual([
      [10, true],
      [10, false],
    ]);
  });

  it('sends both of two ticks made at the same moment when one keeps failing', async () => {
    for (const ingredientId of [10, 11]) {
      await store.enqueue({
        planId: 1,
        ingredientId,
        isChecked: true,
        queuedAt: 100,
      });
    }
    send.mockRejectedValueOnce(answered(500));
    queue.drain();
    await settle();
    expect(await store.list()).toMatchObject([{ ingredientId: 10 }]);
  });

  it('takes turns with another tab', async () => {
    let last: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, work: () => Promise<unknown>) => {
          const turn = last.then(work);
          last = turn;
          return turn;
        },
      },
    });
    const other = createQueueDrain({
      store,
      send,
      onSent,
      onRefused,
      onCaughtUp,
    });
    try {
      await tap(10);
      const finish = holdNextSend();
      queue.drain();
      other.drain();
      await settle();
      expect(send).toHaveBeenCalledTimes(1);
      finish();
      await settle();
      // The other tab finds it already sent.
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      other.stop();
      vi.unstubAllGlobals();
    }
  });

  it('sends nothing more once stopped', async () => {
    await tap(10);
    await tap(11);
    const finish = holdNextSend();
    queue.drain();
    await settle();
    queue.stop();
    finish();
    await vi.advanceTimersByTimeAsync(60_000);
    queue.drain();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await store.list()).toMatchObject([{ ingredientId: 11 }]);
  });
});
