import type { ShoppingListLine } from '@loftys-larder/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ListLine } from './list-line.tsx';

function makeLine(overrides: Partial<ShoppingListLine> = {}): ShoppingListLine {
  return {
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
    contributingSlots: [
      {
        slotId: 1,
        recipeId: 10,
        recipeName: 'Tomato pasta',
        date: '2026-06-15',
        scaledQuantity: '300.000',
        isOptional: false,
      },
      {
        slotId: 2,
        recipeId: 11,
        recipeName: 'Bruschetta',
        date: '2026-06-17',
        scaledQuantity: '200.000',
        isOptional: false,
      },
    ],
    isChecked: false,
    isOptional: false,
    ...overrides,
  };
}

describe('ListLine', () => {
  it('renders the ingredient name and the formatted total quantity', () => {
    render(<ListLine line={makeLine()} onToggle={() => undefined} />);

    expect(screen.getByText('Tomato')).toBeInTheDocument();
    // g unit -> formatQuantity strips the trailing zeros after one decimal.
    expect(screen.getByText('500 g')).toBeInTheDocument();
  });

  it('toggles via the checkbox and passes the next state to the callback', async () => {
    const onToggle = vi.fn<(line: ShoppingListLine, next: boolean) => void>();
    render(<ListLine line={makeLine()} onToggle={onToggle} />);

    const checkbox = screen.getByRole('checkbox', {
      name: /mark Tomato as bought/i,
    });
    await userEvent.click(checkbox);
    expect(onToggle).toHaveBeenCalledTimes(1);
    const [line, next] = onToggle.mock.calls[0] ?? [];
    expect(line?.ingredient.id).toBe(100);
    expect(next).toBe(true);
  });

  it('labels a fully optional line and not its contributing meals', () => {
    render(
      <ListLine
        line={makeLine({
          isOptional: true,
          contributingSlots: makeLine().contributingSlots.map((slot) => ({
            ...slot,
            isOptional: true,
          })),
        })}
        onToggle={() => undefined}
      />,
    );

    expect(screen.getAllByText(/\(optional\)/)).toHaveLength(1);
    expect(screen.getByText('(optional)').closest('label')).not.toBeNull();
  });

  it('labels only the optional meals on a mixed line', () => {
    const base = makeLine();
    render(
      <ListLine
        line={makeLine({
          isOptional: false,
          contributingSlots: base.contributingSlots.map((slot, i) => ({
            ...slot,
            isOptional: i === 0,
          })),
        })}
        onToggle={() => undefined}
      />,
    );

    expect(screen.getByText('Tomato pasta (optional)')).toBeInTheDocument();
    expect(screen.getByText('Bruschetta')).toBeInTheDocument();
    expect(screen.getByText('Tomato').closest('label')).not.toHaveTextContent(
      '(optional)',
    );
  });

  it('renders checked lines with strikethrough styling', () => {
    render(
      <ListLine
        line={makeLine({ isChecked: true })}
        onToggle={() => undefined}
      />,
    );
    const label = screen.getByText('Tomato').closest('label');
    expect(label).not.toBeNull();
    expect(label).toHaveClass('line-through');
  });

  it('renders a shelf-life badge when the warning is present', () => {
    render(
      <ListLine
        line={makeLine({
          shelfLifeWarning: {
            latestNeededDate: '2026-06-19',
            daysOverflow: 1,
          },
        })}
        onToggle={() => undefined}
      />,
    );
    expect(screen.getByRole('note')).toBeInTheDocument();
    expect(screen.getByText(/Needed by/)).toBeInTheDocument();
  });

  it('omits the shelf-life badge when the warning is absent', () => {
    render(<ListLine line={makeLine()} onToggle={() => undefined} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('renders a "Pending sync" indicator when isQueued is true', () => {
    render(<ListLine line={makeLine()} onToggle={() => undefined} isQueued />);
    const indicator = screen.getByRole('status', { name: /pending sync/i });
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveAttribute('data-print-hide');
  });

  it('omits the "Pending sync" indicator by default', () => {
    render(<ListLine line={makeLine()} onToggle={() => undefined} />);
    expect(
      screen.queryByRole('status', { name: /pending sync/i }),
    ).not.toBeInTheDocument();
  });

  it('lists contributing recipes inside a collapsed-by-default disclosure', () => {
    const { container } = render(
      <ListLine line={makeLine()} onToggle={() => undefined} />,
    );

    const details = container.querySelector(
      'details[data-shopping-contributors]',
    );
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(false);

    // Recipes are in the DOM (just collapsed visually); the spec only requires
    // the disclosure default state.
    expect(screen.getByText('Tomato pasta')).toBeInTheDocument();
    expect(screen.getByText('Bruschetta')).toBeInTheDocument();
  });

  it('shows a line covered by food already used as From storage, with nothing more to use', () => {
    render(
      <ListLine
        line={makeLine({
          usedFromStorage: '500.000',
          leftToBuy: '0.000',
          fromStorage: true,
          stockItems: [
            {
              stockItemId: 1,
              location: 'freezer',
              available: '100.000',
              reservedByLine: '0.000',
              addedOn: '2026-06-01',
              useBy: null,
            },
          ],
        })}
        onToggle={() => undefined}
        onOpenStorage={() => undefined}
      />,
    );
    expect(screen.getByText('From storage')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tomato: In freezer/ })).toBe(
      null,
    );
  });

  it('counts food already used towards a part-covered line', () => {
    render(
      <ListLine
        line={makeLine({
          reserved: '100.000',
          usedFromStorage: '150.000',
          leftToBuy: '250.000',
        })}
        onToggle={() => undefined}
      />,
    );
    expect(screen.getByText('250 g to buy')).toBeInTheDocument();
    expect(screen.getByText('(250 g from storage)')).toBeInTheDocument();
  });

  describe('the Add to storage chip', () => {
    function renderLine(overrides: Partial<ShoppingListLine>) {
      const onToggleMark =
        vi.fn<(line: ShoppingListLine, next: boolean) => void>();
      render(
        <ListLine
          line={makeLine(overrides)}
          onToggle={() => undefined}
          onToggleMark={onToggleMark}
          onOpenStorage={() => undefined}
        />,
      );
      return onToggleMark;
    }
    const chip = () =>
      screen.queryByRole('button', { name: 'Add to storage: Tomato' });

    it('is missing from an unticked line', () => {
      renderLine({ isChecked: false });
      expect(chip()).toBe(null);
    });

    it('marks a ticked line, outside the struck-through part', async () => {
      const onToggleMark = renderLine({ isChecked: true });
      const button = chip();
      if (!button) throw new Error('expected the chip');
      expect(button).toHaveAttribute('aria-pressed', 'false');
      expect(button.closest('.line-through')).toBe(null);
      await userEvent.click(button);
      expect(onToggleMark.mock.calls[0]?.[1]).toBe(true);
    });

    it('unmarks a marked line', async () => {
      const onToggleMark = renderLine({ isChecked: true, isMarked: true });
      const button = chip();
      if (!button) throw new Error('expected the chip');
      expect(button).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(button);
      expect(onToggleMark.mock.calls[0]?.[1]).toBe(false);
    });

    it('keeps the label on an added line that’s unticked', () => {
      renderLine({
        isChecked: false,
        addedToStorage: true,
        reserved: '500.000',
        leftToBuy: '0.000',
        fromStorage: true,
      });
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(screen.getByText('Added to storage')).toBeInTheDocument();
      expect(chip()).toBe(null);
    });

    it('gives way to a label once added, and the line keeps its tick and amount', () => {
      renderLine({
        isChecked: true,
        addedToStorage: true,
        reserved: '500.000',
        leftToBuy: '0.000',
        fromStorage: true,
        stockItems: [
          {
            stockItemId: 1,
            location: 'fridge',
            available: '500.000',
            reservedByLine: '500.000',
            addedOn: '2026-06-01',
            useBy: null,
          },
        ],
      });
      expect(chip()).toBe(null);
      expect(screen.getByText('Added to storage')).toBeInTheDocument();
      expect(screen.getByRole('checkbox')).toBeChecked();
      expect(screen.getByText('500 g')).toBeInTheDocument();
      expect(screen.queryByText('From storage')).toBe(null);
      expect(screen.queryByRole('button', { name: /In fridge/ })).toBe(null);
    });
  });
});
