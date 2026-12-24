import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { households } from './household.ts';

// `call`: a model was asked, or an import stopped before it could be.
// `event`: something a cook did with a model's result.
export const modelUsageKind = pgEnum('model_usage_kind', ['call', 'event']);

// What the model features cost and what cooks did with their results
// (DEC-119). Metadata only: names of fields, counts and ids, never recipe
// text and never who the cook was, so account deletion leaves it alone
// (DEC-29). Rows never change and are kept for good. Written only by
// `lib/model-features/usage-log.ts`, beside the log line each row mirrors.
export const modelUsage = pgTable(
  'model_usage',
  {
    id: integer().generatedAlwaysAsIdentity().primaryKey(),
    householdId: uuid()
      .notNull()
      .references(() => households.id, { onDelete: 'restrict' }),
    kind: modelUsageKind().notNull(),
    // Text rather than an enum, so a new feature needs no migration.
    feature: text().notNull(),
    outcome: text().notNull(),
    adapter: text(),
    model: text(),
    inputTokens: integer(),
    outputTokens: integer(),
    estimatedUsd: numeric({ precision: 10, scale: 6 }),
    latencyMs: integer(),
    // The log line's `reqId` (DEC-77). One request can make several calls.
    requestId: text().notNull(),
    details: jsonb().notNull(),
    createdAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    check(
      'model_usage_tokens_together',
      sql`(${table.inputTokens} IS NULL) = (${table.outputTokens} IS NULL)`,
    ),
    check(
      'model_usage_tokens_nonnegative',
      sql`${table.inputTokens} >= 0 AND ${table.outputTokens} >= 0`,
    ),
    check(
      'model_usage_cost_needs_tokens',
      sql`${table.estimatedUsd} IS NULL OR ${table.inputTokens} IS NOT NULL`,
    ),
    check(
      'model_usage_call_fields',
      sql`${table.kind} <> 'call' OR (${table.adapter} IS NOT NULL AND ${table.model} IS NOT NULL AND ${table.latencyMs} IS NOT NULL)`,
    ),
    check(
      'model_usage_event_fields',
      sql`${table.kind} <> 'event' OR (${table.inputTokens} IS NULL AND ${table.estimatedUsd} IS NULL AND ${table.latencyMs} IS NULL)`,
    ),
  ],
);
