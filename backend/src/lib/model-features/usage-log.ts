import type { FastifyBaseLogger } from 'fastify';

import { CURRENT_HOUSEHOLD_ID } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import { modelUsage } from '../../db/schema/model-usage.ts';
import { captureException } from '../../plugins/sentry.ts';
import { estimateUsd, hasPrice } from './prices.ts';

// One metadata-only line per model call, for every model feature, and the
// same facts as a `model_usage` row (DEC-104, DEC-119, cross-cutting #22).
// Prompt content and model output never go in either. The line's `reqId`
// comes from the request logger's bindings (DEC-77).

export interface UsageLogDeps {
  db: Db;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  reqId: string;
}

export interface ModelUsage {
  feature: string;
  adapter: string;
  // The model that answered, or the one asked for when no reply came back.
  model: string;
  requestedModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  // What the call came to: a feature outcome or a domain error code.
  outcome: string;
}

export type ModelUsageDetails = Record<
  string,
  string | number | boolean | null
>;

// Await it outside any transaction, and before a `throw`. It never rejects.
export async function logModelUsage(
  deps: UsageLogDeps,
  { requestedModel, ...usage }: ModelUsage,
  details: ModelUsageDetails = {},
  capture: typeof captureException = captureException,
): Promise<void> {
  const allDetails: ModelUsageDetails = {
    ...details,
    ...(requestedModel === usage.model ? {} : { requestedModel }),
  };
  deps.log.info({ modelUsage: { ...allDetails, ...usage } }, 'model call');
  // The `fake` adapter costs nothing, so it has no price to miss.
  if (usage.adapter !== 'fake' && !hasPrice(usage.model)) {
    deps.log.warn(
      { model: usage.model, feature: usage.feature },
      'No listed price for this model, so its cost is not recorded',
    );
  }
  // The provider's message stays in the logs, which are deleted after 30 days.
  const rowDetails = Object.fromEntries(
    Object.entries(allDetails).filter(([key]) => key !== 'providerMessage'),
  );
  await saveRow(
    deps,
    {
      ...usage,
      kind: 'call',
      estimatedUsd: estimateUsd(
        usage.model,
        usage.inputTokens,
        usage.outputTokens,
      ),
      details: rowDetails,
    },
    capture,
  );
}

// A model feature's step that isn't a model call, such as applying a Plan
// Proposal. Metadata only, like the line above.
export interface ModelFeatureEvent {
  feature: string;
  event: string;
  // What produced the result the cook acted on, where that's known.
  adapter?: string;
  model?: string;
}

export type ModelFeatureEventDetails = Record<string, unknown>;

// Await it after the cook's own change has committed. It never rejects.
export async function logModelFeatureEvent(
  deps: UsageLogDeps,
  event: ModelFeatureEvent,
  details: ModelFeatureEventDetails = {},
  capture: typeof captureException = captureException,
): Promise<void> {
  deps.log.info(
    { modelFeatureEvent: { ...details, ...event } },
    'model feature',
  );
  await saveRow(
    deps,
    {
      kind: 'event',
      feature: event.feature,
      outcome: event.event,
      adapter: event.adapter ?? null,
      model: event.model ?? null,
      details,
    },
    capture,
  );
}

type UsageRow = Omit<
  typeof modelUsage.$inferInsert,
  'householdId' | 'requestId'
>;

// Best effort (DEC-119): a row that can't be saved never fails what the cook
// was doing, but it reaches Sentry, so a gap is noticed.
async function saveRow(
  { db, log, reqId }: UsageLogDeps,
  row: UsageRow,
  capture: typeof captureException,
): Promise<void> {
  try {
    await db.insert(modelUsage).values({
      ...row,
      householdId: CURRENT_HOUSEHOLD_ID,
      requestId: reqId,
    });
  } catch (err) {
    log.error({ err, feature: row.feature }, 'Model usage row not saved');
    capture(err, { tags: { source: 'model-usage', feature: row.feature } });
  }
}
