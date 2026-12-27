import type {
  ListRecipesResult,
  PlanSlot,
  PlanSlotItem,
  RecipeListItem,
  StockItem,
  UpdateSlotInput,
} from '@loftys-larder/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listFetchMock, getQueryMock, listTagsQueryMock, storageListMock } =
  vi.hoisted(() => ({
    listTagsQueryMock: vi.fn(),
    listFetchMock: vi.fn(),
    getQueryMock: vi.fn(),
    storageListMock: vi.fn(),
  }));

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => ({
      recipes: {
        list: { fetch: listFetchMock },
      },
    }),
    recipes: {
      get: { useQuery: getQueryMock },
      listTags: { useQuery: listTagsQueryMock },
    },
    storage: {
      list: { useQuery: storageListMock },
    },
  },
}));

import { SlotEditorSheet } from './slot-editor-sheet.tsx';

function eat(overrides: Partial<PlanSlotItem> = {}): PlanSlotItem {
  return {
    id: 1,
    recipeId: 10,
    recipeName: 'Tomato Pasta',
    recipeImageUrl: null,
    isBase: false,
    baseRecipeId: null,
    isDeleted: false,
    prepared: 4,
    eaten: 4,
    frozen: 0,
    chilled: 0,
    fromStorage: 0,
    reserved: 0,
    storageLocations: [],
    healthScore: null,
    sortOrder: 0,
    ...overrides,
  };
}

function cook(overrides: Partial<PlanSlotItem> = {}): PlanSlotItem {
  return {
    id: 2,
    recipeId: 22,
    recipeName: 'Tomato Base',
    recipeImageUrl: null,
    isBase: true,
    baseRecipeId: null,
    isDeleted: false,
    prepared: 8,
    eaten: 0,
    frozen: 0,
    chilled: 0,
    fromStorage: 0,
    reserved: 0,
    storageLocations: [],
    healthScore: null,
    sortOrder: 1,
    ...overrides,
  };
}

const RECIPE_SLOT: PlanSlot = {
  id: 5,
  planId: 1,
  date: '2026-06-15',
  occasionId: 2,
  occasionName: 'Dinner',
  slotType: 'recipe',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [eat()],
  dinerUserIds: [],
  guestCount: 0,
};

const SLOT_WITH_BASE: PlanSlot = {
  ...RECIPE_SLOT,
  items: [eat(), cook()],
};

function listItem(overrides: Partial<RecipeListItem> = {}): RecipeListItem {
  return {
    id: 30,
    name: 'Salad',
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
    ...overrides,
  };
}

function setupListMock(items: RecipeListItem[] = []): void {
  const result: ListRecipesResult = { items, nextCursor: null };
  listFetchMock.mockResolvedValue(result);
}

beforeEach(() => {
  listFetchMock.mockReset();
  getQueryMock.mockReset();
  getQueryMock.mockReturnValue({ data: undefined });
  listTagsQueryMock.mockReset();
  listTagsQueryMock.mockReturnValue({ data: [] });
  storageListMock.mockReset();
  storageListMock.mockReturnValue({
    data: { today: '2026-06-01', items: [], staples: [] },
  });
  setupListMock([]);
});

describe('SlotEditorSheet — chef field', () => {
  const MEMBERS = [{ id: 'u1', name: 'Conor', email: 'conor@example.com' }];

  it('shows the Chef field on a Cooking slot', () => {
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByText('Chef')).toBeInTheDocument();
  });

  it('hides the Chef field on a non-Cooking slot', () => {
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, slotType: 'eat_out', items: [] }}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.queryByText('Chef')).not.toBeInTheDocument();
  });

  it('clears a previously set chef when switching off the Cooking type', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, chefUserId: 'u1' }}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByText('Eat out'));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.slotType).toBe('eat_out');
    expect(input.chefUserId).toBeNull();
  });
});

describe('SlotEditorSheet — meal items', () => {
  it('renders the dishes and no base-cook section', () => {
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByText('Dishes')).toBeInTheDocument();
    expect(screen.getByText('Tomato Pasta')).toBeInTheDocument();
    expect(
      screen.queryByText('Cooking a base for batch use?'),
    ).not.toBeInTheDocument();
  });

  it('opens a base-only empty slot in the Cooking tab with the base shown', () => {
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, slotType: 'empty', items: [cook()] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Cooking' })).toBeChecked();
    expect(screen.getByText('Dishes')).toBeInTheDocument();
    expect(screen.getByText('Tomato Base')).toBeInTheDocument();
  });

  it('saves eaten dishes and cooked-ahead bases as one items list', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={SLOT_WITH_BASE}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recipeId: 10, prepared: 4, eaten: 4 }),
        expect.objectContaining({
          recipeId: 22,
          prepared: 8,
          eaten: 0,
        }),
      ]),
    );
  });

  it("keeps a saved dish's health score in the preview of a save", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const healthScore = { score: 7, isStale: true };
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [eat({ healthScore })] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const options = onSave.mock.calls[0]?.[1] as {
      optimisticItems: PlanSlotItem[];
    };
    expect(options.optimisticItems[0]?.healthScore).toEqual(healthScore);
  });

  it("previews a newly added recipe's health score", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const healthScore = { score: 8, isStale: false };
    setupListMock([listItem({ healthScore })]);
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.type(
      screen.getByRole('combobox', { name: 'Add a dish' }),
      'Salad',
    );
    await user.click(await screen.findByText('Salad'));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const options = onSave.mock.calls[0]?.[1] as {
      optimisticItems: PlanSlotItem[];
    };
    expect(options.optimisticItems[0]?.healthScore).toEqual(healthScore);
  });

  it('exposes the full dish name as a title tooltip (names can truncate)', () => {
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByText('Tomato Pasta')).toHaveAttribute(
      'title',
      'Tomato Pasta',
    );
  });

  it('renders each dish with a type badge (cooked base included)', () => {
    render(
      <SlotEditorSheet
        open
        slot={SLOT_WITH_BASE}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByText('Tomato Pasta')).toBeInTheDocument();
    expect(screen.getByText(/Tomato Base/)).toBeInTheDocument();
    const badges = screen.getAllByTestId('recipe-type-badge');
    expect(badges.map((b) => b.textContent)).toEqual(['Standalone', 'Base']);
  });

  it('Clear empties the slot entirely', () => {
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={SLOT_WITH_BASE}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    screen.getByRole('button', { name: 'Clear' }).click();
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.slotType).toBe('empty');
    expect(input.items).toEqual([]);
  });

  it('removes a dish from the list', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: /Remove Tomato Pasta/i }),
    );
    // With no eat dishes left, a 'recipe' slot can't save — switch to eat out.
    await user.click(screen.getByText('Eat out'));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items.filter((i) => i.eaten > 0)).toHaveLength(0);
  });

  it('narrows the dish picker by the selected tag', async () => {
    const user = userEvent.setup();
    listTagsQueryMock.mockReturnValue({ data: [{ id: 7, name: 'Quick' }] });
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Quick' }));
    await user.click(screen.getByRole('combobox', { name: 'Add a dish' }));

    await waitFor(() => {
      expect(listFetchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ tagIds: [7] }),
      );
    });
  });

  it('starts with no tag selected each time the sheet opens', async () => {
    const user = userEvent.setup();
    listTagsQueryMock.mockReturnValue({ data: [{ id: 7, name: 'Quick' }] });
    const props = {
      open: true,
      members: [],
      isSaving: false,
      slots: [],
      onClose: () => undefined,
      onSave: () => undefined,
    };
    const { rerender } = render(
      <SlotEditorSheet {...props} slot={{ ...RECIPE_SLOT, items: [] }} />,
    );
    await user.click(screen.getByRole('button', { name: 'Quick' }));
    expect(screen.getByRole('button', { name: 'Quick' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    rerender(<SlotEditorSheet {...props} slot={null} />);
    rerender(
      <SlotEditorSheet {...props} slot={{ ...RECIPE_SLOT, items: [] }} />,
    );

    expect(screen.getByRole('button', { name: 'Quick' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('adds a picked base recipe as a cooked-ahead item', async () => {
    const user = userEvent.setup();
    setupListMock([
      listItem({ id: 40, name: 'Ragu Base', isBase: true, baseServings: 6 }),
    ]);
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Add a dish' }));
    await user.click(await screen.findByText('Ragu Base'));
    expect(screen.getByTestId('recipe-type-badge')).toHaveTextContent('Base');
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items).toEqual([
      expect.objectContaining({
        recipeId: 40,
        prepared: 6,
        eaten: 0,
      }),
    ]);
    // DEC-91: nothing eaten means this isn't a `recipe` occasion. A batch-only
    // slot saves as `empty` while keeping its prepared item (the schema refine
    // forbids `recipe` with zero eaten items).
    expect(input.slotType).toBe('empty');
  });

  it('keeps a base alongside an eaten dish as a recipe slot', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={SLOT_WITH_BASE}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    // An eaten dish is present, so the occasion stays `recipe` and the base
    // rides along as a prepared-only cook-ahead item.
    expect(input.slotType).toBe('recipe');
    expect(input.items.filter((i) => i.eaten > 0)).toHaveLength(1);
    expect(
      input.items.filter((i) => i.eaten === 0 && i.prepared > 0),
    ).toHaveLength(1);
  });

  it('offers to cook the base behind an eaten variation', async () => {
    const user = userEvent.setup();
    getQueryMock.mockReturnValue({
      data: {
        id: 22,
        name: 'Tomato Base',
        imageUrl: null,
        isBase: true,
        baseRecipeId: null,
        isDeleted: false,
        baseServings: 8,
      },
    });
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [eat({ baseRecipeId: 22 })] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const hint = await screen.findByTestId('base-suggestion-hint');
    expect(hint).toHaveTextContent('Tomato Base');
    await user.click(hint);
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipeId: 22,
          prepared: 8,
          eaten: 0,
        }),
      ]),
    );
  });

  it('shows a shortfall warning computed from the live items', () => {
    // Eats 5 servings of a variation of base 22, but only 3 are cooked here.
    render(
      <SlotEditorSheet
        open
        slot={{
          ...RECIPE_SLOT,
          items: [
            cook({ recipeId: 22, prepared: 3 }),
            eat({ recipeId: 10, baseRecipeId: 22, prepared: 5, eaten: 5 }),
          ],
        }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByTestId('serving-variation-warning')).toHaveTextContent(
      'short by 2',
    );
  });

  it('shows the shortfall under each short dish, not once per slot', () => {
    render(
      <SlotEditorSheet
        open
        // Two variations of different uncooked bases — each runs its base short.
        slot={{
          ...RECIPE_SLOT,
          items: [
            eat({ recipeId: 10, baseRecipeId: 22, prepared: 3, eaten: 3 }),
            eat({ recipeId: 11, baseRecipeId: 33, prepared: 2, eaten: 2 }),
          ],
        }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    const warnings = screen.getAllByTestId('serving-variation-warning');
    expect(warnings).toHaveLength(2);
    expect(warnings.map((w) => w.textContent).join(' ')).toMatch(/short by 3/);
    expect(warnings.map((w) => w.textContent).join(' ')).toMatch(/short by 2/);
  });

  it('recomputes "left in plan" against the live items', () => {
    // 8 base servings cooked, a variation eats 3 → 5 left.
    render(
      <SlotEditorSheet
        open
        slot={{
          ...RECIPE_SLOT,
          items: [
            cook(),
            eat({ recipeId: 10, baseRecipeId: 22, prepared: 3, eaten: 3 }),
          ],
        }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByTestId('base-remaining')).toHaveTextContent(
      '5 left in plan',
    );
  });

  it('clears the shortfall warning when the base is added to the dishes', async () => {
    const user = userEvent.setup();
    // The base that supplies the eaten variation is offered by the picker.
    setupListMock([
      listItem({ id: 22, name: 'Tomato Base', isBase: true, baseServings: 8 }),
    ]);
    render(
      <SlotEditorSheet
        open
        // Eating 5 of a variation of base 22, nothing cooking it yet.
        slot={{
          ...RECIPE_SLOT,
          items: [
            eat({ recipeId: 10, baseRecipeId: 22, prepared: 5, eaten: 5 }),
          ],
        }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(screen.getByTestId('serving-variation-warning')).toHaveTextContent(
      'short by 5',
    );

    // Listing the base in the day's dishes cooks 8 servings, covering the 5.
    await user.click(screen.getByRole('button', { name: 'Add another dish' }));
    await user.type(
      screen.getByRole('combobox', { name: 'Add a dish' }),
      'Tomato',
    );
    await user.click(await screen.findByText('Tomato Base'));

    expect(
      screen.queryByTestId('serving-variation-warning'),
    ).not.toBeInTheDocument();
  });

  it('caps the eaten quantity at the prepared quantity', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        // eat() defaults to prepared 4, eaten 4.
        slot={RECIPE_SLOT}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    const eatenInput = screen.getByLabelText('Eaten for Tomato Pasta');
    await user.clear(eatenInput);
    await user.type(eatenInput, '9');
    // Can't eat more than the 4 prepared.
    expect(eatenInput).toHaveValue(4);
  });

  it('pulls eaten down when prepared is lowered below it', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    const preparedInput = screen.getByLabelText('Prepared for Tomato Pasta');
    await user.clear(preparedInput);
    await user.type(preparedInput, '2');
    expect(screen.getByLabelText('Eaten for Tomato Pasta')).toHaveValue(2);
  });
});

describe('SlotEditorSheet — Freeze', () => {
  function renderWith(
    item: Partial<PlanSlotItem>,
    onSave: (input: UpdateSlotInput) => void = () => undefined,
  ): void {
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [eat(item)] }}
        members={[]}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
  }

  it('saves the Freeze count with the dish, and shows what is left in plan', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    renderWith({ prepared: 8, eaten: 2 }, onSave);
    const frozenInput = screen.getByLabelText('Frozen for Tomato Pasta');
    await user.clear(frozenInput);
    await user.type(frozenInput, '2');
    expect(screen.getByTestId('base-remaining')).toHaveTextContent(
      '(4 left in plan)',
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items).toEqual([
      expect.objectContaining({
        recipeId: 10,
        prepared: 8,
        eaten: 2,
        frozen: 2,
      }),
    ]);
  });

  it('caps Freeze at what is prepared and not eaten or in the fridge', async () => {
    const user = userEvent.setup();
    renderWith({ prepared: 8, eaten: 2, chilled: 1 });
    const frozenInput = screen.getByLabelText('Frozen for Tomato Pasta');
    await user.clear(frozenInput);
    await user.type(frozenInput, '9');
    expect(frozenInput).toHaveValue(5);
  });

  it('caps Eat at what is prepared and not stored', async () => {
    const user = userEvent.setup();
    renderWith({ prepared: 8, eaten: 2, frozen: 4 });
    const eatenInput = screen.getByLabelText('Eaten for Tomato Pasta');
    await user.clear(eatenInput);
    await user.type(eatenInput, '9');
    expect(eatenInput).toHaveValue(4);
  });

  it('pulls Freeze down when Prepare is lowered, keeping the fridge portions', async () => {
    const user = userEvent.setup();
    renderWith({ prepared: 8, eaten: 2, frozen: 4, chilled: 1 });
    const preparedInput = screen.getByLabelText('Prepared for Tomato Pasta');
    await user.clear(preparedInput);
    await user.type(preparedInput, '5');
    expect(screen.getByLabelText('Eaten for Tomato Pasta')).toHaveValue(2);
    expect(screen.getByLabelText('Frozen for Tomato Pasta')).toHaveValue(2);
  });

  it('shows fridge portions read-only beside the dish', () => {
    renderWith({ prepared: 8, eaten: 2, chilled: 3 });
    expect(screen.getByTestId('dish-chilled')).toHaveTextContent(
      '(3 in fridge)',
    );
  });
});

describe("SlotEditorSheet — who's eating", () => {
  const MEMBERS = [
    { id: 'u1', name: 'Conor', email: 'conor@example.com' },
    { id: 'u2', name: 'Sam', email: 'sam@example.com' },
  ];

  it('saves the selected members and guest count', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Conor' }));
    await user.clear(screen.getByLabelText('Number of guests'));
    await user.type(screen.getByLabelText('Number of guests'), '2');
    expect(screen.getByText('(3 eating)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.dinerUserIds).toEqual(['u1']);
    expect(input.guestCount).toBe(2);
  });

  it('keeps who is eating when the slot type changes to empty', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={RECIPE_SLOT}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Conor' }));
    await user.clear(screen.getByLabelText('Number of guests'));
    await user.type(screen.getByLabelText('Number of guests'), '2');

    await user.click(screen.getByRole('radio', { name: 'Empty' }));
    // Attendance stays on screen through the type change.
    expect(screen.getByText('(3 eating)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.slotType).toBe('empty');
    expect(input.dinerUserIds).toEqual(['u1']);
    expect(input.guestCount).toBe(2);
  });

  it('prefills a newly added dish with the headcount', async () => {
    const user = userEvent.setup();
    // A standalone recipe whose own baseServings (2) differs from the headcount.
    setupListMock([listItem({ id: 50, name: 'Paella', baseServings: 2 })]);
    const onSave = vi.fn();
    render(
      <SlotEditorSheet
        open
        slot={{ ...RECIPE_SLOT, items: [] }}
        members={MEMBERS}
        isSaving={false}
        slots={[]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    // Headcount = 1 member + 3 guests = 4.
    await user.click(screen.getByRole('checkbox', { name: 'Conor' }));
    await user.clear(screen.getByLabelText('Number of guests'));
    await user.type(screen.getByLabelText('Number of guests'), '3');

    await user.click(screen.getByRole('combobox', { name: 'Add a dish' }));
    await user.click(await screen.findByText('Paella'));

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items).toEqual([
      expect.objectContaining({ recipeId: 50, prepared: 4, eaten: 4 }),
    ]);
  });
});

describe('SlotEditorSheet — leftovers', () => {
  const EMPTY_SLOT: PlanSlot = {
    id: 9,
    planId: 1,
    date: '2026-06-17',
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

  // A Cooking slot dated before EMPTY_SLOT that cooked more than it ate — its
  // dish is a plan-meal option.
  const EARLIER_COOKING: PlanSlot = {
    id: 3,
    planId: 1,
    date: '2026-06-15',
    occasionId: 2,
    occasionName: 'Dinner',
    slotType: 'recipe',
    leftoversSource: null,
    chefUserId: null,
    comment: null,
    items: [
      eat({ recipeId: 10, recipeName: 'Tomato Pasta', prepared: 8, eaten: 2 }),
    ],
    dinerUserIds: [],
    guestCount: 0,
  };

  function renderLeftovers(onSave = vi.fn()): typeof onSave {
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[EARLIER_COOKING, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    return onSave;
  }

  it('lists earlier cooking meals plus Takeaway and Other once Leftovers is picked', async () => {
    const user = userEvent.setup();
    renderLeftovers();
    await user.click(screen.getByText('Leftovers'));
    const select = screen.getByLabelText('Leftovers of which meal');
    const options = Array.from(
      select.querySelectorAll('option'),
      (o) => o.textContent,
    );
    expect(options).toEqual(
      expect.arrayContaining(['Tomato Pasta', 'Takeaway', 'Other']),
    );
  });

  it('does not offer the current or later slots as plan meals', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={EARLIER_COOKING}
        members={[]}
        isSaving={false}
        // EARLIER_COOKING is the first slot — nothing is before it.
        slots={[EARLIER_COOKING, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    const select = screen.getByLabelText('Leftovers of which meal');
    expect(Array.from(select.querySelectorAll('optgroup'))).toHaveLength(0);
  });

  function planMealOptions(): string[] {
    const select = screen.getByLabelText('Leftovers of which meal');
    return Array.from(
      select.querySelectorAll('optgroup option'),
      (o) => o.textContent,
    );
  }

  it('does not offer a meal that was eaten in full where it was cooked', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[
          {
            ...EARLIER_COOKING,
            items: [
              eat({ recipeId: 10, recipeName: 'Tomato Pasta' }),
              eat({
                id: 2,
                recipeId: 11,
                recipeName: 'Curry',
                prepared: 6,
                eaten: 2,
              }),
            ],
          },
          EMPTY_SLOT,
        ]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    expect(planMealOptions()).toEqual(['Curry']);
  });

  it('does not offer a meal whose leftovers an earlier slot already ate', async () => {
    const user = userEvent.setup();
    const EARLIER_LEFTOVERS: PlanSlot = {
      ...EMPTY_SLOT,
      id: 4,
      date: '2026-06-16',
      slotType: 'leftovers',
      leftoversSource: 'plan_meal',
      items: [eat({ id: 3, recipeId: 10, prepared: 0, eaten: 6 })],
    };
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[EARLIER_COOKING, EARLIER_LEFTOVERS, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    expect(planMealOptions()).toEqual([]);
  });

  it('still offers a meal that only a later slot eats up', async () => {
    const user = userEvent.setup();
    const LATER_LEFTOVERS: PlanSlot = {
      ...EMPTY_SLOT,
      id: 12,
      date: '2026-06-18',
      slotType: 'leftovers',
      leftoversSource: 'plan_meal',
      items: [eat({ id: 3, recipeId: 10, prepared: 0, eaten: 6 })],
    };
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[EARLIER_COOKING, EMPTY_SLOT, LATER_LEFTOVERS]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    expect(planMealOptions()).toEqual(['Tomato Pasta']);
  });

  it('keeps the saved meal selectable even once earlier slots eat it up', () => {
    const SAVED_LEFTOVERS: PlanSlot = {
      ...EMPTY_SLOT,
      slotType: 'leftovers',
      leftoversSource: 'plan_meal',
      items: [eat({ id: 3, recipeId: 10, prepared: 0, eaten: 2 })],
    };
    render(
      <SlotEditorSheet
        open
        slot={SAVED_LEFTOVERS}
        members={[]}
        isSaving={false}
        slots={[
          { ...EARLIER_COOKING, items: [eat({ recipeId: 10 })] },
          SAVED_LEFTOVERS,
        ]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(planMealOptions()).toEqual(['Tomato Pasta']);
    expect(screen.getByLabelText('Leftovers of which meal')).toHaveValue(
      'recipe:10',
    );
    expect(screen.getByTestId('serving-variation-warning')).toBeInTheDocument();
  });

  it('saves a plan-meal leftover as one eat item linked to the source recipe', async () => {
    const user = userEvent.setup();
    const onSave = renderLeftovers();
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'recipe:10',
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.slotType).toBe('leftovers');
    expect(input.leftoversSource).toBe('plan_meal');
    expect(input.items).toEqual([
      expect.objectContaining({ recipeId: 10, prepared: 0, eaten: 2 }),
    ]);
  });

  it('saves a takeaway leftover as a bare marker with no items', async () => {
    const user = userEvent.setup();
    const onSave = renderLeftovers();
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'takeaway',
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.slotType).toBe('leftovers');
    expect(input.leftoversSource).toBe('takeaway');
    expect(input.items).toEqual([]);
  });

  it('does not save while no leftovers source is chosen', async () => {
    const user = userEvent.setup();
    const onSave = renderLeftovers();
    await user.click(screen.getByText('Leftovers'));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(onSave).not.toHaveBeenCalled();
  });

  // A variation of base 22 cooked earlier with 2 portions spare — eating 4 here
  // runs the meal's own pool short.
  const EARLIER_VARIATION: PlanSlot = {
    ...EARLIER_COOKING,
    items: [
      eat({
        recipeId: 10,
        recipeName: 'Pasta',
        baseRecipeId: 22,
        prepared: 6,
        eaten: 4,
      }),
    ],
  };

  it('caps the default servings at the portions left', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={{ ...EMPTY_SLOT, guestCount: 4 }}
        members={[]}
        isSaving={false}
        slots={[EARLIER_VARIATION, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'recipe:10',
    );
    expect(screen.getByLabelText('Servings for Pasta')).toHaveValue(2);
    expect(
      screen.queryByTestId('serving-variation-warning'),
    ).not.toBeInTheDocument();
  });

  it('frames a non-base leftover shortfall around the meal, not the base', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[EARLIER_VARIATION, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'recipe:10',
    );
    const servings = screen.getByLabelText('Servings for Pasta');
    await user.clear(servings);
    await user.type(servings, '4');
    expect(screen.getByTestId('serving-variation-warning')).toHaveTextContent(
      'Not enough of this meal prepared',
    );
  });

  // A base cooked earlier with 2 portions spare — eating 4 here is a base-pool
  // deficit, so it keeps the base wording.
  const EARLIER_BASE: PlanSlot = {
    ...EARLIER_COOKING,
    items: [
      cook({ recipeId: 22, recipeName: 'Base', prepared: 4 }),
      eat({
        recipeId: 22,
        recipeName: 'Base',
        isBase: true,
        prepared: 0,
        eaten: 2,
      }),
    ],
  };

  it('keeps the base wording for a leftover of a base', async () => {
    const user = userEvent.setup();
    render(
      <SlotEditorSheet
        open
        slot={EMPTY_SLOT}
        members={[]}
        isSaving={false}
        slots={[EARLIER_BASE, EMPTY_SLOT]}
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'recipe:22',
    );
    const servings = screen.getByLabelText('Servings for Base');
    await user.clear(servings);
    await user.type(servings, '4');
    expect(screen.getByTestId('serving-variation-warning')).toHaveTextContent(
      'Not enough base cooked yet',
    );
  });
});

describe('SlotEditorSheet — eating from storage', () => {
  const SLOT: PlanSlot = {
    id: 9,
    planId: 1,
    date: '2026-06-17',
    occasionId: 2,
    occasionName: 'Dinner',
    slotType: 'empty',
    leftoversSource: null,
    chefUserId: null,
    comment: null,
    items: [],
    dinerUserIds: [],
    guestCount: 2,
  };

  function stockItem(
    id: number,
    recipe: { recipeId: number; name: string; isDeleted?: boolean },
    overrides: Partial<StockItem> = {},
  ): StockItem {
    return {
      id,
      location: 'freezer',
      target: {
        kind: 'recipe',
        recipeId: recipe.recipeId,
        name: recipe.name,
        isBase: false,
        isDeleted: recipe.isDeleted ?? false,
      },
      quantity: '2.000',
      reserved: '0.000',
      addedOn: '2026-05-01',
      useBy: null,
      ...overrides,
    };
  }

  function holding(items: StockItem[]): void {
    storageListMock.mockReturnValue({
      data: { today: '2026-06-10', items, staples: [] },
    });
  }

  function renderSheet(slot: PlanSlot = SLOT, onSave = vi.fn()): typeof onSave {
    render(
      <SlotEditorSheet
        open
        slot={slot}
        members={[]}
        isSaving={false}
        slots={[slot]}
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    return onSave;
  }

  function optionLabels(): (string | null)[] {
    return Array.from(
      screen
        .getByLabelText('Leftovers of which meal')
        .querySelectorAll('optgroup[label="From storage"] option'),
      (option) => option.textContent,
    );
  }

  it('lists held dishes with a snowflake, location and age, including deleted and past use-by', async () => {
    holding([
      stockItem(1, { recipeId: 40, name: 'Lasagne' }),
      stockItem(2, { recipeId: 41, name: 'Old Curry', isDeleted: true }),
      stockItem(
        3,
        { recipeId: 42, name: 'Chicken Stew' },
        { location: 'fridge', useBy: '2026-06-09' },
      ),
      stockItem(4, { recipeId: 43, name: 'Beans' }, { location: 'pantry' }),
    ]);
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByText('Leftovers'));
    const labels = optionLabels();
    expect(labels).toContain(
      '❄ Lasagne — Freezer · frozen 5 weeks ago · 2 portions free',
    );
    expect(labels.some((label) => label?.includes('Old Curry (deleted)'))).toBe(
      true,
    );
    expect(
      labels.some(
        (label) =>
          label?.startsWith('❄ Chicken Stew — Fridge') &&
          label.includes('past use-by'),
      ),
    ).toBe(true);
    expect(labels.some((label) => label?.startsWith('Beans — Pantry'))).toBe(
      true,
    );
  });

  it('saves a picked dish as Leftovers from Storage, taking the headcount from those items', async () => {
    holding([stockItem(7, { recipeId: 40, name: 'Lasagne' })]);
    const user = userEvent.setup();
    const onSave = renderSheet();
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'stock:freezer:recipe:40',
    );
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.leftoversSource).toBe('storage');
    expect(input.items).toEqual([
      expect.objectContaining({
        recipeId: 40,
        prepared: 0,
        eaten: 2,
        fromStorage: 2,
        stockItemIds: [7],
      }),
    ]);
  });

  it('warns when the picked entry holds fewer portions than are eaten', async () => {
    holding([
      stockItem(7, { recipeId: 40, name: 'Lasagne' }, { quantity: '1.000' }),
    ]);
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByText('Leftovers'));
    await user.selectOptions(
      screen.getByLabelText('Leftovers of which meal'),
      'stock:freezer:recipe:40',
    );
    expect(screen.getByTestId('serving-variation-warning')).toHaveTextContent(
      'Not enough held in storage — short by 1',
    );
  });

  const VARIATION_SLOT: PlanSlot = {
    ...SLOT,
    slotType: 'recipe',
    items: [
      eat({
        recipeId: 51,
        recipeName: 'Stew Pie',
        baseRecipeId: 50,
        prepared: 2,
        eaten: 2,
      }),
    ],
  };

  it('offers "Use frozen base" when the base is held, and saves it', async () => {
    holding([stockItem(8, { recipeId: 50, name: 'Stew Base' })]);
    const user = userEvent.setup();
    const onSave = renderSheet(VARIATION_SLOT);
    expect(screen.getByTestId('serving-variation-warning')).toBeInTheDocument();
    await user.click(
      screen.getByRole('checkbox', { name: /use frozen base/i }),
    );
    expect(
      screen.queryByTestId('serving-variation-warning'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const input = onSave.mock.calls[0]?.[0] as UpdateSlotInput;
    expect(input.items[0]).toMatchObject({ recipeId: 51, fromStorage: 2 });
  });

  it('offers no "Use frozen base" when no base is held', () => {
    renderSheet(VARIATION_SLOT);
    expect(
      screen.queryByRole('checkbox', { name: /base/i }),
    ).not.toBeInTheDocument();
  });

  it('says "Use base from storage" when some of the base is in the Fridge', () => {
    holding([
      stockItem(
        8,
        { recipeId: 50, name: 'Stew Base' },
        { location: 'fridge', useBy: '2026-06-12' },
      ),
    ]);
    renderSheet(VARIATION_SLOT);
    expect(
      screen.getByRole('checkbox', { name: /use base from storage/i }),
    ).toBeInTheDocument();
  });

  it('offers nothing new from storage on a slot whose day has passed', async () => {
    holding([
      stockItem(7, { recipeId: 40, name: 'Lasagne' }),
      stockItem(8, { recipeId: 50, name: 'Stew Base' }),
    ]);
    const user = userEvent.setup();
    const past = { ...SLOT, date: '2026-06-09' };
    renderSheet(past);
    await user.click(screen.getByText('Leftovers'));
    expect(
      screen
        .getByLabelText('Leftovers of which meal')
        .querySelector('optgroup[label="From storage"]'),
    ).toBeNull();
  });

  it('hides "Use frozen base" on a slot whose day has passed', () => {
    holding([stockItem(8, { recipeId: 50, name: 'Stew Base' })]);
    renderSheet({ ...VARIATION_SLOT, date: '2026-06-09' });
    expect(
      screen.queryByRole('checkbox', { name: /base/i }),
    ).not.toBeInTheDocument();
  });

  it('still shows the dish a past storage slot saved', async () => {
    const user = userEvent.setup();
    holding([]);
    renderSheet({
      ...SLOT,
      date: '2026-06-09',
      slotType: 'leftovers',
      leftoversSource: 'storage',
      items: [
        eat({
          recipeId: 40,
          recipeName: 'Lasagne',
          prepared: 0,
          eaten: 2,
          fromStorage: 2,
        }),
      ],
    });
    await user.click(screen.getByText('Leftovers'));
    expect(optionLabels()).toEqual(['❄ Lasagne — as planned']);
  });
});
