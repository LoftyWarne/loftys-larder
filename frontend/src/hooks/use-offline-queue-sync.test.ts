import type {
  GetShoppingListForPlanResult,
  ToggleShoppingItemCheckedInput,
} from '@loftys-larder/shared';
import { TRPCClientError } from '@trpc/client';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  __resetOfflineQueueStoreForTests,
  createInMemoryQueueStore,
  type OfflineQueueStore,
} from '@/lib/offline-queue.ts';

const {
  sendMock,
  getDataMock,
  setDataMock,
  listInvalidate,
  storageInvalidate,
} = vi.hoisted(() => ({
  sendMock: vi.fn(),
  getDataMock: vi.fn(),
  setDataMock: vi.fn(),
  listInvalidate: vi.fn(),
  storageInvalidate: vi.fn(),
}));

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      client: { shopping: { toggleChecked: { mutate: sendMock } } },
      shopping: {
        getForPlan: {
          getData: getDataMock,
          setData: setDataMock,
          invalidate: listInvalidate,
        },
      },
      storage: { list: { invalidate: storageInvalidate } },
    }),
  },
}));

import { useOfflineQueueSync } from './use-offline-queue-sync.ts';

const OIL_LIST: GetShoppingListForPlanResult = {
  planId: 9,
  showStorageGlance: false,
  categories: [
    {
      category: { id: 2, name: 'Oils' },
      lines: [
        {
          kind: 'staple',
          ingredient: { id: 400, name: 'Olive Oil' },
          unit: { id: 2, name: 'ml' },
          location: 'pantry',
          state: 'in_stock',
          neededQuantity: null,
          contributingSlots: [],
          isOptional: false,
          isChecked: true,
          replacedState: 'running_low',
        },
      ],
    },
  ],
};
const TICK: ToggleShoppingItemCheckedInput = {
  planId: 9,
  ingredientId: 400,
  isChecked: true,
};

let store: OfflineQueueStore;

beforeEach(() => {
  vi.resetAllMocks();
  store = createInMemoryQueueStore();
  __resetOfflineQueueStoreForTests(store);
  sendMock.mockImplementation((input: ToggleShoppingItemCheckedInput) =>
    Promise.resolve({
      ...input,
      isMarked: false,
      staple: { state: 'in_stock', replacedState: null },
    }),
  );
});

afterEach(() => {
  __resetOfflineQueueStoreForTests(null);
});

async function emptied(): Promise<void> {
  await waitFor(async () => {
    expect(await store.list()).toEqual([]);
  });
}

describe('useOfflineQueueSync', () => {
  it('sends what an earlier visit left, then reads the lists again', async () => {
    await store.enqueue(TICK);
    renderHook(() => useOfflineQueueSync());
    await emptied();
    expect(sendMock).toHaveBeenCalledWith(TICK, expect.anything());
    await waitFor(() => {
      expect(listInvalidate).toHaveBeenCalledWith();
    });
    expect(storageInvalidate).toHaveBeenCalled();
  });

  // Someone else restocked it after this list was read.
  it('settles a live tick on the state the server gives, with no refetch', async () => {
    getDataMock.mockReturnValue(OIL_LIST);
    renderHook(() => useOfflineQueueSync());
    await act(() => Promise.resolve());
    await store.enqueue(TICK);
    await emptied();
    await waitFor(() => {
      expect(setDataMock).toHaveBeenCalled();
    });
    const settled = setDataMock.mock.calls[0]?.[1] as
      | GetShoppingListForPlanResult
      | undefined;
    expect(settled?.categories[0]?.lines[0]).toMatchObject({
      isChecked: true,
      state: 'in_stock',
      replacedState: null,
    });
    expect(storageInvalidate).toHaveBeenCalled();
    expect(listInvalidate).not.toHaveBeenCalled();
  });

  it('reports a refused tick and reads that list again', async () => {
    const error = new TRPCClientError('No longer on this plan');
    Object.assign(error, { data: { httpStatus: 404 } });
    sendMock.mockRejectedValueOnce(error);
    const { result } = renderHook(() => useOfflineQueueSync());
    await act(async () => {
      await store.enqueue(TICK);
    });
    await waitFor(() => {
      expect(result.current.refused).toEqual({
        planId: 9,
        message: 'No longer on this plan',
      });
    });
    expect(listInvalidate).toHaveBeenCalledWith({ planId: 9 });
    act(() => {
      result.current.clearRefused();
    });
    expect(result.current.refused).toBeNull();
  });

  it('waits for a tick on its way before letting its Staple be set to out', async () => {
    let land: () => void = () => undefined;
    sendMock.mockImplementationOnce(
      (input: ToggleShoppingItemCheckedInput) =>
        new Promise((resolve) => {
          land = () => {
            resolve({ ...input, isMarked: false, staple: null });
          };
        }),
    );
    const { result } = renderHook(() => useOfflineQueueSync());
    await store.enqueue(TICK);
    await waitFor(() => {
      expect(sendMock).toHaveBeenCalledTimes(1);
    });
    const dropped = vi.fn();
    void result.current.dropTicks(400).then(dropped);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(dropped).not.toHaveBeenCalled();
    land();
    await waitFor(() => {
      expect(dropped).toHaveBeenCalledWith([expect.objectContaining(TICK)]);
    });
    expect(await store.list()).toEqual([]);
  });

  it.each([
    [409, 1],
    // The save may have gone through, and the tick would undo it.
    [undefined, 0],
  ])(
    'puts dropped ticks back only when the server answered (status %s)',
    async (httpStatus, kept) => {
      sendMock.mockRejectedValue(new TypeError('Failed to fetch'));
      const { result } = renderHook(() => useOfflineQueueSync());
      await store.enqueue(TICK);
      const dropped = await result.current.dropTicks(400);
      const error = new TRPCClientError('boom');
      if (httpStatus) Object.assign(error, { data: { httpStatus } });
      await act(() => result.current.restoreTicks(dropped, error));
      expect(await store.list()).toHaveLength(kept);
    },
  );

  it.each([
    ['reconnects', () => window.dispatchEvent(new Event('online'))],
    [
      'comes back to the front',
      () => document.dispatchEvent(new Event('visibilitychange')),
    ],
  ])('tries again when the app %s', async (_name, happen) => {
    sendMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await store.enqueue(TICK);
    renderHook(() => useOfflineQueueSync());
    await waitFor(() => {
      expect(sendMock).toHaveBeenCalledTimes(1);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(await store.list()).toHaveLength(1);
    happen();
    await emptied();
  });

  it('stops listening once signed out', async () => {
    const { unmount } = renderHook(() => useOfflineQueueSync());
    unmount();
    await store.enqueue(TICK);
    window.dispatchEvent(new Event('online'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(sendMock).not.toHaveBeenCalled();
  });
});
