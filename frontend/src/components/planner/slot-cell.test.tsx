import type { PlanSlot, PlanSlotItem } from '@loftys-larder/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    children: React.ReactNode;
    to?: string;
    params?: Record<string, string>;
    'aria-label'?: string;
  }): React.ReactElement => (
    <a
      href={props.to?.replace('$recipeId', props.params?.recipeId ?? '')}
      aria-label={props['aria-label']}
    >
      {props.children}
    </a>
  ),
}));

import { SlotCell } from './slot-cell.tsx';

const BASE_SLOT: PlanSlot = {
  id: 1,
  planId: 1,
  date: '2026-06-15',
  occasionId: 1,
  occasionName: 'Dinner',
  slotType: 'empty',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [],
  dinerUserIds: [],
  guestCount: 0,
};

function eatItem(overrides: Partial<PlanSlotItem> = {}): PlanSlotItem {
  return {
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
    ...overrides,
  };
}

function cookItem(overrides: Partial<PlanSlotItem> = {}): PlanSlotItem {
  return {
    id: 2,
    recipeId: 22,
    recipeName: 'Curry Base',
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
  ...BASE_SLOT,
  slotType: 'recipe',
  items: [eatItem()],
};

describe('SlotCell', () => {
  it('renders each eaten dish with its servings', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'recipe',
          items: [
            eatItem({
              id: 1,
              recipeName: 'Tomato pasta',
              prepared: 2,
              eaten: 2,
            }),
            eatItem({
              id: 2,
              recipeId: 11,
              recipeName: 'Salad',
              prepared: 4,
              eaten: 4,
            }),
          ],
        }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Tomato pasta')).toBeInTheDocument();
    expect(screen.getByText('Salad')).toBeInTheDocument();
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.getByText('×4')).toBeInTheDocument();
  });

  it('renders a "(deleted)" hint when a dish recipe was soft-deleted', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'recipe',
          items: [eatItem({ recipeName: 'Old recipe', isDeleted: true })],
        }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText(/deleted/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('links each live dish to its recipe detail page', () => {
    render(
      <SlotCell
        slot={{
          ...RECIPE_SLOT,
          items: [eatItem(), cookItem()],
        }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByRole('link', { name: 'Tomato pasta' })).toHaveAttribute(
      'href',
      '/recipes/10',
    );
    expect(screen.getByRole('link', { name: 'Curry Base' })).toHaveAttribute(
      'href',
      '/recipes/22',
    );
  });

  it('links each dish being cooked to cook mode, off the editor button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={onClick}
      />,
    );
    const cookPasta = screen.getByRole('link', { name: 'Cook Tomato pasta' });
    expect(cookPasta).toHaveAttribute('href', '/recipes/10/cook');
    expect(
      screen.getByRole('link', { name: 'Cook Curry Base' }),
    ).toHaveAttribute('href', '/recipes/22/cook');
    await user.click(cookPasta);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('gives a leftovers dish no cook link', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'leftovers',
          leftoversSource: 'plan_meal',
          items: [eatItem({ prepared: 0 })],
        }}
        onClick={() => undefined}
      />,
    );
    expect(
      screen.queryByRole('link', { name: /^Cook / }),
    ).not.toBeInTheDocument();
  });

  it('keeps dish links off the editor button so tapping a name does not open the editor', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<SlotCell slot={RECIPE_SLOT} onClick={onClick} dndEnabled />);
    const link = screen.getByRole('link', { name: 'Tomato pasta' });
    expect(
      screen.getByRole('button', { name: /Dinner on/ }),
    ).not.toContainElement(link);
    await user.click(link);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders the slot-type label for non-recipe states', () => {
    render(
      <SlotCell
        slot={{ ...BASE_SLOT, slotType: 'eat_out' }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Eat out')).toBeInTheDocument();
  });

  it('fires onClick when activated', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<SlotCell slot={BASE_SLOT} onClick={onClick} />);
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders a clear affordance for non-empty slots and fires onClear', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onClear = vi.fn();
    render(
      <SlotCell
        slot={{ ...BASE_SLOT, slotType: 'eat_out' }}
        onClick={onClick}
        onClear={onClear}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('omits the clear affordance for empty slots', () => {
    render(
      <SlotCell slot={BASE_SLOT} onClick={() => undefined} onClear={vi.fn()} />,
    );
    expect(
      screen.queryByRole('button', { name: /^clear/i }),
    ).not.toBeInTheDocument();
  });

  it('no longer renders a separate base affordance', () => {
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={() => undefined}
      />,
    );
    expect(
      screen.queryByTestId('slot-base-affordance'),
    ).not.toBeInTheDocument();
  });

  it('renders cooked-ahead bases inline with a type badge', () => {
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Curry Base')).toBeInTheDocument();
    expect(screen.getByText('prep ×8')).toBeInTheDocument();
    const badges = screen.getAllByTestId('recipe-type-badge');
    expect(badges.map((b) => b.textContent)).toEqual(['Standalone', 'Base']);
  });

  it('shows a shortfall nudge under the dish in question', () => {
    render(
      <SlotCell
        // eatItem() has id 1; attribute the shortfall to it.
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={() => undefined}
        shortfallByItem={new Map([[1, 2]])}
      />,
    );
    const nudges = screen.getAllByTestId('slot-item-shortfall');
    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toHaveTextContent(
      'Short 2 servings — not enough cooked yet',
    );
    // The nudge sits in the same dish container as the short dish (id 1).
    expect(nudges[0]?.parentElement).toHaveTextContent('Tomato pasta');
  });

  it('uses the singular "serving" when short by one', () => {
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={() => undefined}
        shortfallByItem={new Map([[1, 1]])}
      />,
    );
    expect(
      screen.getByText(/Short 1 serving — not enough cooked yet/),
    ).toBeInTheDocument();
  });

  it('names the base when a serving variation runs its base short', () => {
    render(
      <SlotCell
        // A variation of base 22 (baseRecipeId set), short by 2.
        slot={{ ...RECIPE_SLOT, items: [eatItem({ baseRecipeId: 22 })] }}
        onClick={() => undefined}
        shortfallByItem={new Map([[1, 2]])}
      />,
    );
    expect(
      screen.getByText(/Short 2 servings — not enough base cooked yet/),
    ).toBeInTheDocument();
  });

  it('opens the editor when a card with a base is clicked', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, items: [eatItem(), cookItem()] }}
        onClick={onClick}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Dinner on/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders the slot comment when present', () => {
    render(
      <SlotCell
        slot={{ ...RECIPE_SLOT, comment: 'Use the leftover chicken' }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByTestId('slot-comment')).toHaveTextContent(
      'Use the leftover chicken',
    );
  });

  it('omits the comment line when there is no comment', () => {
    render(<SlotCell slot={RECIPE_SLOT} onClick={() => undefined} />);
    expect(screen.queryByTestId('slot-comment')).not.toBeInTheDocument();
  });

  it('renders a prepped base on an otherwise-empty occasion', () => {
    render(
      <SlotCell
        slot={{ ...BASE_SLOT, items: [cookItem()] }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Curry Base')).toBeInTheDocument();
    expect(screen.getByTestId('recipe-type-badge')).toHaveTextContent('Base');
  });

  it('renders a plan-meal leftover with the source dish and servings', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'leftovers',
          leftoversSource: 'plan_meal',
          items: [
            eatItem({ recipeName: 'Tomato pasta', prepared: 0, eaten: 2 }),
          ],
        }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Leftovers')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tomato pasta' })).toHaveAttribute(
      'href',
      '/recipes/10',
    );
    expect(screen.getByText(/×2/)).toBeInTheDocument();
  });

  it('renders a takeaway leftover with the source label', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'leftovers',
          leftoversSource: 'takeaway',
        }}
        onClick={() => undefined}
      />,
    );
    expect(screen.getByText('Leftovers')).toBeInTheDocument();
    expect(screen.getByText('Takeaway')).toBeInTheDocument();
  });
});

describe('SlotCell — storing', () => {
  const COOKING: PlanSlot = { ...BASE_SLOT, slotType: 'recipe' };

  it('shows stored portions beside the dish and leaves them out of the surplus', () => {
    render(
      <SlotCell
        slot={{
          ...COOKING,
          items: [eatItem({ prepared: 8, eaten: 2, frozen: 2, chilled: 1 })],
        }}
        onClick={() => undefined}
      />,
    );
    expect(
      screen.getByText('×2 +3 · 2 frozen · 1 in fridge'),
    ).toBeInTheDocument();
  });

  it('offers Store… on a dish with spare portions, off the editor button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onStoreItem = vi.fn();
    const item = eatItem({ prepared: 8, eaten: 2 });
    render(
      <SlotCell
        slot={{ ...COOKING, items: [item] }}
        onClick={onClick}
        onStoreItem={onStoreItem}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Store Tomato pasta…' }),
    );
    expect(onStoreItem).toHaveBeenCalledWith(item);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('still offers Store… once every spare portion is stored, so it can be undone', () => {
    render(
      <SlotCell
        slot={{
          ...COOKING,
          items: [eatItem({ prepared: 4, eaten: 2, frozen: 2 })],
        }}
        onClick={() => undefined}
        onStoreItem={() => undefined}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Store Tomato pasta…' }),
    ).toBeInTheDocument();
  });

  it('offers no Store… without a handler (Plan Review)', () => {
    render(
      <SlotCell
        slot={{ ...COOKING, items: [eatItem({ prepared: 8, eaten: 2 })] }}
        onClick={() => undefined}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Store Tomato pasta…' }),
    ).not.toBeInTheDocument();
  });

  describe('food from storage', () => {
    const storageSlot = (item: Partial<PlanSlotItem>): PlanSlot => ({
      ...BASE_SLOT,
      slotType: 'leftovers',
      leftoversSource: 'storage',
      items: [
        eatItem({
          recipeName: 'Lasagne',
          prepared: 0,
          eaten: 2,
          fromStorage: 2,
          reserved: 2,
          storageLocations: ['freezer'],
          ...item,
        }),
      ],
    });

    it('labels Leftovers from Storage with the storage mark', () => {
      render(<SlotCell slot={storageSlot({})} onClick={() => undefined} />);
      const label = screen.getByTestId('leftovers-label');
      expect(label).toHaveTextContent('Leftovers from storage');
      expect(label.querySelector('svg')).not.toBeNull();
      expect(
        screen.getByRole('button', {
          name: /leftovers from storage, lasagne/i,
        }),
      ).toBeInTheDocument();
    });

    it('gives Pantry food no storage mark', () => {
      render(
        <SlotCell
          slot={storageSlot({ storageLocations: ['pantry'] })}
          onClick={() => undefined}
        />,
      );
      expect(
        screen.getByTestId('leftovers-label').querySelector('svg'),
      ).toBeNull();
    });

    it('says when not enough is held', () => {
      render(
        <SlotCell
          slot={storageSlot({ reserved: 1 })}
          onClick={() => undefined}
          shortfallByItem={new Map([[1, 1]])}
        />,
      );
      expect(screen.getByTestId('slot-item-shortfall')).toHaveTextContent(
        'Short 1 serving — not enough held in storage',
      );
    });

    it('marks a Variation cooked from a frozen base', () => {
      render(
        <SlotCell
          slot={{
            ...RECIPE_SLOT,
            items: [
              eatItem({
                recipeName: 'Stew Pie',
                baseRecipeId: 50,
                fromStorage: 2,
                reserved: 2,
                storageLocations: ['freezer'],
              }),
            ],
          }}
          onClick={() => undefined}
        />,
      );
      expect(screen.getByTestId('slot-item-from-storage')).toBeInTheDocument();
      expect(screen.getByText(/base from storage/)).toBeInTheDocument();
    });
  });
});

describe('SlotCell health scores', () => {
  const scored = eatItem({
    id: 1,
    recipeName: 'Lentil soup',
    healthScore: { score: 8, isStale: false },
  });
  const outOfDate = eatItem({
    id: 2,
    recipeId: 11,
    recipeName: 'Lasagne',
    healthScore: { score: 4, isStale: true },
  });
  const unscored = eatItem({ id: 3, recipeId: 12, recipeName: 'Fry-up' });

  it('shows a chip for each scored dish and none for an unscored one', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'recipe',
          items: [scored, outOfDate, unscored],
        }}
        onClick={vi.fn()}
      />,
    );
    const [first, second, third] = screen.getAllByTestId('slot-item-row');
    expect(first).toHaveTextContent('8/10');
    expect(first).toHaveTextContent('AI health score 8 out of 10');
    expect(first).not.toHaveTextContent('out of date');
    expect(second).toHaveTextContent('4/10');
    expect(second).toHaveTextContent(
      'AI health score 4 out of 10, out of date',
    );
    expect(third).not.toHaveTextContent('/10');
  });

  it('shows the chip on a leftovers dish', () => {
    render(
      <SlotCell
        slot={{
          ...BASE_SLOT,
          slotType: 'leftovers',
          leftoversSource: 'plan_meal',
          items: [{ ...scored, prepared: 0 }],
        }}
        onClick={vi.fn()}
      />,
    );
    expect(screen.getByText('8/10')).toBeInTheDocument();
  });
});
