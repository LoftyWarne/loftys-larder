import type {
  GetShoppingListForPlanResult,
  ShoppingListEntry,
  ShoppingStapleLine,
  ToggleShoppingItemCheckedInput,
} from '@loftys-larder/shared';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createInMemoryQueueStore,
  type OfflineQueueStore,
} from '@/lib/offline-queue.ts';

type List = GetShoppingListForPlanResult | undefined;

const { cache, cancelMock } = vi.hoisted(() => {
  const cache: { list?: GetShoppingListForPlanResult | undefined } = {};
  return { cache, cancelMock: vi.fn() };
});

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      shopping: {
        getForPlan: {
          cancel: cancelMock,
          setData: (_input: unknown, update: (list: List) => List) => {
            cache.list = update(cache.list);
          },
        },
      },
    }),
  },
}));

import { useOptimisticCheckToggle } from './use-optimistic-check-toggle.ts';

const LIST: GetShoppingListForPlanResult = {
  planId: 9,
  showStorageGlance: false,
  categories: [
    {
      category: { id: 1, name: 'Produce' },
      lines: [
        {
          kind: 'ingredient',
          ingredient: { id: 100, name: 'Tomato' },
          unit: { id: 1, name: 'g' },
          totalQuantity: '500.000',
          reserved: '0.000',
          usedFromStorage: '0.000',
          isMarked: false,
          addedToStorage: false,
          leftToBuy: '500.000',
          fromStorage: false,
          stockItems: [],
          contributingSlots: [],
          isChecked: false,
          isOptional: false,
        },
        {
          kind: 'ingredient',
          ingredient: { id: 101, name: 'Onion' },
          unit: { id: 1, name: 'g' },
          totalQuantity: '300.000',
          reserved: '0.000',
          usedFromStorage: '0.000',
          isMarked: false,
          addedToStorage: false,
          leftToBuy: '300.000',
          fromStorage: false,
          stockItems: [],
          contributingSlots: [],
          isChecked: false,
          isOptional: false,
        },
      ],
    },
  ],
};

function withStaple(
  state: ShoppingStapleLine['state'],
): GetShoppingListForPlanResult {
  return {
    ...LIST,
    categories: [
      ...LIST.categories,
      {
        category: { id: 2, name: 'Oils' },
        lines: [
          {
            kind: 'staple',
            ingredient: { id: 400, name: 'Olive Oil' },
            unit: { id: 2, name: 'ml' },
            location: 'pantry',
            state,
            neededQuantity: null,
            contributingSlots: [],
            isOptional: false,
            isChecked: false,
            replacedState: null,
          },
        ],
      },
    ],
  };
}

function stapleIn(
  list: GetShoppingListForPlanResult | undefined,
): ShoppingListEntry | undefined {
  return list?.categories[1]?.lines[0];
}

function shown(): GetShoppingListForPlanResult {
  if (!cache.list) throw new Error('expected a list');
  return cache.list;
}

let store: OfflineQueueStore;

function setup(list: List) {
  cache.list = list;
  const { result } = renderHook(() =>
    useOptimisticCheckToggle({ planId: 9, offlineQueueStore: store }),
  );
  return async (input: Omit<ToggleShoppingItemCheckedInput, 'planId'>) => {
    await act(async () => {
      result.current.toggle({ planId: 9, ...input });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  cancelMock.mockResolvedValue(undefined);
  store = createInMemoryQueueStore();
});

describe('useOptimisticCheckToggle', () => {
  it('shows a tick at once and saves it on the device', async () => {
    const toggle = setup(LIST);
    await toggle({ ingredientId: 100, isChecked: true });

    expect(cancelMock).toHaveBeenCalledWith({ planId: 9 });
    const lines = shown().categories[0]?.lines ?? [];
    expect(lines[0]?.isChecked).toBe(true);
    expect(lines[1]?.isChecked).toBe(false);
    expect(await store.list()).toMatchObject([
      { planId: 9, ingredientId: 100, isChecked: true },
    ]);
  });

  it('saves the last of two quick taps, even while a list read is being cancelled', async () => {
    let cancelled: () => void = () => undefined;
    cancelMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        cancelled = resolve;
      }),
    );
    const toggle = setup(LIST);
    await toggle({ ingredientId: 100, isChecked: true });
    await toggle({ ingredientId: 100, isChecked: false });
    cancelled();
    expect(await store.list()).toMatchObject([{ isChecked: false }]);
  });

  it('restocks a running-low Staple at once', async () => {
    const toggle = setup(withStaple('running_low'));
    await toggle({ ingredientId: 400, isChecked: true });
    expect(stapleIn(shown())).toMatchObject({
      isChecked: true,
      state: 'in_stock',
      replacedState: 'running_low',
    });
  });

  it('puts the replaced state back on an untick', async () => {
    const ticked = withStaple('out');
    const toggle = setup(ticked);
    await toggle({ ingredientId: 400, isChecked: true });
    await toggle({ ingredientId: 400, isChecked: false });
    expect(stapleIn(shown())).toMatchObject({
      isChecked: false,
      state: 'out',
      replacedState: null,
    });
  });

  it('leaves an in-stock Staple’s state alone on a tick', async () => {
    const toggle = setup(withStaple('in_stock'));
    await toggle({ ingredientId: 400, isChecked: true });
    expect(stapleIn(shown())).toMatchObject({
      isChecked: true,
      state: 'in_stock',
      replacedState: null,
    });
  });

  it('shows and saves a mark with its tick, and drops it on an untick', async () => {
    const toggle = setup(LIST);
    await toggle({ ingredientId: 100, isChecked: true, isMarked: true });
    expect(shown().categories[0]?.lines[0]).toMatchObject({
      isChecked: true,
      isMarked: true,
    });
    expect(await store.list()).toMatchObject([
      { isChecked: true, isMarked: true },
    ]);

    await toggle({ ingredientId: 100, isChecked: false });
    expect(shown().categories[0]?.lines[0]).toMatchObject({
      isChecked: false,
      isMarked: false,
    });
  });
});
