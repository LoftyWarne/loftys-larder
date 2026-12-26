import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { matchRouteMock } = vi.hoisted(() => ({
  matchRouteMock: vi.fn(),
}));

vi.mock('@/lib/auth-client.ts', () => ({
  authClient: {
    getSession: vi.fn(),
  },
}));

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    // Replace Link with a plain anchor so the layout can render outside a
    // Router context. We don't need active-state behaviour for these tests.
    Link: ({
      to,
      children,
      ...rest
    }: {
      to: string;
      children: React.ReactNode;
      activeProps?: unknown;
      inactiveProps?: unknown;
      [key: string]: unknown;
    }) => {
      // Drop activeProps/inactiveProps so they don't end up as DOM
      // attributes.
      delete rest.activeProps;
      delete rest.inactiveProps;
      return (
        <a href={to} {...(rest as Record<string, unknown>)}>
          {children}
        </a>
      );
    },
    Outlet: () => <div data-testid="outlet" />,
    useMatchRoute: () => matchRouteMock,
  };
});

vi.mock('@/components/offline-queue-sync-provider.tsx', () => ({
  OfflineQueueSyncProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="offline-queue-sync-provider">{children}</div>
  ),
}));

vi.mock('@/components/health-scoring-provider.tsx', () => ({
  HealthScoringProvider: ({
    isOnSettings,
    children,
  }: {
    isOnSettings: boolean;
    children: React.ReactNode;
  }) => (
    <div
      data-testid="health-scoring-provider"
      data-on-settings={String(isOnSettings)}
    >
      {children}
    </div>
  ),
}));

import { authClient } from '@/lib/auth-client.ts';
import { AuthedLayout, authedBeforeLoad } from './authed-layout.tsx';

const getSessionMock = authClient.getSession as unknown as ReturnType<
  typeof vi.fn
>;

const noop = (): void => undefined;
function mockIsLargeViewport(isLarge: boolean): void {
  window.matchMedia = (query: string): MediaQueryList => {
    const mql: Partial<MediaQueryList> = {
      matches: query === '(min-width: 64rem)' ? isLarge : false,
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
  getSessionMock.mockReset();
  matchRouteMock.mockReset();
  matchRouteMock.mockReturnValue(false);
});

describe('authedBeforeLoad', () => {
  it('throws a redirect to /sign-in when there is no session', async () => {
    getSessionMock.mockResolvedValue({ data: null });
    await expect(authedBeforeLoad()).rejects.toMatchObject({
      options: { to: '/sign-in' },
    });
  });

  it('does nothing when a session with a name is present', async () => {
    getSessionMock.mockResolvedValue({
      data: { user: { id: 'u1', name: 'Ada' } },
    });
    await expect(authedBeforeLoad()).resolves.toBeUndefined();
  });

  it('redirects to /welcome when the user has not set a name', async () => {
    getSessionMock.mockResolvedValue({
      data: { user: { id: 'u1', name: '' } },
    });
    await expect(authedBeforeLoad()).rejects.toMatchObject({
      options: { to: '/welcome' },
    });
  });

  it('treats a whitespace-only name as unset', async () => {
    getSessionMock.mockResolvedValue({
      data: { user: { id: 'u1', name: '   ' } },
    });
    await expect(authedBeforeLoad()).rejects.toMatchObject({
      options: { to: '/welcome' },
    });
  });
});

describe('AuthedLayout', () => {
  it.each([true, false])(
    'holds health scoring above the shell (large viewport: %s)',
    (isLarge) => {
      mockIsLargeViewport(isLarge);
      render(<AuthedLayout />);
      expect(screen.getByTestId('health-scoring-provider')).toContainElement(
        screen.getByTestId('outlet'),
      );
    },
  );

  it.each(['/settings', '/recipes'])(
    'tells health scoring whether this is Settings (%s)',
    (path) => {
      mockIsLargeViewport(false);
      matchRouteMock.mockImplementation(({ to }: { to: string }) =>
        to === path ? {} : false,
      );
      render(<AuthedLayout />);
      expect(screen.getByTestId('health-scoring-provider')).toHaveAttribute(
        'data-on-settings',
        String(path === '/settings'),
      );
    },
  );

  // Cook mode has no shell, and ticks must still sync from it.
  it.each([true, false])(
    'syncs queued ticks from every screen (cook mode: %s)',
    (isCookMode) => {
      mockIsLargeViewport(false);
      matchRouteMock.mockReturnValue(isCookMode ? {} : false);
      render(<AuthedLayout />);
      expect(
        screen.getByTestId('offline-queue-sync-provider'),
      ).toContainElement(screen.getByTestId('outlet'));
    },
  );

  it('renders the top-row nav with all seven destinations at lg+', () => {
    mockIsLargeViewport(true);
    render(<AuthedLayout />);

    // Bottom tab bar is absent on the desktop shape.
    expect(
      screen.queryByRole('navigation', { name: /primary/i }),
    ).not.toBeInTheDocument();

    // All seven destinations are present as plain text links.
    for (const label of [
      'Home',
      'Recipes',
      'Plans',
      'Shopping list',
      'Storage',
      'Ingredients',
      'Settings',
    ]) {
      expect(
        screen.getByRole('link', { name: new RegExp(`^${label}$`, 'i') }),
      ).toBeInTheDocument();
    }
  });

  it('renders a header + bottom tab bar with four primary destinations on phone', () => {
    mockIsLargeViewport(false);
    render(<AuthedLayout />);

    // App title links Home; Settings is a gear icon-only link.
    expect(
      screen.getByRole('link', { name: /lofty's larder/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /^settings$/i }),
    ).toBeInTheDocument();

    // Bottom nav with four primary tabs.
    const bottomNav = screen.getByRole('navigation', { name: /primary/i });
    expect(bottomNav).toBeInTheDocument();
    for (const label of ['Plans', 'Shopping list', 'Recipes', 'Storage']) {
      // The label appears in the tab bar; bottom nav contains it.
      expect(
        bottomNav.querySelector(`a[href="/${labelToPath(label)}"]`),
      ).not.toBeNull();
    }
    expect(bottomNav.querySelectorAll('a')).toHaveLength(4);
    // Storage takes Ingredients' place on phones (DEC-118).
    expect(bottomNav.querySelector('a[href="/ingredients"]')).toBeNull();
  });
});

describe('AuthedLayout in cook mode', () => {
  it.each([true, false])(
    'renders the page without the app shell (large viewport: %s)',
    (isLarge) => {
      mockIsLargeViewport(isLarge);
      matchRouteMock.mockImplementation(({ to }: { to: string }) =>
        to === '/recipes/$recipeId/cook' ? { recipeId: '7' } : false,
      );
      render(<AuthedLayout />);

      expect(screen.getByTestId('health-scoring-provider')).toContainElement(
        screen.getByTestId('outlet'),
      );
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: /lofty's larder/i }),
      ).not.toBeInTheDocument();
    },
  );
});

function labelToPath(label: string): string {
  switch (label) {
    case 'Plans':
      return 'plans';
    case 'Shopping list':
      return 'shopping';
    case 'Recipes':
      return 'recipes';
    case 'Storage':
      return 'storage';
    default:
      throw new Error(`unknown label: ${label}`);
  }
}
