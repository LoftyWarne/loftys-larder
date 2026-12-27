import type {
  GetPlanResult,
  ListHouseholdMembersResult,
  ListRecipesResult,
  PlanSlot,
  RecipeListItem,
  UpdateSlotInput,
} from '@loftys-larder/shared';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DndProviderProps } from '@/components/planner/dnd-provider.tsx';

const {
  planUseQueryMock,
  recipesUseInfiniteQueryMock,
  membersUseQueryMock,
  updateMutateMock,
  relocateMutateMock,
  storeMutateMock,
  setDataMock,
  getDataMock,
  cancelMock,
  paramsMock,
  searchMock,
  plantsForPlanUseQueryMock,
  plantsForDayUseQueriesMock,
  plantsForDayInvalidateMock,
  plantsForPlanInvalidateMock,
  healthForPlanUseQueryMock,
  healthForDayUseQueriesMock,
} = vi.hoisted(() => ({
  planUseQueryMock: vi.fn(),
  recipesUseInfiniteQueryMock: vi.fn(),
  membersUseQueryMock: vi.fn(),
  updateMutateMock: vi.fn(),
  relocateMutateMock: vi.fn(),
  storeMutateMock: vi.fn(),
  setDataMock: vi.fn(),
  getDataMock: vi.fn(),
  cancelMock: vi.fn().mockResolvedValue(undefined),
  paramsMock: vi.fn(),
  searchMock: vi.fn(),
  plantsForPlanUseQueryMock: vi.fn(),
  plantsForDayUseQueriesMock: vi.fn(),
  plantsForDayInvalidateMock: vi.fn().mockResolvedValue(undefined),
  plantsForPlanInvalidateMock: vi.fn().mockResolvedValue(undefined),
  healthForPlanUseQueryMock: vi.fn(),
  healthForDayUseQueriesMock: vi.fn(),
}));

let updatePending = false;
let assignRecipeToSlot: DndProviderProps['onAssignRecipeToSlot'] | undefined;
let mutationOptions: Record<string, unknown> = {};

// The real provider, keeping hold of the bank drop so a test can make one:
// jsdom has no layout for a real drag.
vi.mock('@/components/planner/dnd-provider.tsx', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/components/planner/dnd-provider.tsx')
    >();
  return {
    ...actual,
    DndProvider: (props: DndProviderProps): React.ReactElement => {
      assignRecipeToSlot = props.onAssignRecipeToSlot;
      return <actual.DndProvider {...props} />;
    },
  };
});

vi.mock('@tanstack/react-router', () => ({
  useParams: () => paramsMock() as unknown,
  useSearch: () => searchMock() as unknown,
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    to?: string;
    params?: Record<string, string>;
  }) => <a {...rest}>{children}</a>,
}));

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
        forDay: { invalidate: vi.fn().mockResolvedValue(undefined) },
        forPlan: { invalidate: vi.fn().mockResolvedValue(undefined) },
      },
      recipes: {
        list: {
          fetch: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
        },
      },
      storage: { list: { invalidate: vi.fn().mockResolvedValue(undefined) } },
    }),
    plans: { get: { useQuery: planUseQueryMock } },
    plants: {
      forPlan: { useQuery: plantsForPlanUseQueryMock },
    },
    healthScores: {
      forPlan: { useQuery: healthForPlanUseQueryMock },
    },
    // Both day hooks call `useQueries`; route each to its own mock by the
    // procedure its builder asks for.
    useQueries: (build: (t: unknown) => string[]): unknown => {
      const procedures = build({
        plants: { forDay: () => 'plants' },
        healthScores: { forDay: () => 'healthScores' },
      });
      return procedures[0] === 'healthScores'
        ? healthForDayUseQueriesMock()
        : plantsForDayUseQueriesMock();
    },
    recipes: {
      list: { useInfiniteQuery: recipesUseInfiniteQueryMock },
      listTags: { useQuery: () => ({ data: [] }) },
      get: { useQuery: vi.fn().mockReturnValue({ data: undefined }) },
    },
    user: { listHouseholdMembers: { useQuery: membersUseQueryMock } },
    storage: {
      list: {
        useQuery: () => ({
          data: { today: '2026-06-01', items: [], staples: [] },
        }),
      },
    },
    slots: {
      update: {
        useMutation: (opts: Record<string, unknown>) => {
          mutationOptions = opts;
          return { mutate: updateMutateMock, isPending: updatePending };
        },
      },
      relocate: {
        useMutation: () => ({
          mutate: relocateMutateMock,
          isPending: false,
        }),
      },
      store: {
        useMutation: () => ({
          mutate: storeMutateMock,
          isPending: false,
        }),
      },
    },
  },
}));

import { PlannerPage } from './planner-page.tsx';

const TOMATO: RecipeListItem = {
  id: 10,
  name: 'Tomato pasta',
  imageUrl: null,
  baseServings: 2,
  activeTimeMins: null,
  totalTimeMins: null,
  isBase: false,
  baseRecipeId: null,
  isDeleted: false,
  plantPointsCount: 0,
  healthScore: null,
  averageRating: null,
  ratingCount: 0,
  tags: [],
};

const EMPTY_SLOT: PlanSlot = {
  id: 100,
  planId: 9,
  date: '2026-06-15',
  occasionId: 1,
  occasionName: 'Lunch',
  slotType: 'empty',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [],
  dinerUserIds: [],
  guestCount: 0,
};

const RECIPE_SLOT: PlanSlot = {
  ...EMPTY_SLOT,
  id: 101,
  occasionId: 2,
  occasionName: 'Dinner',
  slotType: 'recipe',
  items: [
    {
      id: 500,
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
    },
  ],
};

const PLAN: GetPlanResult = {
  id: 9,
  startDate: '2026-06-15',
  endDate: '2026-06-15',
  createdByUserId: 'user-1',
  slots: [EMPTY_SLOT, RECIPE_SLOT],
};

interface SetupOptions {
  plan?: GetPlanResult;
  bankItems?: RecipeListItem[];
  members?: ListHouseholdMembersResult;
  search?: Record<string, string | undefined>;
  params?: Record<string, string>;
}

function setup(options: SetupOptions = {}): void {
  paramsMock.mockReturnValue(options.params ?? { planId: '9' });
  searchMock.mockReturnValue(options.search ?? {});

  planUseQueryMock.mockReturnValue({
    data: options.plan ?? PLAN,
    isLoading: false,
    error: null,
  });

  const pages: ListRecipesResult[] = [
    { items: options.bankItems ?? [TOMATO], nextCursor: null },
  ];
  recipesUseInfiniteQueryMock.mockReturnValue({
    data: { pages },
    isLoading: false,
    error: null,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingNextPage: false,
  });

  membersUseQueryMock.mockReturnValue({
    data: options.members ?? { members: [] },
    isLoading: false,
    error: null,
  });

  plantsForPlanUseQueryMock.mockReturnValue({
    data: { count: 5 },
    isLoading: false,
    error: null,
  });
  plantsForDayUseQueriesMock.mockReturnValue([
    { data: { count: 3 }, isLoading: false, error: null },
  ]);
  healthForPlanUseQueryMock.mockReturnValue({
    data: { average: 5.8, notScored: 1, includesOutOfDate: false },
    isLoading: false,
    error: null,
  });
  healthForDayUseQueriesMock.mockReturnValue([
    {
      data: { average: 6.4, notScored: 0, includesOutOfDate: false },
      isLoading: false,
      error: null,
    },
  ]);
}

const noop = (): void => undefined;
function mockIsLargeViewport(isLarge: boolean): void {
  window.matchMedia = (query: string): MediaQueryList => {
    const mql: Partial<MediaQueryList> = {
      // `lg` implies `md`: the large branch gets the grid, the compact branch
      // the day cards.
      matches:
        query === '(min-width: 64rem)' || query === '(min-width: 48rem)'
          ? isLarge
          : false,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: () => false,
    };
    return mql as MediaQueryList;
  };
}

beforeEach(() => {
  updatePending = false;
  planUseQueryMock.mockReset();
  recipesUseInfiniteQueryMock.mockReset();
  membersUseQueryMock.mockReset();
  updateMutateMock.mockReset();
  relocateMutateMock.mockReset();
  setDataMock.mockReset();
  getDataMock.mockReset();
  paramsMock.mockReset();
  searchMock.mockReset();
  plantsForPlanUseQueryMock.mockReset();
  plantsForDayUseQueriesMock.mockReset();
  healthForPlanUseQueryMock.mockReset();
  healthForDayUseQueriesMock.mockReset();
  plantsForDayInvalidateMock.mockClear();
  plantsForPlanInvalidateMock.mockClear();
  mutationOptions = {};
  // Default to the large-viewport branch so the bank is visible. Tests that
  // need the compact branch (below `lg`) reassign matchMedia themselves.
  mockIsLargeViewport(true);
});

describe('PlannerPage', () => {
  it('does not assign on tap — a bank row then an empty slot opens the editor', async () => {
    const user = userEvent.setup();
    setup();
    render(<PlannerPage />);

    const bank = screen.getByRole('complementary', { name: /recipe bank/i });
    await user.click(
      within(bank).getByRole('button', { name: /tomato pasta/i }),
    );
    await user.click(
      screen.getByRole('button', {
        name: /^Lunch on 2026-06-15: empty slot$/i,
      }),
    );

    expect(updateMutateMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole('heading', { name: /lunch.*Mon 15th Jun 2026/i }),
    ).toBeInTheDocument();
  });

  it('renders the plan-total plant points badge in the header', () => {
    setup();
    render(<PlannerPage />);
    expect(
      screen.getByLabelText('5 plant points in this plan'),
    ).toBeInTheDocument();
  });

  it('renders the plan health score in the header beside the plant points', () => {
    setup();
    render(<PlannerPage />);
    expect(
      screen.getByText(
        'AI health score 5.8 out of 10 for this plan, 1 dish not scored',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('1 dish not scored')).toBeInTheDocument();
  });

  it('renders a health score badge for each visible day', () => {
    setup();
    render(<PlannerPage />);
    expect(
      screen.getByText('AI health score 6.4 out of 10'),
    ).toBeInTheDocument();
  });

  it("shows who's eating on a slot, resolving member ids to names", () => {
    setup({
      members: {
        members: [{ id: 'u1', name: 'Conor', email: 'conor@example.com' }],
      },
      plan: {
        ...PLAN,
        slots: [
          EMPTY_SLOT,
          { ...RECIPE_SLOT, dinerUserIds: ['u1'], guestCount: 2 },
        ],
      },
    });
    render(<PlannerPage />);
    const chip = screen.getByTestId('slot-diners');
    expect(chip).toHaveTextContent('Conor +2');
    expect(chip).toHaveTextContent('(3)');
  });

  it('renders a plant points badge for each visible day', () => {
    setup();
    render(<PlannerPage />);
    // PLAN spans a single day → useQueries was passed one option, mock returns count 3.
    expect(screen.getByLabelText('3 plant points')).toBeInTheDocument();
  });

  it('renders a skeleton badge for an in-flight day query', () => {
    setup();
    plantsForDayUseQueriesMock.mockReturnValue([
      { data: undefined, isLoading: true, error: null },
    ]);
    render(<PlannerPage />);
    expect(screen.getByLabelText('Loading plant points')).toBeInTheDocument();
  });

  it("previews a dropped recipe's health score while the slot saves", async () => {
    mockIsLargeViewport(true);
    setup();
    getDataMock.mockReturnValue(PLAN);
    render(<PlannerPage />);
    const healthScore = { score: 7, isStale: false };

    act(() => {
      assignRecipeToSlot?.({
        recipe: { ...TOMATO, healthScore },
        slot: EMPTY_SLOT,
      });
    });
    const onMutate = mutationOptions.onMutate as (
      input: unknown,
    ) => Promise<unknown>;
    await onMutate(updateMutateMock.mock.calls[0]?.[0]);

    const patched = setDataMock.mock.calls[0]?.[1] as GetPlanResult;
    expect(patched.slots[0]?.items[0]?.healthScore).toEqual(healthScore);
  });

  it('opens the slot editor when an assigned slot is tapped', async () => {
    const user = userEvent.setup();
    setup();
    render(<PlannerPage />);

    await user.click(
      screen.getByRole('button', {
        name: /^Dinner on 2026-06-15: tomato pasta$/i,
      }),
    );

    expect(
      screen.getByRole('heading', { name: /dinner.*Mon 15th Jun 2026/i }),
    ).toBeInTheDocument();
  });

  it('stores a dish from its slot card, opening at the current counts', async () => {
    const user = userEvent.setup();
    const firstItem = RECIPE_SLOT.items[0];
    if (!firstItem) throw new Error('fixture has an item');
    setup({
      plan: {
        ...PLAN,
        slots: [
          EMPTY_SLOT,
          {
            ...RECIPE_SLOT,
            items: [{ ...firstItem, prepared: 8, eaten: 2 }],
          },
        ],
      },
    });
    render(<PlannerPage />);

    await user.click(
      screen.getByRole('button', { name: 'Store Tomato pasta…' }),
    );
    const dialog = screen.getByRole('dialog', { name: /store tomato pasta/i });
    const freezer = within(dialog).getByRole('group', { name: 'Freezer' });
    expect(freezer).toHaveTextContent('0 portions');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    // The first raise adds the plan's 6 leftovers; later steps are one.
    await user.click(
      within(dialog).getByRole('button', { name: 'More in the Freezer' }),
    );
    expect(freezer).toHaveTextContent('6 portions');
    await user.click(
      within(dialog).getByRole('button', { name: 'Fewer in the Freezer' }),
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'More in the Fridge' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(storeMutateMock).toHaveBeenCalledWith({
      slotItemId: 500,
      frozen: 5,
      chilled: 1,
    });
  });

  it('hides Store… while a slot save is in flight', () => {
    const firstItem = RECIPE_SLOT.items[0];
    if (!firstItem) throw new Error('fixture has an item');
    setup({
      plan: {
        ...PLAN,
        slots: [
          EMPTY_SLOT,
          { ...RECIPE_SLOT, items: [{ ...firstItem, prepared: 8, eaten: 2 }] },
        ],
      },
    });
    updatePending = true;
    render(<PlannerPage />);
    expect(
      screen.queryByRole('button', { name: 'Store Tomato pasta…' }),
    ).not.toBeInTheDocument();
  });

  it('offers no Store action on a dish with nothing spare or stored', () => {
    setup();
    render(<PlannerPage />);
    expect(
      screen.queryByRole('button', { name: 'Store Tomato pasta…' }),
    ).not.toBeInTheDocument();
  });

  it('no longer renders a separate base affordance', () => {
    setup();
    render(<PlannerPage />);

    expect(
      screen.queryByTestId('slot-base-affordance'),
    ).not.toBeInTheDocument();
  });

  it('clear button on the editor sends slotType=empty', async () => {
    const user = userEvent.setup();
    setup();
    render(<PlannerPage />);

    await user.click(
      screen.getByRole('button', {
        name: /^Dinner on 2026-06-15: tomato pasta$/i,
      }),
    );
    await user.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(updateMutateMock).toHaveBeenCalledTimes(1);
    const payload = updateMutateMock.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(payload).toEqual({
      slotId: 101,
      slotType: 'empty',
      leftoversSource: null,
      chefUserId: null,
      comment: null,
      items: [],
      dinerUserIds: [],
      guestCount: 0,
    });
  });

  it('clearing from the slot card sends slotType=empty without opening the editor', async () => {
    const user = userEvent.setup();
    setup();
    render(<PlannerPage />);

    await user.click(
      screen.getByRole('button', {
        name: /^Clear Dinner on 2026-06-15: tomato pasta$/i,
      }),
    );

    expect(
      screen.queryByRole('heading', { name: /dinner.*Mon 15th Jun 2026/i }),
    ).not.toBeInTheDocument();
    expect(updateMutateMock).toHaveBeenCalledTimes(1);
    const payload = updateMutateMock.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(payload).toEqual({
      slotId: 101,
      slotType: 'empty',
      leftoversSource: null,
      chefUserId: null,
      comment: null,
      items: [],
      dinerUserIds: [],
      guestCount: 0,
    });
  });

  it('switching slot type to eat_out clears the recipe in the payload', async () => {
    const user = userEvent.setup();
    setup();
    render(<PlannerPage />);

    await user.click(
      screen.getByRole('button', {
        name: /^Dinner on 2026-06-15: tomato pasta$/i,
      }),
    );
    await user.click(screen.getByRole('radio', { name: /eat out/i }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(updateMutateMock).toHaveBeenCalledTimes(1);
    const payload = updateMutateMock.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(payload).toMatchObject({
      slotId: 101,
      slotType: 'eat_out',
      items: [],
    });
  });

  it('surfaces the error toast and rolls back when the mutation fails', () => {
    setup();
    render(<PlannerPage />);

    const onError = mutationOptions.onError as (
      err: unknown,
      vars: unknown,
      ctx: { previous: GetPlanResult | undefined } | undefined,
    ) => void;

    getDataMock.mockReturnValue(PLAN);
    act(() => {
      onError(new Error('boom'), {}, { previous: PLAN });
    });

    expect(setDataMock).toHaveBeenCalledWith({ id: 9 }, PLAN);
    expect(screen.getByRole('alert')).toHaveTextContent(/boom/i);
  });

  it('clamps the visible range using URL search params', () => {
    setup({
      plan: {
        ...PLAN,
        startDate: '2026-06-15',
        endDate: '2026-06-20',
        slots: [
          { ...EMPTY_SLOT, date: '2026-06-15' },
          { ...EMPTY_SLOT, id: 200, date: '2026-06-20' },
        ],
      },
      search: { start: '2026-06-15', end: '2026-06-15' },
    });
    render(<PlannerPage />);

    // Visible range collapsed to the first day — second slot's date label
    // (Jun 20) should be absent.
    expect(screen.queryByText(/20 Jun/)).not.toBeInTheDocument();
  });

  // FEAT-40 — two interaction shapes gated on `lg`. Below `lg`: no Recipe
  // Bank, slot taps open the editor — but slot ↔ slot drag still works.
  // At `lg+`: bank visible alongside the grid, full DnD active; the bank
  // assigns by drag only.
  describe('responsive interaction shape', () => {
    it('hides the Recipe Bank below the `lg` breakpoint', () => {
      mockIsLargeViewport(false);
      setup();
      render(<PlannerPage />);

      expect(
        screen.queryByRole('complementary', { name: /recipe bank/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('list', { name: /pickable recipes/i }),
      ).not.toBeInTheDocument();
    });

    it('shows day cards and an icon Shopping list link below `md`', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-14T12:00:00Z'));
      try {
        mockIsLargeViewport(false);
        setup();
        render(<PlannerPage />);

        expect(
          screen.getByRole('list', { name: 'Meal plan' }),
        ).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        // The router mock renders an <a> without href, so it has no link role.
        expect(screen.getByLabelText('Shopping list').tagName).toBe('A');
      } finally {
        vi.useRealTimers();
      }
    });

    it('has no Shopping list link once the plan has ended', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-01T12:00:00Z'));
      try {
        mockIsLargeViewport(false);
        setup();
        render(<PlannerPage />);
        expect(
          screen.queryByLabelText('Shopping list'),
        ).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('opens the editor when an empty slot is tapped below `lg`', async () => {
      mockIsLargeViewport(false);
      const user = userEvent.setup();
      setup();
      render(<PlannerPage />);

      await user.click(
        screen.getByRole('button', {
          name: /^Lunch on 2026-06-15: empty slot$/i,
        }),
      );

      expect(
        screen.getByRole('heading', { name: /lunch.*Mon 15th Jun 2026/i }),
      ).toBeInTheDocument();
      expect(updateMutateMock).not.toHaveBeenCalled();
    });

    it('keeps slot ↔ slot DnD wired below `lg` (cursor-grab on populated slots)', () => {
      mockIsLargeViewport(false);
      setup();
      render(<PlannerPage />);

      // No bank, but populated slot cards are still draggable + droppable
      // so users can move / swap meals on a phone or portrait tablet.
      const slotButton = screen.getByRole('button', {
        name: /^Dinner on 2026-06-15: tomato pasta$/i,
      });
      expect(slotButton.className).toContain('cursor-grab');
    });

    it('mounts the bank and full DnD wiring at `lg+`', () => {
      mockIsLargeViewport(true);
      setup();
      render(<PlannerPage />);

      const bank = screen.getByRole('complementary', { name: /recipe bank/i });
      const row = within(bank).getByRole('button', { name: /tomato pasta/i });
      expect(row).toBeInTheDocument();
      // The grab cursor on a bank row and a populated slot card is the
      // visible signal that the DnD path is mounted.
      expect(row.className).toContain('cursor-grab');
      const slotButton = screen.getByRole('button', {
        name: /^Dinner on 2026-06-15: tomato pasta$/i,
      });
      expect(slotButton.className).toContain('cursor-grab');
    });
  });
});
