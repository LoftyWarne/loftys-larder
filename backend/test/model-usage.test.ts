import { sql } from 'drizzle-orm';
import pino from 'pino';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { CURRENT_HOUSEHOLD_ID } from '../src/config.ts';
import type { Db } from '../src/db/index.ts';
import { households } from '../src/db/schema/household.ts';
import { modelUsage } from '../src/db/schema/model-usage.ts';
import { estimateUsd } from '../src/lib/model-features/prices.ts';
import {
  logModelFeatureEvent,
  logModelUsage,
  type ModelUsage,
} from '../src/lib/model-features/usage-log.ts';
import { usageRows, withoutUsageTable } from './helpers/model-usage.ts';
import {
  startTestDb,
  stopTestDb,
  TESTCONTAINER_BOOT_MS,
  type TestDb,
} from './helpers/test-db.ts';

const CALL: ModelUsage = {
  feature: 'recipe-import',
  adapter: 'anthropic',
  model: 'claude-opus-5-5',
  requestedModel: 'claude-opus-5-5',
  inputTokens: 16_050,
  outputTokens: 4_163,
  latencyMs: 32_549,
  outcome: 'draft',
};

describe('estimateUsd', () => {
  it('prices input and output tokens per million', () => {
    // 16,050 at $4 and 4,163 at $20 per million.
    expect(estimateUsd('claude-opus-5-5', 16_050, 4_163)).toBe('0.147460');
    expect(estimateUsd('claude-sonnet-5-6', 1_000_000, 1_000_000)).toBe(
      '12.000000',
    );
  });

  it('gives no cost for an unlisted model or a call without tokens', () => {
    expect(estimateUsd('claude-unlisted', 10, 10)).toBeNull();
    expect(estimateUsd('claude-opus-5-5', null, null)).toBeNull();
  });
});

describe('model usage rows', () => {
  let testDb: TestDb | undefined;
  let db!: Db;

  beforeAll(async () => {
    testDb = await startTestDb({ poolMax: 2 });
    db = testDb.db;
  }, TESTCONTAINER_BOOT_MS);

  afterAll(async () => {
    await stopTestDb(testDb);
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate table ${households} restart identity cascade`,
    );
    await db
      .insert(households)
      .values({ id: CURRENT_HOUSEHOLD_ID, name: "Lofty's Larder" });
  });

  function setup() {
    const lines: string[] = [];
    const log = pino(
      { level: 'info' },
      { write: (line) => lines.push(line) },
    ).child({ reqId: 'req-usage-1' });
    return {
      deps: { db, log, reqId: 'req-usage-1' },
      entries: () =>
        lines.map((line) => JSON.parse(line) as Record<string, unknown>),
      capture: vi.fn<(error: unknown) => string>(() => 'event-id'),
    };
  }

  it('saves the line it logs, with an estimated cost', async () => {
    const { deps, entries } = setup();
    await logModelUsage(deps, CALL, { inputKind: 'images', imageCount: 1 });

    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({
      msg: 'model call',
      reqId: 'req-usage-1',
      modelUsage: { inputKind: 'images', imageCount: 1, outcome: 'draft' },
    });
    const [row] = await usageRows(db);
    expect(row).toMatchObject({
      householdId: CURRENT_HOUSEHOLD_ID,
      kind: 'call',
      feature: 'recipe-import',
      outcome: 'draft',
      adapter: 'anthropic',
      model: 'claude-opus-5-5',
      inputTokens: 16_050,
      outputTokens: 4_163,
      estimatedUsd: '0.147460',
      latencyMs: 32_549,
      requestId: 'req-usage-1',
      details: { inputKind: 'images', imageCount: 1 },
    });
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it('saves an unlisted model with no cost, and warns naming it', async () => {
    const { deps, entries } = setup();
    await logModelUsage(deps, { ...CALL, model: 'claude-unlisted' });

    const [row] = await usageRows(db);
    expect(row).toMatchObject({
      model: 'claude-unlisted',
      inputTokens: 16_050,
      estimatedUsd: null,
    });
    expect(entries()).toContainEqual(
      expect.objectContaining({ level: 40, model: 'claude-unlisted' }),
    );
  });

  it('saves a call without tokens with no cost and no warning', async () => {
    const { deps, entries } = setup();
    await logModelUsage(deps, {
      ...CALL,
      inputTokens: null,
      outputTokens: null,
      outcome: 'IMPORT_TRY_AGAIN',
    });
    const [row] = await usageRows(db);
    expect(row).toMatchObject({
      outcome: 'IMPORT_TRY_AGAIN',
      inputTokens: null,
      outputTokens: null,
      estimatedUsd: null,
    });
    expect(entries()).toHaveLength(1);
  });

  it('names the model asked for only when another answered', async () => {
    const { deps } = setup();
    await logModelUsage(deps, { ...CALL, model: 'claude-opus-4-8' });
    await logModelUsage(deps, CALL);

    const [fellBack, direct] = await usageRows(db);
    expect(fellBack).toMatchObject({
      model: 'claude-opus-4-8',
      // At the answering model's $5 and $25.
      estimatedUsd: '0.184325',
      details: { requestedModel: 'claude-opus-5-5' },
    });
    expect(direct?.details).toEqual({});
  });

  it("logs the provider's message but never saves it", async () => {
    const { deps, entries } = setup();
    await logModelUsage(deps, CALL, {
      providerStatus: 400,
      providerMessage: 'schema refused',
    });
    expect(entries()[0]).toMatchObject({
      modelUsage: { providerMessage: 'schema refused' },
    });
    const [row] = await usageRows(db);
    expect(row?.details).toEqual({ providerStatus: 400 });
  });

  it('carries on when a row cannot be saved, logging and reporting it', async () => {
    const { deps, entries, capture } = setup();
    await withoutUsageTable(db, async () => {
      await logModelUsage(deps, CALL, {}, capture);
      await logModelFeatureEvent(
        deps,
        { feature: 'meal-plan', event: 'applied' },
        {},
        capture,
      );
    });
    expect(await usageRows(db)).toHaveLength(0);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(
      entries().filter((entry) => entry.msg === 'Model usage row not saved'),
    ).toHaveLength(2);
    // The usual lines are still written.
    expect(entries().some((entry) => 'modelUsage' in entry)).toBe(true);
    expect(entries().some((entry) => 'modelFeatureEvent' in entry)).toBe(true);
  });

  describe('what the table refuses', () => {
    const call = {
      householdId: CURRENT_HOUSEHOLD_ID,
      kind: 'call',
      feature: 'recipe-import',
      outcome: 'draft',
      adapter: 'anthropic',
      model: 'claude-opus-5-5',
      latencyMs: 10,
      requestId: 'req',
      details: {},
    } as const;
    const event = {
      householdId: CURRENT_HOUSEHOLD_ID,
      kind: 'event',
      feature: 'recipe-import',
      outcome: 'created',
      requestId: 'req',
      details: {},
    } as const;

    const refused: [string, typeof modelUsage.$inferInsert, string][] = [
      [
        'input tokens alone',
        { ...call, inputTokens: 1 },
        'model_usage_tokens_together',
      ],
      [
        'negative tokens',
        { ...call, inputTokens: 1, outputTokens: -1 },
        'model_usage_tokens_nonnegative',
      ],
      [
        'a cost without tokens',
        { ...call, estimatedUsd: '1' },
        'model_usage_cost_needs_tokens',
      ],
      [
        'a call without an adapter',
        { ...call, adapter: null },
        'model_usage_call_fields',
      ],
      [
        'a call without a model',
        { ...call, model: null },
        'model_usage_call_fields',
      ],
      [
        'a call without a latency',
        { ...call, latencyMs: null },
        'model_usage_call_fields',
      ],
      [
        'an event with tokens',
        { ...event, inputTokens: 1, outputTokens: 1 },
        'model_usage_event_fields',
      ],
      [
        'an event with a latency',
        { ...event, latencyMs: 1 },
        'model_usage_event_fields',
      ],
    ];

    it.each(refused)('%s', async (_name, row, constraint) => {
      await expect(db.insert(modelUsage).values(row)).rejects.toMatchObject({
        cause: { constraint },
      });
    });

    it('but takes a bare call and a bare event', async () => {
      await db.insert(modelUsage).values([call, event]);
      expect(await usageRows(db)).toHaveLength(2);
    });
  });
});
