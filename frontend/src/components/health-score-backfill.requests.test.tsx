import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTRPCClient, trpc } from '@/lib/trpc.ts';

import { HealthScoreBackfill } from './health-score-backfill.tsx';
import { HealthScoringProvider } from './health-scoring-provider.tsx';

// The run through the real tRPC link, which decides what shares a request.

function reply(data: unknown): Response {
  return new Response(JSON.stringify([{ result: { data } }]), {
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HealthScoreBackfill’s requests', () => {
  it('sends the two calls in flight as two requests, not one batch', async () => {
    const scoreUrls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      if (url.includes('healthScores.due')) {
        return Promise.resolve(
          reply({
            recipes: [1, 2, 3].map((recipeId) => ({
              recipeId,
              reason: 'not_scored',
            })),
          }),
        );
      }
      scoreUrls.push(url);
      // Never answered, so both stay in flight.
      return new Promise<Response>(() => undefined);
    });

    const queryClient = new QueryClient();
    render(
      <trpc.Provider
        client={createTRPCClient({ onUnauthorized: () => undefined })}
        queryClient={queryClient}
      >
        <QueryClientProvider client={queryClient}>
          <HealthScoringProvider isOnSettings>
            <HealthScoreBackfill />
          </HealthScoringProvider>
        </QueryClientProvider>
      </trpc.Provider>,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Score them' }),
    );

    await waitFor(() => {
      expect(scoreUrls).toHaveLength(2);
    });
    expect(scoreUrls).toEqual([
      '/api/trpc/healthScores.score?batch=1',
      '/api/trpc/healthScores.score?batch=1',
    ]);
  });
});
