import { describe, expect, it, vi } from 'vitest';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { TRPCError } from '@trpc/server';
import * as Sentry from '@sentry/node';
import {
  currentSentryReqId,
  initSentry,
  registerSentryHooks,
  reportPostgresConnectionError,
  shouldReportFastifyError,
  shouldReportToSentry,
} from '../src/plugins/sentry.ts';
import type { Config } from '../src/config.ts';

const authEnv = {
  BETTER_AUTH_SECRET: 'test-secret-thirty-two-characters-long!',
  BETTER_AUTH_URL: 'http://localhost:3000',
  RESEND_API_KEY: 're_test_key',
  MAGIC_LINK_FROM: 'magic@loftys-larder.co.uk',
  MAGIC_LINK_TRUSTED_ORIGIN: 'http://localhost:5173',
  MAGIC_LINK_ALLOWED_EMAILS: ['allowed@example.com'] as string[],
  CLOUDINARY_CLOUD_NAME: 'test-cloud',
  CLOUDINARY_API_KEY: 'test-key',
  CLOUDINARY_API_SECRET: 'test-secret',
} as const;

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: 0,
    LOG_LEVEL: 'silent',
    ALLOWED_ORIGIN: 'http://localhost:5173',
    DATABASE_URL: 'postgres://lofty:lofty@localhost:5433/lofty_dev',
    AXIOM_ENDPOINT: 'https://api.axiom.co',
    SENTRY_TRACES_SAMPLE_RATE: 0,
    RECIPE_IMPORT_ADAPTER: 'fake',
    RECIPE_IMPORT_MODEL: 'claude-opus-5-5',
    RECIPE_IMPORT_EFFORT: 'medium',
    HEALTH_SCORE_ADAPTER: 'fake',
    HEALTH_SCORE_MODEL: 'claude-opus-5-5',
    HEALTH_SCORE_EFFORT: 'low',
    HEALTH_SCORE_SINCE: '2026-10-07',
    MEAL_PLAN_ADAPTER: 'fake',
    MEAL_PLAN_MODEL: 'claude-opus-5-5',
    MEAL_PLAN_EFFORT: 'medium',
    ...authEnv,
    ...overrides,
  };
}

describe('initSentry', () => {
  it('is a no-op when SENTRY_DSN is unset', () => {
    const init = vi.fn();
    const result = initSentry(makeConfig({ SENTRY_DSN: undefined }), { init });
    expect(result).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it('warns via the supplied logger when the DSN is missing in production', () => {
    const init = vi.fn();
    const warn = vi.fn();
    const result = initSentry(
      makeConfig({
        NODE_ENV: 'production',
        ALLOWED_ORIGIN: undefined,
        SENTRY_DSN: undefined,
        AXIOM_TOKEN: 'token',
        AXIOM_DATASET: 'dataset',
      }),
      { init, logger: { warn } },
    );
    expect(result).toBe(false);
    expect(init).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not warn when the DSN is missing in development', () => {
    const init = vi.fn();
    const warn = vi.fn();
    initSentry(makeConfig({ SENTRY_DSN: undefined }), {
      init,
      logger: { warn },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('initialises with DSN, beforeSend, and traces sampling at the configured rate', () => {
    const init = vi.fn();
    const result = initSentry(
      makeConfig({
        SENTRY_DSN: 'https://public@sentry.example/1',
        SENTRY_ENVIRONMENT: 'staging',
        SENTRY_TRACES_SAMPLE_RATE: 0.25,
      }),
      { init },
    );
    expect(result).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
    const firstInitCall = init.mock.calls[0];
    if (!firstInitCall) throw new Error('Sentry.init was not invoked');
    const options = firstInitCall[0] as {
      dsn: string;
      environment: string;
      tracesSampleRate: number;
      beforeSend: (event: { extra: { email: string } }) => {
        extra: { email: string };
      };
    };
    expect(options.dsn).toBe('https://public@sentry.example/1');
    expect(options.environment).toBe('staging');
    expect(options.tracesSampleRate).toBe(0.25);
    // beforeSend must run scrubPii — assert by feeding an event with an
    // email and confirming it's redacted in the returned event.
    const scrubbed = options.beforeSend({ extra: { email: 'a@b.com' } });
    expect(scrubbed.extra.email).toBe('[redacted]');
  });

  it('leaves request details out of events and off outgoing requests', () => {
    const init = vi.fn<typeof Sentry.init>();
    initSentry(makeConfig({ SENTRY_DSN: 'https://public@sentry.example/1' }), {
      init,
    });
    const options = init.mock.calls[0]?.[0];
    if (typeof options?.integrations !== 'function') {
      throw new Error('expected an integrations filter');
    }
    const defaults = Sentry.getDefaultIntegrations({});
    const names = defaults.map((integration) => integration.name);
    // Fails if Sentry renames it, which would let the filter miss it.
    expect(names).toContain('RequestData');
    expect(
      options.integrations(defaults).map((integration) => integration.name),
    ).toEqual(names.filter((name) => name !== 'RequestData'));
    expect(options.tracePropagationTargets).toEqual([]);
  });

  it('sends no trace when a caller’s header asks for one', async () => {
    const sent: string[] = [];
    const init = vi.fn<typeof Sentry.init>();
    initSentry(makeConfig({ SENTRY_DSN: 'https://public@sentry.example/1' }), {
      init,
    });
    const client = Sentry.init({
      ...init.mock.calls[0]?.[0],
      transport: (options) =>
        Sentry.createTransport(options, () => Promise.resolve({})),
      beforeSendTransaction: (event) => {
        sent.push(event.transaction ?? '');
        return null;
      },
    });
    try {
      Sentry.continueTrace(
        {
          sentryTrace: `${'a'.repeat(32)}-${'b'.repeat(16)}-1`,
          baggage: undefined,
        },
        () => {
          Sentry.startSpan({ name: 'forged' }, () => undefined);
        },
      );
      await Sentry.flush(1000);
      expect(sent).toEqual([]);
    } finally {
      await client?.close();
    }
  });

  it('defaults the environment to NODE_ENV when SENTRY_ENVIRONMENT is unset', () => {
    const init = vi.fn();
    initSentry(
      makeConfig({
        NODE_ENV: 'production',
        ALLOWED_ORIGIN: undefined,
        SENTRY_DSN: 'https://public@sentry.example/1',
        SENTRY_ENVIRONMENT: undefined,
        AXIOM_TOKEN: 'token',
        AXIOM_DATASET: 'dataset',
      }),
      { init },
    );
    const firstInitCall = init.mock.calls[0];
    if (!firstInitCall) throw new Error('Sentry.init was not invoked');
    const options = firstInitCall[0] as { environment: string };
    expect(options.environment).toBe('production');
  });
});

describe('registerSentryHooks', () => {
  it('tags the per-request isolation scope with reqId for each request', async () => {
    const captured: { reqId: string; scopeId: string }[] = [];
    let scopeCounter = 0;
    // Simulate an isolation scope per request by returning a fresh scope
    // each time the test app invokes getIsolationScope. The reqId tag goes
    // into the captured list so a follow-up request asserting a *different*
    // reqId proves the tag never leaks across scopes.
    const getIsolationScope = vi.fn(() => {
      const scopeId = `scope-${(++scopeCounter).toString()}`;
      return {
        setTag(key: string, value: string): void {
          if (key === 'reqId') captured.push({ reqId: value, scopeId });
        },
      };
    });
    const setupFastifyErrorHandler = vi.fn();

    const app = Fastify({ logger: false });
    app.get('/probe', (_req, reply) => {
      void reply.send({ ok: true });
    });
    registerSentryHooks(app, {
      getIsolationScope:
        getIsolationScope as unknown as typeof import('@sentry/node').getIsolationScope,
      setupFastifyErrorHandler:
        setupFastifyErrorHandler as unknown as typeof import('@sentry/node').setupFastifyErrorHandler,
    });

    const first = await app.inject({ method: 'GET', url: '/probe' });
    const second = await app.inject({ method: 'GET', url: '/probe' });
    await app.close();

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(setupFastifyErrorHandler).toHaveBeenCalledTimes(1);
    expect(captured).toHaveLength(2);
    const [firstCapture, secondCapture] = captured;
    if (!firstCapture || !secondCapture) {
      throw new Error('expected two captured tags');
    }
    expect(firstCapture.reqId).not.toBe(secondCapture.reqId);
    expect(firstCapture.scopeId).not.toBe(secondCapture.scopeId);
  });
});

describe('Fastify-level error reporting', () => {
  // Mirrors Sentry's real handler: an `onError` hook that captures when
  // `shouldHandleError` says so, falling back to Sentry's own default filter
  // when none is supplied. Running it on a real Fastify app keeps Fastify's
  // hook ordering — `onError` fires before the error's status is applied to
  // the reply — in the loop.
  async function buildProbeApp(): Promise<{
    app: FastifyInstance;
    captured: Error[];
  }> {
    const captured: Error[] = [];
    const sentryDefault = (
      _error: Error,
      _req: FastifyRequest,
      reply: FastifyReply,
    ): boolean => reply.statusCode >= 500 || reply.statusCode <= 299;
    const setupFastifyErrorHandler = (
      fastify: FastifyInstance,
      options?: {
        shouldHandleError?: (
          error: Error,
          req: FastifyRequest,
          reply: FastifyReply,
        ) => boolean;
      },
    ): void => {
      const shouldHandleError = options?.shouldHandleError ?? sentryDefault;
      fastify.addHook('onError', async (req, reply, error) => {
        if (shouldHandleError(error, req, reply)) captured.push(error);
        await Promise.resolve();
      });
    };
    const app = Fastify({ logger: false });
    registerSentryHooks(app, {
      getIsolationScope: (() => ({
        setTag: vi.fn(),
      })) as unknown as typeof import('@sentry/node').getIsolationScope,
      setupFastifyErrorHandler:
        setupFastifyErrorHandler as unknown as typeof import('@sentry/node').setupFastifyErrorHandler,
    });
    app.post('/probe', () => ({ ok: true }));
    app.get('/boom', () => {
      throw new Error('unexpected');
    });
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({}));
    await app.ready();
    return { app, captured };
  }

  it.each(['/', '/probe'])(
    'does not report an empty JSON body POSTed to %s',
    async (url) => {
      const { app, captured } = await buildProbeApp();
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: '',
      });
      await app.close();

      expect(res.statusCode).toBe(400);
      expect(captured).toHaveLength(0);
    },
  );

  it('reports an unexpected throw from a handler', async () => {
    const { app, captured } = await buildProbeApp();
    const res = await app.inject({ method: 'GET', url: '/boom' });
    await app.close();

    expect(res.statusCode).toBe(500);
    expect(captured).toHaveLength(1);
  });
});

describe('shouldReportFastifyError', () => {
  it('reports an error without a status code', () => {
    expect(shouldReportFastifyError(new Error('boom'))).toBe(true);
  });

  it('reports an error carrying a 5xx status', () => {
    expect(
      shouldReportFastifyError(Object.assign(new Error(), { statusCode: 503 })),
    ).toBe(true);
  });

  it.each([400, 404, 413, 415])('skips an error carrying %i', (statusCode) => {
    expect(
      shouldReportFastifyError(Object.assign(new Error(), { statusCode })),
    ).toBe(false);
  });
});

describe('shouldReportToSentry', () => {
  it('reports server-fault errors (HTTP >= 500)', () => {
    expect(
      shouldReportToSentry(new TRPCError({ code: 'INTERNAL_SERVER_ERROR' })),
    ).toBe(true);
  });

  it('reports a raw non-tRPC error wrapped as INTERNAL_SERVER_ERROR', () => {
    // tRPC wraps unrecognised throws into a 500 before onError sees them.
    expect(
      shouldReportToSentry(
        new TRPCError({ code: 'INTERNAL_SERVER_ERROR', cause: new Error() }),
      ),
    ).toBe(true);
  });

  it.each([
    'BAD_REQUEST',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_FOUND',
    'TOO_MANY_REQUESTS',
    'CLIENT_CLOSED_REQUEST',
  ] as const)('skips the client error %s (4xx)', (code) => {
    expect(shouldReportToSentry(new TRPCError({ code }))).toBe(false);
  });
});

describe('currentSentryReqId', () => {
  function scopeWithTags(tags: Record<string, unknown>) {
    return (() => ({
      getScopeData: () => ({ tags }),
    })) as unknown as typeof Sentry.getIsolationScope;
  }

  it('reads the reqId tagged on the current isolation scope', () => {
    expect(currentSentryReqId(scopeWithTags({ reqId: 'req-1' }))).toBe('req-1');
  });

  it('is undefined outside a tagged request', () => {
    expect(currentSentryReqId(scopeWithTags({}))).toBeUndefined();
  });
});

describe('reportPostgresConnectionError', () => {
  const counts = { totalCount: 2, idleCount: 1, waitingCount: 0 };

  it('reports a warning tagged with the request holding the connection', () => {
    const capture = vi.fn();
    const err = new Error('Connection terminated unexpectedly');
    reportPostgresConnectionError(
      err,
      { state: 'checkedOut', reqId: 'req-1', ...counts },
      capture,
    );
    expect(capture).toHaveBeenCalledWith(err, {
      level: 'warning',
      tags: {
        source: 'postgres-pool',
        pgConnectionState: 'checkedOut',
        reqId: 'req-1',
      },
      extra: counts,
    });
  });

  it('tags an idle connection with no request so a stale reqId cannot leak in', () => {
    const capture = vi.fn();
    reportPostgresConnectionError(
      new Error('terminating connection due to administrator command'),
      { state: 'idle', reqId: undefined, ...counts },
      capture,
    );
    expect(capture.mock.calls[0]?.[1]).toMatchObject({
      tags: { pgConnectionState: 'idle', reqId: 'none' },
    });
  });
});
