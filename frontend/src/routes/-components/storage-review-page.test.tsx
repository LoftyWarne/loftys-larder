import type {
  ConfirmReviewItemInput,
  GetShoppingListForPlanResult,
  IngredientListItem,
  ListStorageResult,
  ShoppingListLine,
  StorageLocation,
} from '@loftys-larder/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TRPCClientError } from '@trpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getForPlanMock,
  storageListMock,
  ingredientsListMock,
  ingredientsFetchMock,
  confirmMock,
  skipMock,
  invalidateMock,
} = vi.hoisted(() => ({
  getForPlanMock: vi.fn(),
  storageListMock: vi.fn(),
  ingredientsListMock: vi.fn(),
  ingredientsFetchMock: vi.fn(),
  confirmMock: vi.fn(),
  skipMock: vi.fn(),
  invalidateMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ planId: '9' }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      shopping: { getForPlan: { invalidate: invalidateMock } },
      storage: { list: { invalidate: invalidateMock } },
      ingredients: {
        list: { invalidate: invalidateMock, fetch: ingredientsFetchMock },
      },
    }),
    shopping: {
      getForPlan: { useQuery: getForPlanMock },
      confirmReviewItem: {
        useMutation: () => ({ mutateAsync: confirmMock }),
      },
      skipReviewItem: { useMutation: () => ({ mutateAsync: skipMock }) },
    },
    storage: { list: { useQuery: storageListMock } },
    ingredients: {
      list: { useQuery: ingredientsListMock },
      update: { useMutation: () => ({ isPending: false }) },
      create: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      references: { useQuery: () => ({ data: undefined }) },
    },
  },
}));

import {
  __resetOfflineQueueStoreForTests,
  createInMemoryQueueStore,
  type OfflineQueueStore,
} from '@/lib/offline-queue.ts';

import { StorageReviewPage } from './storage-review-page.tsx';

const TODAY = '2026-12-10';

vi.mock('@/lib/date-utils.ts', async (original) => ({
  ...(await original<object>()),
  todayInLondon: () => '2026-12-10',
}));

function line(
  id: number,
  name: string,
  overrides: Partial<ShoppingListLine> = {},
): ShoppingListLine {
  return {
    kind: 'ingredient',
    ingredient: { id, name },
    unit: { id: 1, name: 'g' },
    totalQuantity: '400.000',
    reserved: '0.000',
    usedFromStorage: '0.000',
    leftToBuy: '400.000',
    fromStorage: false,
    stockItems: [],
    contributingSlots: [],
    isChecked: true,
    isMarked: true,
    addedToStorage: false,
    isOptional: false,
    ...overrides,
  };
}

function ingredient(
  id: number,
  name: string,
  overrides: Partial<IngredientListItem> = {},
): IngredientListItem {
  return {
    id,
    name,
    categoryId: 1,
    categoryName: 'Food',
    defaultUnitId: 1,
    defaultUnitName: 'g',
    isPlant: false,
    averageShelfLifeDays: 2,
    stapleState: null,
    stapleLocation: null,
    ...overrides,
  };
}

const INGREDIENTS = [
  ingredient(1, 'Mince'),
  ingredient(2, 'Cumin'),
  ingredient(3, 'Tinned soup'),
  ingredient(4, 'Olive oil', {
    stapleState: 'out',
    stapleLocation: 'pantry',
  }),
];

function setup({
  lines = [line(1, 'Mince')],
  held = [],
}: {
  lines?: ShoppingListLine[];
  held?: { ingredientId: number; location: StorageLocation }[];
} = {}): void {
  const list: GetShoppingListForPlanResult = {
    planId: 9,
    showStorageGlance: false,
    categories: [{ category: { id: 1, name: 'Food' }, lines }],
  };
  const storage: ListStorageResult = {
    // As from an old offline cache.
    today: '2026-12-03',
    staples: [],
    items: held.map((item, index) => ({
      id: index + 1,
      location: item.location,
      target: {
        kind: 'ingredient',
        ingredientId: item.ingredientId,
        name: 'Held',
        unitName: 'g',
        averageShelfLifeDays: 2,
      },
      quantity: '100.000',
      reserved: '0.000',
      addedOn: TODAY,
      useBy: null,
    })),
  };
  getForPlanMock.mockReturnValue({ data: list, error: null });
  storageListMock.mockReturnValue({ data: storage, error: null });
  ingredientsListMock.mockReturnValue({ data: INGREDIENTS, error: null });
  ingredientsFetchMock.mockImplementation((input?: { search?: string }) =>
    Promise.resolve(
      INGREDIENTS.filter((row) =>
        row.name.toLowerCase().includes((input?.search ?? '').toLowerCase()),
      ),
    ),
  );
}

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
}

function domainError(
  code: string,
  metadata: Record<string, unknown> = {},
): Error {
  const error = new TRPCClientError('failed');
  Object.assign(error, {
    shape: { data: { cause: { code, ...metadata } } },
  });
  return error;
}

function item(name: string) {
  return within(screen.getByRole('form', { name }));
}

function confirmed(): ConfirmReviewItemInput | undefined {
  const calls = confirmMock.mock.calls as [ConfirmReviewItemInput][];
  return calls[calls.length - 1]?.[0];
}

let queueStore: OfflineQueueStore;

beforeEach(() => {
  vi.clearAllMocks();
  queueStore = createInMemoryQueueStore();
  __resetOfflineQueueStoreForTests(queueStore);
  invalidateMock.mockResolvedValue(undefined);
  confirmMock.mockResolvedValue({ planId: 9, ingredientId: 1 });
  skipMock.mockResolvedValue({ planId: 9, ingredientId: 1 });
  setOnline(true);
});

describe('StorageReviewPage', () => {
  it('lists a mark that hasn’t synced, and holds Confirm and Skip until it has', async () => {
    const mark = {
      planId: 9,
      ingredientId: 1,
      isChecked: true,
      isMarked: true,
    };
    await queueStore.enqueue(mark);
    setup({ lines: [line(1, 'Mince', { isMarked: false, isChecked: false })] });
    render(<StorageReviewPage />);
    const confirm = await screen.findByRole('button', {
      name: 'Confirm Mince',
    });
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Skip Mince' })).toBeDisabled();
    expect(item('Mince').getByRole('status')).toHaveTextContent(
      /waiting for this item’s tick/i,
    );

    setup();
    await act(() => queueStore.remove(9, 1));
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Confirm Mince' }),
      ).toBeEnabled();
    });
  });

  it('drops another plan’s unsent tick on a Staple confirmed as running low', async () => {
    await queueStore.enqueue({ planId: 8, ingredientId: 1, isChecked: true });
    setup({ held: [{ ingredientId: 1, location: 'pantry' }] });
    render(<StorageReviewPage />);
    const mince = item('Mince');
    await userEvent.click(mince.getByRole('radio', { name: 'Staple' }));
    await userEvent.click(mince.getByRole('radio', { name: 'Running low' }));

    // Refused, so the tick still counts.
    const refused = domainError('SHOPPING_ALREADY_REVIEWED');
    Object.assign(refused, { data: { httpStatus: 409 } });
    confirmMock.mockRejectedValueOnce(refused);
    await userEvent.click(mince.getByRole('button', { name: 'Confirm Mince' }));
    await waitFor(() => {
      expect(confirmMock).toHaveBeenCalledTimes(1);
    });
    expect(await queueStore.list()).toHaveLength(1);

    await userEvent.click(mince.getByRole('button', { name: 'Confirm Mince' }));
    await waitFor(() => {
      expect(confirmMock).toHaveBeenCalledTimes(2);
    });
    expect(await queueStore.list()).toEqual([]);
  });

  it('lists only lines that are both marked and ticked', () => {
    setup({
      lines: [
        line(1, 'Mince'),
        line(2, 'Cumin', { isMarked: false }),
        line(3, 'Tinned soup', { isChecked: false }),
      ],
    });
    render(<StorageReviewPage />);
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Mince']);
  });

  it('starts with a blank amount and location, and asks for both', async () => {
    setup();
    render(<StorageReviewPage />);
    expect(item('Mince').getByLabelText('Amount')).toHaveValue('');
    expect(item('Mince').getByLabelText('Where')).toHaveValue('');
    expect(item('Mince').getByLabelText('Added on')).toHaveValue(TODAY);

    await userEvent.click(
      item('Mince').getByRole('button', { name: 'Confirm Mince' }),
    );
    expect(
      await item('Mince').findByText('Choose where it lives'),
    ).toBeInTheDocument();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('starts on the one place it’s held, and blank when there are several', () => {
    setup({
      lines: [line(1, 'Mince'), line(2, 'Cumin')],
      held: [
        { ingredientId: 1, location: 'freezer' },
        { ingredientId: 1, location: 'freezer' },
        { ingredientId: 2, location: 'fridge' },
        { ingredientId: 2, location: 'pantry' },
      ],
    });
    render(<StorageReviewPage />);
    expect(item('Mince').getByLabelText('Where')).toHaveValue('freezer');
    expect(item('Cumin').getByLabelText('Where')).toHaveValue('');
  });

  it('confirms an amount, with the Fridge’s usual Use-by', async () => {
    setup();
    render(<StorageReviewPage />);
    const mince = item('Mince');
    await userEvent.type(mince.getByLabelText('Amount'), '500');
    await userEvent.selectOptions(mince.getByLabelText('Where'), 'fridge');
    expect(mince.getByLabelText('Use by')).toHaveValue('2026-12-12');
    await userEvent.click(mince.getByRole('button', { name: 'Confirm Mince' }));
    await waitFor(() => {
      expect(confirmed()).toEqual({
        planId: 9,
        ingredientId: 1,
        source: 'marked',
        outcome: {
          kind: 'amount',
          location: 'fridge',
          quantity: '500',
          addedOn: TODAY,
          useBy: '2026-12-12',
        },
      });
    });
    expect(await screen.findByText('Added Mince to the Fridge.')).toHaveFocus();
    expect(invalidateMock).toHaveBeenCalled();
  });

  it('confirms a Staple, starting as in stock', async () => {
    setup({ lines: [line(2, 'Cumin')] });
    render(<StorageReviewPage />);
    const cumin = item('Cumin');
    await userEvent.click(cumin.getByRole('radio', { name: 'Staple' }));
    expect(cumin.queryByLabelText('Amount')).toBe(null);
    expect(cumin.getByRole('radio', { name: 'In stock' })).toBeChecked();
    await userEvent.selectOptions(cumin.getByLabelText('Where'), 'pantry');
    await userEvent.click(cumin.getByRole('button', { name: 'Confirm Cumin' }));
    await waitFor(() => {
      expect(confirmed()?.outcome).toEqual({
        kind: 'staple',
        location: 'pantry',
        state: 'in_stock',
      });
    });
  });

  it('asks before a Staple deletes what’s held', async () => {
    setup({ held: [{ ingredientId: 1, location: 'freezer' }] });
    confirmMock.mockRejectedValueOnce(
      domainError('INGREDIENT_STAPLE_HAS_STOCK', {
        stockItems: 1,
        reservations: 0,
      }),
    );
    render(<StorageReviewPage />);
    const mince = item('Mince');
    await userEvent.click(mince.getByRole('radio', { name: 'Staple' }));
    await userEvent.click(mince.getByRole('button', { name: 'Confirm Mince' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(confirmMock).toHaveBeenCalledTimes(1);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Make it a Staple' }),
    );
    await waitFor(() => {
      expect(confirmed()?.outcome).toMatchObject({ deleteStock: true });
    });
  });

  it('says so when it’s reviewed while the Staple warning is open', async () => {
    setup({ held: [{ ingredientId: 1, location: 'freezer' }] });
    confirmMock
      .mockRejectedValueOnce(
        domainError('INGREDIENT_STAPLE_HAS_STOCK', {
          stockItems: 1,
          reservations: 0,
        }),
      )
      .mockRejectedValueOnce(domainError('SHOPPING_ALREADY_REVIEWED'));
    render(<StorageReviewPage />);
    await userEvent.click(item('Mince').getByRole('radio', { name: 'Staple' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm Mince' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Make it a Staple' }),
    );
    expect(
      await screen.findByText('Mince has already been reviewed.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBe(null);
  });

  it('keeps what’s typed when a refetch fails', async () => {
    setup();
    const { rerender } = render(<StorageReviewPage />);
    await userEvent.type(item('Mince').getByLabelText('Amount'), '500');
    const loaded = storageListMock() as { data: unknown };
    storageListMock.mockReturnValue({
      data: loaded.data,
      error: { message: 'boom' },
    });
    rerender(<StorageReviewPage />);
    expect(item('Mince').getByLabelText('Amount')).toHaveValue('500');
  });

  it('leaves focus on the next item when the last one saves late', async () => {
    setup({
      lines: [line(1, 'Mince'), line(2, 'Cumin')],
      held: [{ ingredientId: 1, location: 'freezer' }],
    });
    const refetches: (() => void)[] = [];
    invalidateMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          refetches.push(resolve);
        }),
    );
    render(<StorageReviewPage />);
    await userEvent.type(item('Mince').getByLabelText('Amount'), '500');
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm Mince' }),
    );
    await waitFor(() => {
      expect(refetches).not.toHaveLength(0);
    });
    const amount = item('Cumin').getByLabelText('Amount');
    await userEvent.type(amount, '2');
    for (const finish of refetches) finish();
    await screen.findByText('Added Mince to the Freezer.');
    expect(amount).toHaveFocus();
  });

  it('skips without confirming', async () => {
    setup();
    render(<StorageReviewPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip Mince' }));
    expect(skipMock).toHaveBeenCalledWith({ planId: 9, ingredientId: 1 });
    expect(confirmMock).not.toHaveBeenCalled();
    expect(await screen.findByText('Skipped Mince.')).toBeInTheDocument();
  });

  it('says so when someone else got there first', async () => {
    setup({ held: [{ ingredientId: 1, location: 'freezer' }] });
    confirmMock.mockRejectedValueOnce(domainError('SHOPPING_ALREADY_REVIEWED'));
    render(<StorageReviewPage />);
    await userEvent.type(item('Mince').getByLabelText('Amount'), '500');
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm Mince' }),
    );
    expect(
      await screen.findByText('Mince has already been reviewed.'),
    ).toBeInTheDocument();
  });

  async function addExtra(name: string): Promise<void> {
    await userEvent.type(screen.getByLabelText('Bought something else?'), name);
    await userEvent.click(await screen.findByRole('option', { name }));
  }

  it('adds an extra, and leaves the picker ready for the next', async () => {
    setup({ lines: [] });
    render(<StorageReviewPage />);
    expect(screen.getByText(/Nothing to review/)).toBeInTheDocument();
    await addExtra('Tinned soup');
    const soup = item('Tinned soup');
    expect(soup.getByLabelText('Amount')).toHaveFocus();
    expect(screen.getByLabelText('Bought something else?')).toHaveValue('');

    await userEvent.type(soup.getByLabelText('Amount'), '2');
    await userEvent.selectOptions(soup.getByLabelText('Where'), 'pantry');
    await userEvent.click(
      soup.getByRole('button', { name: 'Confirm Tinned soup' }),
    );
    await waitFor(() => {
      expect(confirmed()).toMatchObject({
        ingredientId: 3,
        source: 'extra',
        outcome: { kind: 'amount', location: 'pantry', quantity: '2' },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Tinned soup' })).toBe(null);
    });
  });

  it('asks only for the state of an extra that’s already a Staple', async () => {
    setup({ lines: [] });
    render(<StorageReviewPage />);
    await addExtra('Olive oil');
    const oil = item('Olive oil');
    expect(oil.getByText('Staple in the Pantry')).toBeInTheDocument();
    expect(oil.queryByLabelText('Where')).toBe(null);
    await userEvent.click(
      oil.getByRole('button', { name: 'Confirm Olive oil' }),
    );
    await waitFor(() => {
      expect(confirmed()).toMatchObject({
        source: 'extra',
        outcome: { kind: 'staple', location: 'pantry', state: 'in_stock' },
      });
    });
  });

  it('doesn’t list a marked item twice', async () => {
    setup();
    render(<StorageReviewPage />);
    await addExtra('Mince');
    expect(screen.getAllByRole('form')).toHaveLength(1);
    expect(screen.getByText('Mince is already here.')).toBeInTheDocument();
  });

  it('is off while offline', () => {
    setOnline(false);
    setup();
    render(<StorageReviewPage />);
    expect(
      screen.getByRole('button', { name: 'Confirm Mince' }),
    ).toBeDisabled();
    expect(screen.getByLabelText('Bought something else?')).toBeDisabled();
  });
});
