import type {
  GetPlanResult,
  PlanSlot,
  PlanSlotItem,
  StoredLimit,
  UpdateSlotInput,
} from '@loftys-larder/shared';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  updateMutateMock,
  getDataMock,
  setDataMock,
  cancelMock,
  plantsForDayInvalidateMock,
  plantsForPlanInvalidateMock,
  healthForDayInvalidateMock,
  healthForPlanInvalidateMock,
  storageListInvalidateMock,
} = vi.hoisted(() => ({
  updateMutateMock: vi.fn(),
  getDataMock: vi.fn(),
  setDataMock: vi.fn(),
  cancelMock: vi.fn().mockResolvedValue(undefined),
  plantsForDayInvalidateMock: vi.fn().mockResolvedValue(undefined),
  plantsForPlanInvalidateMock: vi.fn().mockResolvedValue(undefined),
  healthForDayInvalidateMock: vi.fn().mockResolvedValue(undefined),
  healthForPlanInvalidateMock: vi.fn().mockResolvedValue(undefined),
  storageListInvalidateMock: vi.fn().mockResolvedValue(undefined),
}));

let mutationOptions: Record<string, unknown> = {};

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      plans: {
        get: {
          cancel: cancelMock,
          getData: getDataMock,
          setData: setDataMock,
        },
      },
      plants: {
        forDay: { invalidate: plantsForDayInvalidateMock },
        forPlan: { invalidate: plantsForPlanInvalidateMock },
      },
      healthScores: {
        forDay: { invalidate: healthForDayInvalidateMock },
        forPlan: { invalidate: healthForPlanInvalidateMock },
      },
      storage: { list: { invalidate: storageListInvalidateMock } },
    }),
    slots: {
      update: {
        useMutation: (opts: Record<string, unknown>) => {
          mutationOptions = opts;
          return { mutate: updateMutateMock, isPending: false };
        },
      },
    },
  },
}));

import { useOptimisticSlotUpdate } from './use-optimistic-slot-update.ts';

const SLOT_EMPTY: PlanSlot = {
  id: 5,
  planId: 9,
  date: '2026-06-15',
  occasionId: 2,
  occasionName: 'Dinner',
  slotType: 'empty',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [],
  dinerUserIds: [],
  guestCount: 0,
};

const PLAN: GetPlanResult = {
  id: 9,
  startDate: '2026-06-15',
  endDate: '2026-06-15',
  createdByUserId: 'user-1',
  slots: [SLOT_EMPTY],
};

const ITEM_PREVIEW: PlanSlotItem = {
  id: 1,
  recipeId: 10,
  recipeName: 'Tomato pasta',
  recipeImageUrl: null,
  isBase: false,
  baseRecipeId: null,
  isDeleted: false,
  prepared: 2,
  eaten: 2,
  frozen: 0,
  chilled: 0,
  fromStorage: 0,
  reserved: 0,
  storageLocations: [],
  healthScore: null,
  sortOrder: 0,
};

const ASSIGN_INPUT: UpdateSlotInput = {
  slotId: 5,
  slotType: 'recipe',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [{ recipeId: 10, prepared: 2, eaten: 2, sortOrder: 0 }],
  dinerUserIds: [],
  guestCount: 0,
};

beforeEach(() => {
  updateMutateMock.mockReset();
  getDataMock.mockReset();
  setDataMock.mockReset();
  cancelMock.mockClear();
  mutationOptions = {};
});

describe('useOptimisticSlotUpdate', () => {
  it('forwards the input to the slots.update mutation', () => {
    const { result } = renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));
    result.current.update({
      input: ASSIGN_INPUT,
      optimisticItems: [ITEM_PREVIEW],
    });
    expect(updateMutateMock).toHaveBeenCalledWith(ASSIGN_INPUT);
  });

  it('applies an optimistic patch with the provided preview items', async () => {
    getDataMock.mockReturnValue(PLAN);
    const { result } = renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));
    const onMutate = mutationOptions.onMutate as (
      input: UpdateSlotInput,
    ) => Promise<{ previous: GetPlanResult | undefined }>;
    result.current.update({
      input: ASSIGN_INPUT,
      optimisticItems: [ITEM_PREVIEW],
    });
    await onMutate(ASSIGN_INPUT);

    expect(setDataMock).toHaveBeenCalledTimes(1);
    const call = setDataMock.mock.calls[0];
    if (!call) throw new Error('expected setData call');
    expect(call[0]).toEqual({ id: 9 });
    const patched = call[1] as GetPlanResult;
    const slot = patched.slots[0];
    expect(slot?.slotType).toBe('recipe');
    expect(slot?.items).toEqual([ITEM_PREVIEW]);
  });

  it('rolls back the cache on error', async () => {
    getDataMock.mockReturnValue(PLAN);
    renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));

    const onMutate = mutationOptions.onMutate as (
      input: UpdateSlotInput,
    ) => Promise<{ previous: GetPlanResult | undefined }>;
    const onError = mutationOptions.onError as (
      err: unknown,
      vars: unknown,
      ctx: { previous: GetPlanResult | undefined } | undefined,
    ) => void;

    const ctx = await onMutate(ASSIGN_INPUT);
    setDataMock.mockClear();
    onError(new Error('boom'), ASSIGN_INPUT, ctx);
    expect(setDataMock).toHaveBeenCalledWith({ id: 9 }, PLAN);
  });

  it('reconciles the cache with the server-returned slot on settle', () => {
    getDataMock.mockReturnValue(PLAN);
    renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));

    const onSettled = mutationOptions.onSettled as (
      data: { slot: PlanSlot; storedLimits: StoredLimit[] } | undefined,
    ) => void;

    const serverSlot: PlanSlot = {
      ...SLOT_EMPTY,
      slotType: 'recipe',
      items: [{ ...ITEM_PREVIEW, prepared: 3, eaten: 3 }],
    };
    onSettled({ slot: serverSlot, storedLimits: [] });

    expect(setDataMock).toHaveBeenCalledTimes(1);
    const call = setDataMock.mock.calls[0];
    if (!call) throw new Error('expected setData call');
    const reconciled = call[1] as GetPlanResult;
    expect(reconciled.slots[0]).toEqual(serverSlot);
  });

  it('refetches the day and plan health scores on settle', () => {
    renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));
    const onSettled = mutationOptions.onSettled as (data: undefined) => void;
    onSettled(undefined);
    expect(healthForDayInvalidateMock).toHaveBeenCalledWith({ planId: 9 });
    expect(healthForPlanInvalidateMock).toHaveBeenCalledWith({ planId: 9 });
  });

  it('refetches storage on settle, since a Freezer count moves stock', () => {
    renderHook(() => useOptimisticSlotUpdate({ planId: 9 }));
    const onSettled = mutationOptions.onSettled as (data: undefined) => void;
    onSettled(undefined);
    expect(storageListInvalidateMock).toHaveBeenCalled();
  });

  it('passes a lowered count that stopped short to onStoredLimits', () => {
    getDataMock.mockReturnValue(PLAN);
    const onStoredLimits = vi.fn();
    renderHook(() => useOptimisticSlotUpdate({ planId: 9, onStoredLimits }));
    const onSettled = mutationOptions.onSettled as (data: {
      slot: PlanSlot;
      storedLimits: StoredLimit[];
    }) => void;
    const limits: StoredLimit[] = [
      { slotItemId: 1, location: 'freezer', requested: 0, applied: 1 },
    ];
    onSettled({ slot: SLOT_EMPTY, storedLimits: limits });
    expect(onStoredLimits).toHaveBeenCalledWith(limits);
  });

  it('does not call onStoredLimits when every count was reached', () => {
    getDataMock.mockReturnValue(PLAN);
    const onStoredLimits = vi.fn();
    renderHook(() => useOptimisticSlotUpdate({ planId: 9, onStoredLimits }));
    const onSettled = mutationOptions.onSettled as (data: {
      slot: PlanSlot;
      storedLimits: StoredLimit[];
    }) => void;
    onSettled({ slot: SLOT_EMPTY, storedLimits: [] });
    expect(onStoredLimits).not.toHaveBeenCalled();
  });

  it('invokes the caller onError when the mutation fails', () => {
    const onErrorSpy = vi.fn();
    renderHook(() =>
      useOptimisticSlotUpdate({ planId: 9, onError: onErrorSpy }),
    );

    const onError = mutationOptions.onError as (
      err: unknown,
      vars: unknown,
      ctx: { previous: GetPlanResult | undefined } | undefined,
    ) => void;
    const err = new Error('boom');
    onError(err, ASSIGN_INPUT, { previous: undefined });
    expect(onErrorSpy).toHaveBeenCalledWith(err);
  });
});
