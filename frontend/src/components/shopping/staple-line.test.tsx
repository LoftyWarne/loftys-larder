import type { ShoppingStapleLine } from '@loftys-larder/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { StapleLine } from './staple-line.tsx';

function makeLine(
  overrides: Partial<ShoppingStapleLine> = {},
): ShoppingStapleLine {
  return {
    kind: 'staple',
    ingredient: { id: 400, name: 'Olive Oil' },
    unit: { id: 2, name: 'ml' },
    location: 'pantry',
    state: 'in_stock',
    neededQuantity: '30.000',
    contributingSlots: [
      {
        slotId: 1,
        recipeId: 10,
        recipeName: 'Dressing',
        date: '2026-12-14',
        scaledQuantity: '30.000',
        isOptional: false,
      },
    ],
    isOptional: false,
    isChecked: false,
    replacedState: null,
    ...overrides,
  };
}

function renderLine(line: ShoppingStapleLine) {
  const onToggle = vi.fn();
  render(
    <ul>
      <StapleLine line={line} onToggle={onToggle} />
    </ul>,
  );
  return { onToggle };
}

function chip(): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    '[data-shopping-staple-chip]',
  );
  if (!element) throw new Error('no Staple chip');
  return element;
}

describe('StapleLine', () => {
  it('shows the amount the plan needs and where the Staple is kept', () => {
    renderLine(makeLine());
    expect(document.querySelector('[data-shopping-total]')).toHaveTextContent(
      '30 ml',
    );
    expect(chip()).toHaveTextContent('In pantry: in stock');
    expect(
      document.querySelector('[data-shopping-contributors] summary'),
    ).toHaveTextContent('From 1 meal');
  });

  it('says when every recipe line behind it is optional', () => {
    renderLine(makeLine({ isOptional: true }));
    expect(screen.getByText('(optional)')).toBeInTheDocument();
  });

  it.each([
    ['in_stock', 'In pantry: in stock', 'border-border'],
    ['running_low', 'In pantry: running low', 'bg-warning'],
    ['out', 'In pantry: out', 'bg-destructive'],
  ] as const)(
    'styles a %s Staple differently and names its state',
    (state, text, style) => {
      renderLine(makeLine({ state }));
      expect(chip()).toHaveTextContent(text);
      expect(chip()).toHaveClass(style);
    },
  );

  it('shows no amount for a Staple listed only to restock', () => {
    renderLine(
      makeLine({
        state: 'out',
        neededQuantity: null,
        contributingSlots: [],
      }),
    );
    expect(
      document.querySelector('[data-shopping-total]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-shopping-contributors]'),
    ).not.toBeInTheDocument();
  });

  it('shows what a restocking tick did while the line is ticked', () => {
    renderLine(
      makeLine({
        isChecked: true,
        state: 'in_stock',
        replacedState: 'running_low',
      }),
    );
    expect(chip()).toHaveTextContent('In pantry: running low → in stock');
  });

  it('shows only the current state once the Staple changes after its restocking tick', () => {
    renderLine(
      makeLine({
        isChecked: true,
        state: 'out',
        replacedState: 'running_low',
      }),
    );
    expect(chip()).toHaveTextContent(/^In pantry: out$/);
  });

  it('keeps an in-stock Staple’s chip as it is when ticked', () => {
    renderLine(makeLine({ isChecked: true }));
    expect(chip()).toHaveTextContent('In pantry: in stock');
  });

  it('ticks like any line', async () => {
    const user = userEvent.setup();
    const line = makeLine();
    const { onToggle } = renderLine(line);
    await user.click(
      screen.getByRole('checkbox', { name: 'Mark Olive Oil as bought' }),
    );
    expect(onToggle).toHaveBeenCalledWith(line, true);
  });

  it('has no Add to storage chip, ticked or not', () => {
    const { rerender } = render(
      <StapleLine line={makeLine()} onToggle={() => undefined} />,
    );
    const chip = { name: /Add to storage/ };
    expect(screen.queryByRole('button', chip)).toBe(null);
    rerender(
      <StapleLine
        line={makeLine({ isChecked: true })}
        onToggle={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', chip)).toBe(null);
  });
});
