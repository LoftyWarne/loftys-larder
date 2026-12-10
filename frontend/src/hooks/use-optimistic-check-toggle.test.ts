import type {
  GetShoppingListForPlanResult,
  ShoppingListEntry,
  ShoppingStapleLine,
  ToggleShoppingItemCheckedInput,
  ToggleShoppingItemCheckedResult,
} from '@loftys-larder/shared';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInMemoryQueueStore } from '@/lib/offline-queue.ts';

const {
  toggleMutateMock,
  getDataMock,
  setDataMock,
  cancelMock,
  storageInvalidateMock,
} = vi.hoisted(() => ({
  toggleMutateMock: vi.fn(),
  getDataMock: vi.fn(),
  setDataMock: vi.fn(),
  cancelMock: vi.fn().mockResolvedValue(undefined),
  storageInvalidateMock: vi.fn().mockResolvedValue(undefined),
}));

let mutationOptions: Record<string, unknown> = {};

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      shopping: {
        getForPlan: {
          cancel: cancelMock,
          getData: getDataMock,
          setData: setDataMock,
        },
      },
      storage: { list: { invalidate: storageInvalidateMock } },
    }),
    shopping: {
      toggleChecked: {
        useMutation: (opts: Record<string, unknown>) => {
          mutationOptions = opts;
          return { mutate: toggleMutateMock, isPending: false };
        },
      },
    },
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

const INPUT: ToggleShoppingItemCheckedInput = {
  planId: 9,
  ingredientId: 100,
  isChecked: true,
};

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
}

beforeEach(() => {
  toggleMutateMock.mockReset();
  getDataMock.mockReset();
  setDataMock.mockReset();
  cancelMock.mockClear();
  storageInvalidateMock.mockClear();
  mutationOptions = {};
  setOnline(true);
});

afterEach(() => {
  setOnline(true);
});

describe('useOptimisticCheckToggle', () => {
  it('forwards the input to the mutation', () => {
    const { result } = renderHook(() =>
      useOptimisticCheckToggle({ planId: 9 }),
    );
    result.current.toggle(INPUT);
    expect(toggleMutateMock).toHaveBeenCalledWith(INPUT);
  });

  it('cancels in-flight queries and patches the matching line optimistically', async () => {
    getDataMock.mockReturnValue(LIST);
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<{ previous: GetShoppingListForPlanResult | undefined }>;
    await onMutate(INPUT);

    expect(cancelMock).toHaveBeenCalledWith({ planId: 9 });
    expect(setDataMock).toHaveBeenCalledTimes(1);
    const call = setDataMock.mock.calls[0];
    if (!call) throw new Error('expected setData call');
    expect(call[0]).toEqual({ planId: 9 });
    const patched = call[1] as GetShoppingListForPlanResult;
    const lines = patched.categories[0]?.lines ?? [];
    expect(lines[0]?.isChecked).toBe(true);
    expect(lines[1]?.isChecked).toBe(false);
  });

  it('rolls back the cache on error', async () => {
    getDataMock.mockReturnValue(LIST);
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<{ previous: GetShoppingListForPlanResult | undefined }>;
    const onError = mutationOptions.onError as (
      err: unknown,
      vars: unknown,
      ctx: { previous: GetShoppingListForPlanResult | undefined } | undefined,
    ) => void;

    const ctx = await onMutate(INPUT);
    setDataMock.mockClear();
    onError(new Error('boom'), INPUT, ctx);
    expect(setDataMock).toHaveBeenCalledWith({ planId: 9 }, LIST);
  });

  it('invokes the caller onError when the mutation fails', () => {
    const onErrorSpy = vi.fn();
    renderHook(() =>
      useOptimisticCheckToggle({ planId: 9, onError: onErrorSpy }),
    );

    const onError = mutationOptions.onError as (
      err: unknown,
      vars: unknown,
      ctx: { previous: GetShoppingListForPlanResult | undefined } | undefined,
    ) => void;
    const err = new Error('boom');
    onError(err, INPUT, { previous: undefined });
    expect(onErrorSpy).toHaveBeenCalledWith(err);
  });

  it('when offline, keeps the optimistic patch, enqueues, and suppresses onError', async () => {
    setOnline(false);
    getDataMock.mockReturnValue(LIST);
    const store = createInMemoryQueueStore();
    const onErrorSpy = vi.fn();
    renderHook(() =>
      useOptimisticCheckToggle({
        planId: 9,
        onError: onErrorSpy,
        offlineQueueStore: store,
      }),
    );

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<{ previous: GetShoppingListForPlanResult | undefined }>;
    const onError = mutationOptions.onError as (
      err: unknown,
      vars: ToggleShoppingItemCheckedInput,
      ctx: { previous: GetShoppingListForPlanResult | undefined } | undefined,
    ) => void;

    const ctx = await onMutate(INPUT);
    setDataMock.mockClear();
    onError(new TypeError('Failed to fetch'), INPUT, ctx);

    expect(setDataMock).not.toHaveBeenCalled();
    expect(onErrorSpy).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      const entries = await store.list();
      expect(entries).toEqual([
        expect.objectContaining({
          planId: 9,
          ingredientId: 100,
          isChecked: true,
          isMarked: false,
        }),
      ]);
    });
  });

  it('successful mutation removes a matching queued entry', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({
      planId: 9,
      ingredientId: 100,
      isChecked: false,
    });
    renderHook(() =>
      useOptimisticCheckToggle({ planId: 9, offlineQueueStore: store }),
    );

    const onSuccess = mutationOptions.onSuccess as (
      data: unknown,
      vars: ToggleShoppingItemCheckedInput,
    ) => void;
    onSuccess(
      { planId: 9, ingredientId: 100, isChecked: true, isMarked: false },
      { planId: 9, ingredientId: 100, isChecked: true },
    );

    await vi.waitFor(async () => {
      expect(await store.list()).toEqual([]);
    });
  });

  it('reconciles the cache with the server-returned isChecked on settle', () => {
    getDataMock.mockReturnValue(LIST);
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));

    const onSettled = mutationOptions.onSettled as (
      data: ToggleShoppingItemCheckedResult | undefined,
      error: unknown,
      input: ToggleShoppingItemCheckedInput,
    ) => void;

    onSettled({ ...INPUT, isMarked: false }, null, INPUT);

    expect(setDataMock).toHaveBeenCalledTimes(1);
    const call = setDataMock.mock.calls[0];
    if (!call) throw new Error('expected setData call');
    const reconciled = call[1] as GetShoppingListForPlanResult;
    expect(reconciled.categories[0]?.lines[0]?.isChecked).toBe(true);
  });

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

  it('restocks a running-low Staple at once, and refreshes storage once its tick lands', async () => {
    getDataMock.mockReturnValue(withStaple('running_low'));
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));
    const input = { planId: 9, ingredientId: 400, isChecked: true };

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<unknown>;
    await onMutate(input);
    const patched = setDataMock.mock.calls[0]?.[1] as
      | GetShoppingListForPlanResult
      | undefined;
    expect(stapleIn(patched)).toMatchObject({
      isChecked: true,
      state: 'in_stock',
      replacedState: 'running_low',
    });

    // Reapplying on settle leaves the replaced state alone.
    getDataMock.mockReturnValue(patched);
    const onSettled = mutationOptions.onSettled as (
      data: ToggleShoppingItemCheckedResult | undefined,
      error: unknown,
      input: ToggleShoppingItemCheckedInput,
    ) => void;
    onSettled({ ...input, isMarked: false }, null, input);
    const settled = setDataMock.mock.calls[1]?.[1] as
      | GetShoppingListForPlanResult
      | undefined;
    expect(stapleIn(settled)).toMatchObject({
      state: 'in_stock',
      replacedState: 'running_low',
    });

    const onSuccess = mutationOptions.onSuccess as (
      data: ToggleShoppingItemCheckedResult,
      input: ToggleShoppingItemCheckedInput,
    ) => void;
    onSuccess({ ...input, isMarked: false }, input);
    expect(storageInvalidateMock).toHaveBeenCalled();
  });

  it('puts the replaced state back on an untick', async () => {
    const ticked = withStaple('in_stock');
    const line = stapleIn(ticked);
    if (line?.kind !== 'staple') throw new Error('expected a Staple line');
    const category = ticked.categories[1];
    if (!category) throw new Error('expected the Oils category');
    category.lines = [{ ...line, isChecked: true, replacedState: 'out' }];
    getDataMock.mockReturnValue(ticked);
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<unknown>;
    await onMutate({ planId: 9, ingredientId: 400, isChecked: false });
    const patched = setDataMock.mock.calls[0]?.[1] as
      | GetShoppingListForPlanResult
      | undefined;
    expect(stapleIn(patched)).toMatchObject({
      isChecked: false,
      state: 'out',
      replacedState: null,
    });
  });

  it('leaves an in-stock Staple’s state alone on a tick', async () => {
    getDataMock.mockReturnValue(withStaple('in_stock'));
    renderHook(() => useOptimisticCheckToggle({ planId: 9 }));

    const onMutate = mutationOptions.onMutate as (
      input: ToggleShoppingItemCheckedInput,
    ) => Promise<unknown>;
    await onMutate({ planId: 9, ingredientId: 400, isChecked: true });
    const patched = setDataMock.mock.calls[0]?.[1] as
      | GetShoppingListForPlanResult
      | undefined;
    expect(stapleIn(patched)).toMatchObject({
      isChecked: true,
      state: 'in_stock',
      replacedState: null,
    });
  });

  describe('marks', () => {
    const MARK: ToggleShoppingItemCheckedInput = { ...INPUT, isMarked: true };

    function patchedTomato() {
      const calls = setDataMock.mock.calls;
      const list = calls[calls.length - 1]?.[1] as
        | GetShoppingListForPlanResult
        | undefined;
      return list?.categories[0]?.lines[0];
    }

    function listWithMark(): GetShoppingListForPlanResult {
      const list = structuredClone(LIST);
      const line = list.categories[0]?.lines[0];
      if (line?.kind !== 'ingredient') throw new Error('expected a line');
      line.isChecked = true;
      line.isMarked = true;
      return list;
    }

    async function mutate(input: ToggleShoppingItemCheckedInput) {
      const onMutate = mutationOptions.onMutate as (
        input: ToggleShoppingItemCheckedInput,
      ) => Promise<unknown>;
      await onMutate(input);
    }

    it('shows a mark at once, and drops it on an untick', async () => {
      getDataMock.mockReturnValue(LIST);
      renderHook(() => useOptimisticCheckToggle({ planId: 9 }));
      await mutate(MARK);
      expect(patchedTomato()).toMatchObject({
        isChecked: true,
        isMarked: true,
      });

      getDataMock.mockReturnValue(listWithMark());
      await mutate({ ...INPUT, isChecked: false });
      expect(patchedTomato()).toMatchObject({
        isChecked: false,
        isMarked: false,
      });
    });

    it('keeps a mark made before its tick’s answer arrived', () => {
      getDataMock.mockReturnValue(listWithMark());
      renderHook(() => useOptimisticCheckToggle({ planId: 9 }));
      const onSettled = mutationOptions.onSettled as (
        data: ToggleShoppingItemCheckedResult | undefined,
        error: unknown,
        input: ToggleShoppingItemCheckedInput,
      ) => void;
      onSettled({ ...INPUT, isMarked: false }, null, INPUT);
      expect(patchedTomato()).toMatchObject({ isMarked: true });

      // The answer to the mark itself counts, as when another person has
      // already added the line.
      onSettled({ ...INPUT, isMarked: false }, null, MARK);
      expect(patchedTomato()).toMatchObject({ isMarked: false });
    });

    it('queues a mark made offline with its tick', async () => {
      setOnline(false);
      const store = createInMemoryQueueStore();
      renderHook(() =>
        useOptimisticCheckToggle({ planId: 9, offlineQueueStore: store }),
      );
      const onError = mutationOptions.onError as (
        err: unknown,
        vars: ToggleShoppingItemCheckedInput,
        ctx: undefined,
      ) => void;
      onError(new TypeError('Failed to fetch'), MARK, undefined);
      await vi.waitFor(async () => {
        expect(await store.list()).toMatchObject([
          { isChecked: true, isMarked: true },
        ]);
      });
    });
  });
});
