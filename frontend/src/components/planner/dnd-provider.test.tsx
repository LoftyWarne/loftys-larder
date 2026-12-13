import type { PlanSlot } from '@loftys-larder/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children: React.ReactNode }): React.ReactElement => (
    <a href="#">{props.children}</a>
  ),
}));

import { DndProvider } from './dnd-provider.tsx';
import { SlotCell } from './slot-cell.tsx';

const SLOT: PlanSlot = {
  id: 1,
  planId: 1,
  date: '2026-06-15',
  occasionId: 1,
  occasionName: 'Dinner',
  slotType: 'eat_out',
  leftoversSource: null,
  chefUserId: null,
  comment: null,
  items: [],
  dinerUserIds: [],
  guestCount: 0,
};

function renderSlot(): HTMLElement {
  render(
    <DndProvider onAssignRecipeToSlot={vi.fn()} onRelocateSlot={vi.fn()}>
      <SlotCell slot={SLOT} dndEnabled onClick={vi.fn()} />
    </DndProvider>,
  );
  return screen.getByRole('button', { name: /Dinner on 2026-06-15/ });
}

function isLifted(): boolean {
  const card = document.querySelector('[data-slot-id="1"]');
  return card?.classList.contains('opacity-40') ?? false;
}

// jsdom has no PointerEvent, and without one fireEvent drops pointerType and
// isPrimary, so a touch's pointerdown would never reach a sensor the way a
// phone's does.
class TestPointerEvent extends MouseEvent {
  readonly pointerType: string;
  readonly isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
    this.isPrimary = init.isPrimary ?? false;
  }
}
const originalPointerEvent = window.PointerEvent;

beforeAll(() => {
  window.PointerEvent = TestPointerEvent as typeof PointerEvent;
});

afterAll(() => {
  window.PointerEvent = originalPointerEvent;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('slot drag sensors', () => {
  it('lifts a slot after a 200 ms touch-and-hold, as a phone fires it', () => {
    vi.useFakeTimers();
    const handle = renderSlot();
    const point = { clientX: 50, clientY: 50 };

    // A finger fires pointerdown before touchstart.
    fireEvent.pointerDown(handle, {
      ...point,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    });
    fireEvent.touchStart(handle, { touches: [point] });
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(isLifted()).toBe(true);
  });

  it('does not lift a slot on a touch moved before the hold', () => {
    vi.useFakeTimers();
    const handle = renderSlot();

    fireEvent.pointerDown(handle, {
      clientX: 50,
      clientY: 50,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    });
    fireEvent.touchStart(handle, { touches: [{ clientX: 50, clientY: 50 }] });
    fireEvent.touchMove(handle, {
      touches: [{ clientX: 50, clientY: 90 }],
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(isLifted()).toBe(false);
  });

  it('lifts a slot once a mouse drags it 5 px', () => {
    const handle = renderSlot();

    fireEvent.mouseDown(handle, { clientX: 50, clientY: 50, button: 0 });
    fireEvent.mouseMove(document, { clientX: 50, clientY: 60 });

    expect(isLifted()).toBe(true);
  });
});
