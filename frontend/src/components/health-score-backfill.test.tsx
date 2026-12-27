import type {
  HealthScoreDueReason,
  HealthScoresDueResult,
  ScoreRecipeHealthInput,
  ScoreRecipeHealthResult,
} from '@loftys-larder/shared';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  scoreMock,
  dueFetchMock,
  dueQueryMock,
  dueInvalidateMock,
  getInvalidateMock,
  listInvalidateMock,
  otherInvalidateMock,
} = vi.hoisted(() => ({
  scoreMock: vi.fn(),
  dueFetchMock: vi.fn(),
  dueQueryMock: vi.fn(),
  dueInvalidateMock: vi.fn().mockResolvedValue(undefined),
  getInvalidateMock: vi.fn().mockResolvedValue(undefined),
  listInvalidateMock: vi.fn().mockResolvedValue(undefined),
  otherInvalidateMock: vi.fn().mockResolvedValue(undefined),
}));

const utils = {
  healthScores: {
    due: { fetch: dueFetchMock, invalidate: dueInvalidateMock },
    forDay: { invalidate: otherInvalidateMock },
    forPlan: { invalidate: otherInvalidateMock },
  },
  plans: {
    get: { invalidate: otherInvalidateMock },
  },
  recipes: {
    get: { invalidate: getInvalidateMock },
    list: { invalidate: listInvalidateMock },
    hasHealthScores: { invalidate: otherInvalidateMock },
  },
};

vi.mock('@/lib/trpc.ts', () => ({
  trpc: {
    useUtils: () => utils,
    healthScores: {
      due: { useQuery: dueQueryMock },
      score: { useMutation: () => ({ mutateAsync: scoreMock }) },
    },
  },
}));

import { useHealthScoring } from '@/hooks/use-health-scoring.ts';

import { HealthScoreBackfill } from './health-score-backfill.tsx';
import { HealthScoringProvider } from './health-scoring-provider.tsx';

// The section under the real provider, which holds the run. `page` stands for
// the Settings page being mounted, and `isOnSettings` for the route.
function Settings({
  isOnSettings = true,
  page = 1,
}: {
  isOnSettings?: boolean;
  page?: number;
}): React.ReactElement {
  return (
    <HealthScoringProvider isOnSettings={isOnSettings}>
      <RescoreSecond />
      {isOnSettings && <HealthScoreBackfill key={page} />}
    </HealthScoringProvider>
  );
}

// The recipe page's Rescore, for recipe 2: it goes to the automatic queue.
function RescoreSecond(): React.ReactElement {
  const { score } = useHealthScoring();
  return (
    <button
      type="button"
      onClick={() => {
        score(2, true);
      }}
    >
      Rescore recipe 2
    </button>
  );
}

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

function due(
  total: number,
  reason: HealthScoreDueReason = 'not_scored',
): HealthScoresDueResult {
  return {
    recipes: Array.from({ length: total }, (_, index) => ({
      recipeId: index + 1,
      reason,
    })),
  };
}

function setDue(result: HealthScoresDueResult): void {
  dueQueryMock.mockReturnValue({ data: result, isError: false });
  dueFetchMock.mockResolvedValue(result);
}

function outcome(
  value: ScoreRecipeHealthResult['outcome'] = 'scored',
): ScoreRecipeHealthResult {
  return { outcome: value, healthScore: null };
}

function domainError(code: string, extra: Record<string, unknown> = {}) {
  return new TRPCClientError('failed', {
    result: {
      error: {
        code: -32000,
        message: 'failed',
        data: { code: 'BAD_REQUEST', cause: { code, ...extra } },
      },
    },
  });
}

// Scores wait until the test settles them, in call order.
function holdScores() {
  const calls: number[] = [];
  const held: {
    resolve: (value: ScoreRecipeHealthResult) => void;
    reject: (error: unknown) => void;
  }[] = [];
  scoreMock.mockImplementation(
    (input: ScoreRecipeHealthInput) =>
      new Promise<ScoreRecipeHealthResult>((resolve, reject) => {
        calls.push(input.recipeId);
        held.push({ resolve, reject });
      }),
  );
  return { calls, held };
}

async function settle(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

// Longer than the stagger, so a call that was going to start has started.
async function pause(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 120));
  });
}

async function startRun(): Promise<void> {
  await settle(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Score them' }));
  });
}

beforeEach(() => {
  setOnline(true);
  scoreMock.mockReset();
  scoreMock.mockResolvedValue(outcome());
  dueFetchMock.mockReset();
  dueQueryMock.mockReset();
  dueInvalidateMock.mockClear();
  getInvalidateMock.mockClear();
  listInvalidateMock.mockClear();
  setDue(due(3));
});

afterEach(() => {
  setOnline(true);
  vi.useRealTimers();
});

describe('HealthScoreBackfill', () => {
  it('counts the recipes that need a score, by reason', () => {
    setDue({
      recipes: [
        { recipeId: 1, reason: 'not_scored' },
        { recipeId: 2, reason: 'not_scored' },
        { recipeId: 3, reason: 'out_of_date' },
        { recipeId: 4, reason: 'older_scorer' },
      ],
    });
    render(<Settings />);
    expect(screen.getByText('4 recipes need a health score')).toBeVisible();
    expect(screen.getByText('2 not scored')).toBeVisible();
    expect(screen.getByText('1 out of date')).toBeVisible();
    expect(screen.getByText('1 scored by an older scorer')).toBeVisible();
  });

  it('says when every recipe has a current score', () => {
    setDue(due(0));
    render(<Settings />);
    expect(screen.getByText('Every recipe has a current score.')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Score them' }),
    ).not.toBeInTheDocument();
  });

  it('says when it can’t check which recipes are due', () => {
    dueQueryMock.mockReturnValue({ data: undefined, isError: true });
    render(<Settings />);
    expect(
      screen.getByText('Couldn’t check which recipes need a score.'),
    ).toBeVisible();
  });

  it('is off while offline', () => {
    setOnline(false);
    render(<Settings />);
    expect(screen.getByRole('button', { name: 'Score them' })).toBeDisabled();
    expect(screen.getByText('Scoring needs a connection')).toBeVisible();
  });

  it('scores two at a time, showing progress', async () => {
    const { calls, held } = holdScores();
    render(<Settings />);
    await startRun();

    // The second starts after the first, not in the same tick, so the two
    // aren't batched into one request.
    await waitFor(() => {
      expect(calls).toEqual([1]);
    });
    await waitFor(() => {
      expect(calls).toEqual([1, 2]);
    });
    await pause();
    expect(calls).toEqual([1, 2]);
    expect(screen.getByRole('status')).toHaveTextContent('Scoring… 0 of 3');

    await settle(() => held[1]?.resolve(outcome()));
    await waitFor(() => {
      expect(calls).toEqual([1, 2, 3]);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Scoring… 1 of 3');

    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[2]?.resolve(outcome('current')));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Scored 3 recipes.');
    });
    expect(scoreMock).toHaveBeenCalledWith({ recipeId: 1, rescore: false });
    // Each card and recipe page, then Settings' own count.
    for (const id of [1, 2, 3]) {
      expect(getInvalidateMock).toHaveBeenCalledWith({ id });
    }
    expect(listInvalidateMock).toHaveBeenCalled();
    expect(dueInvalidateMock).toHaveBeenCalled();
  });

  it('calls a run complete when Stop came after the last recipe started', async () => {
    const { calls, held } = holdScores();
    setDue(due(2));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Scored 2 recipes\.$/,
      );
    });
  });

  it('starts no more after Stop, and counts what’s left', async () => {
    const { calls, held } = holdScores();
    setDue(due(5));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByRole('status')).toHaveTextContent('Stopping…');
    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Stopped. Scored 2 recipes. 3 left.',
      );
    });
    expect(calls).toHaveLength(2);
  });

  it('starts no more once Settings is left, and shows why on return', async () => {
    const { calls, held } = holdScores();
    setDue(due(5));
    const view = render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    view.rerender(<Settings isOnSettings={false} />);
    view.rerender(<Settings />);
    // The calls in flight are still this run's, so no second run can pay for
    // the same recipes.
    expect(screen.getByRole('status')).toHaveTextContent('Stopping…');
    expect(
      screen.queryByRole('button', { name: 'Score them' }),
    ).not.toBeInTheDocument();

    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));
    await pause();

    expect(calls).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Stopped. Scored 2 recipes. 3 left.',
    );
  });

  it('forgets a result once Settings is left', async () => {
    const view = render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Scored 3');
    });

    view.rerender(<Settings isOnSettings={false} />);
    view.rerender(<Settings />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('carries on when the page is remounted without leaving Settings', async () => {
    const { calls, held } = holdScores();
    const view = render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    // Crossing `lg` swaps the shell, and the page with it.
    view.rerender(<Settings page={2} />);
    expect(screen.getByRole('status')).toHaveTextContent('Scoring… 0 of 3');
    await settle(() => held[0]?.resolve(outcome()));
    await waitFor(() => {
      expect(calls).toEqual([1, 2, 3]);
    });
  });

  it('starts no more once the provider has gone', async () => {
    const { calls, held } = holdScores();
    setDue(due(5));
    const view = render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    view.unmount();
    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));
    await pause();

    expect(calls).toHaveLength(2);
  });

  it('stops at the hourly limit, saying what’s left and when to carry on', async () => {
    // Only the clock, so the stagger and `waitFor` still run.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-24T14:10:00Z'));
    const { calls, held } = holdScores();
    setDue(due(5));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    await settle(() =>
      held[0]?.reject(
        domainError('HEALTH_SCORE_RATE_LIMITED', { retryAfterSeconds: 600 }),
      ),
    );
    await settle(() => held[1]?.resolve(outcome()));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Reached the hourly limit. Scored 1 recipe. 4 left. You can carry on after 15:20.',
      );
    });
    expect(calls).toHaveLength(2);
  });

  it('counts a failure and carries on', async () => {
    scoreMock
      .mockRejectedValueOnce(domainError('HEALTH_SCORE_TRY_AGAIN'))
      .mockResolvedValueOnce(outcome('changed'))
      .mockResolvedValue(outcome());
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Scored 1 recipe. 1 failed. 1 skipped, as edited, deleted or already being scored.',
      );
    });
    expect(scoreMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['is still down', false],
    ['has come back', true],
  ])(
    'leaves a call the signal dropped, not failed, when the signal %s',
    async (_, back) => {
      const { calls, held } = holdScores();
      setDue(due(4));
      render(<Settings />);
      await startRun();
      await waitFor(() => {
        expect(calls).toHaveLength(2);
      });

      setOnline(false);
      // Said at once, before the calls in flight end.
      expect(screen.getByRole('status')).toHaveTextContent(
        'Offline. Stopping…',
      );
      if (back) setOnline(true);
      const dropped = new TRPCClientError('Failed to fetch');
      await settle(() => held[0]?.reject(dropped));
      await settle(() => held[1]?.reject(dropped));

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          'Stopped because you’re offline. Scored 0 recipes. 4 left.',
        );
      });
      expect(calls).toHaveLength(2);
    },
  );

  it('starts no more after the signal drops, even if the calls land', async () => {
    const { calls, held } = holdScores();
    setDue(due(4));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    setOnline(false);
    setOnline(true);
    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Stopped because you’re offline. Scored 2 recipes. 2 left.',
      );
    });
    expect(calls).toHaveLength(2);
  });

  it('doesn’t start by itself if the signal drops while the list loads', async () => {
    let load: (result: HealthScoresDueResult) => void = () => undefined;
    dueFetchMock.mockReturnValue(
      new Promise<HealthScoresDueResult>((resolve) => {
        load = resolve;
      }),
    );
    render(<Settings />);
    await startRun();
    expect(dueFetchMock).toHaveBeenCalledWith(
      {},
      { staleTime: 0, retry: false },
    );

    setOnline(false);
    setOnline(true);
    await settle(() => {
      load(due(3));
    });
    await pause();

    expect(scoreMock).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Stopped because you’re offline. Scored 0 recipes. 3 left.',
    );
  });

  it('says it stopped for the signal when the list fails to load offline', async () => {
    let fail: (error: unknown) => void = () => undefined;
    dueFetchMock.mockReturnValue(
      new Promise<HealthScoresDueResult>((_, reject) => {
        fail = reject;
      }),
    );
    render(<Settings />);
    await startRun();

    setOnline(false);
    await settle(() => {
      fail(new TRPCClientError('Failed to fetch'));
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Stopped because you’re offline\.$/,
      );
    });
  });

  it('counts a failure in the progress', async () => {
    const { calls, held } = holdScores();
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });

    await settle(() => held[0]?.reject(domainError('HEALTH_SCORE_TRY_AGAIN')));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Scoring… 1 of 3');
    });
  });

  it('carries on with the rest when run again', async () => {
    const { calls, held } = holdScores();
    setDue(due(5));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(calls).toHaveLength(2);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await settle(() => held[0]?.resolve(outcome()));
    await settle(() => held[1]?.resolve(outcome()));

    // What the server says is still due.
    setDue({
      recipes: [3, 4, 5].map((recipeId) => ({
        recipeId,
        reason: 'not_scored',
      })),
    });
    await startRun();

    await waitFor(() => {
      expect(calls).toEqual([1, 2, 3, 4]);
    });
  });

  it('leaves alone a recipe the automatic queue is scoring', async () => {
    const { calls, held } = holdScores();
    render(<Settings />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Rescore recipe 2' }),
    );
    await waitFor(() => {
      expect(calls).toEqual([2]);
    });

    await startRun();
    await waitFor(() => {
      expect(calls).toEqual([2, 1]);
    });
    await pause();
    await settle(() => held[1]?.resolve(outcome()));
    await waitFor(() => {
      expect(calls).toEqual([2, 1, 3]);
    });
    await settle(() => held[2]?.resolve(outcome()));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Scored 2 recipes. 1 skipped',
      );
    });
  });

  it('says when the run couldn’t start', async () => {
    dueFetchMock.mockRejectedValue(new TRPCClientError('Failed to fetch'));
    render(<Settings />);
    await startRun();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'The run didn’t start. Try again.',
      );
    });
    expect(scoreMock).not.toHaveBeenCalled();
  });
});
