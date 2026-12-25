import * as Sentry from '@sentry/node';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import { scrubPii } from '../../../shared/src/index.ts';
import type { Config } from '../config.ts';
import type { ConnectionErrorContext } from '../db/index.ts';

// Backend Sentry wiring (DEC-76 / FEAT-45). Init is best-effort: a missing
// DSN no-ops the SDK without aborting boot — Sentry is observability, not
// a critical path (DEC-75's "fail fast" applied to Axiom because it's the
// only structured-log destination; Sentry has no equivalent role).

export interface InitSentryOptions {
  // Injectable for tests so we can assert init was called without touching
  // the real SDK; defaults to the imported `Sentry.init`.
  init?: typeof Sentry.init;
  // Optional logger to surface the no-op-warning in prod without reaching
  // for `console.log` (FEAT-03 / AGENTS.md trap).
  logger?: Pick<FastifyBaseLogger, 'warn'>;
}

export function initSentry(
  config: Config,
  options: InitSentryOptions = {},
): boolean {
  if (!config.SENTRY_DSN) {
    if (config.NODE_ENV === 'production') {
      options.logger?.warn(
        'SENTRY_DSN unset in production — error tracking disabled.',
      );
    }
    return false;
  }
  const init = options.init ?? Sentry.init;
  init({
    dsn: config.SENTRY_DSN,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    tracesSampleRate: config.SENTRY_TRACES_SAMPLE_RATE,
    // The rate alone gives way to a caller's `sentry-trace` header. A sampler
    // doesn't, so only the config decides what is traced.
    tracesSampler: () => config.SENTRY_TRACES_SAMPLE_RATE,
    // Keeps Sentry's trace headers off requests to other people's sites, such
    // as the recipe pages an import fetches.
    tracePropagationTargets: [],
    // Session replay isn't a Node SDK feature; the disable is structurally
    // true server-side. Re-asserted in the frontend init (DEC-76).
    //
    // RequestData would attach each request's cookies (the session token), body
    // and URL. The reqId tag leads to the request in Axiom instead.
    integrations: (defaults) =>
      defaults.filter((integration) => integration.name !== 'RequestData'),
    beforeSend: (event) => scrubPii(event),
    beforeBreadcrumb: (breadcrumb) => scrubPii(breadcrumb),
  });
  return true;
}

export interface RegisterSentryHooksOptions {
  // Injectable for tests: the per-request reqId tag setter and the Fastify
  // error handler integration are both swappable so the hook can be asserted
  // without booting the real SDK.
  getIsolationScope?: typeof Sentry.getIsolationScope;
  setupFastifyErrorHandler?: typeof Sentry.setupFastifyErrorHandler;
}

export function registerSentryHooks(
  app: FastifyInstance,
  options: RegisterSentryHooksOptions = {},
): void {
  const getIsolationScope =
    options.getIsolationScope ?? Sentry.getIsolationScope;
  const setupFastifyErrorHandler =
    options.setupFastifyErrorHandler ?? Sentry.setupFastifyErrorHandler;

  // Sentry's HTTP integration (loaded by default in `Sentry.init`) creates a
  // per-request isolation scope via OpenTelemetry context before Fastify's
  // lifecycle starts; `onRequest` is the earliest Fastify hook, so the
  // request-bound scope already exists by the time we tag it.
  app.addHook('onRequest', (req, _reply, done) => {
    getIsolationScope().setTag('reqId', req.id);
    done();
  });

  setupFastifyErrorHandler(app, {
    shouldHandleError: shouldReportFastifyError,
  });
}

// Sentry's default filter reads `reply.statusCode`, but Fastify runs `onError`
// hooks before it applies the error's status — so every pre-handler 4xx (an
// empty or malformed JSON body, an oversized payload) still reads 200 and gets
// reported. The error's own status is the reliable signal; an error without
// one is an unexpected throw and counts as a 500.
export function shouldReportFastifyError(error: Error): boolean {
  const statusCode =
    'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : 500;
  return statusCode >= 500;
}

// tRPC catches procedure errors itself and never lets them reach Fastify's
// error handler (where `setupFastifyErrorHandler` hooks Sentry), so the tRPC
// `onError` callback has to forward them explicitly. Only server-fault errors
// (HTTP >= 500) belong in Sentry: expected 4xx client errors — validation,
// auth, not-found — would otherwise be routine noise that trips the
// >5-errors/5-min alert (DEC-78).
export function shouldReportToSentry(error: TRPCError): boolean {
  return getHTTPStatusCodeFromError(error) >= 500;
}

// The reqId `registerSentryHooks` tags on the request's isolation scope, read
// back so the database layer can say which request held a connection.
export function currentSentryReqId(
  getIsolationScope: typeof Sentry.getIsolationScope = Sentry.getIsolationScope,
): string | undefined {
  const reqId = getIsolationScope().getScopeData().tags.reqId;
  return typeof reqId === 'string' ? reqId : undefined;
}

// A dropped Postgres connection no longer crashes the process, so this
// warning is what makes it visible in Sentry. reqId is always set because the
// socket callback can run in the scope of whichever request opened the
// connection, and an inherited tag would name the wrong request.
export function reportPostgresConnectionError(
  err: Error,
  context: ConnectionErrorContext,
  capture: typeof Sentry.captureException = Sentry.captureException,
): void {
  capture(err, {
    level: 'warning',
    tags: {
      source: 'postgres-pool',
      pgConnectionState: context.state,
      reqId: context.reqId ?? 'none',
    },
    extra: {
      totalCount: context.totalCount,
      idleCount: context.idleCount,
      waitingCount: context.waitingCount,
    },
  });
}

export { captureException } from '@sentry/node';
