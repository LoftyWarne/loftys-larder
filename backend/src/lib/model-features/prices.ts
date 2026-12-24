// Anthropic's list prices in US dollars per million tokens, kept by hand from
// platform.claude.com/docs/en/about-claude/pricing, read 2026-12-24. A cost is
// worked out once, when a call is recorded, so changing a price here never
// alters an old row (DEC-119).
//
// Holds the models the features are set to, the ones they may be switched to,
// and every model a refusal fallback can answer with. Nothing uses prompt
// caching, so there are no cache prices.
const USD_PER_MILLION_TOKENS: ReadonlyMap<
  string,
  { input: number; output: number }
> = new Map([
  ['claude-opus-5-6', { input: 4, output: 20 }],
  ['claude-opus-5-5', { input: 4, output: 20 }],
  ['claude-opus-5', { input: 5, output: 25 }],
  ['claude-opus-4-8', { input: 5, output: 25 }],
  ['claude-sonnet-5-6', { input: 2, output: 10 }],
  ['claude-sonnet-5-5', { input: 2, output: 10 }],
  ['claude-sonnet-5', { input: 2, output: 10 }],
]);

export function hasPrice(model: string): boolean {
  return USD_PER_MILLION_TOKENS.has(model);
}

// To the `numeric(10,6)` string the table takes. Null without tokens, or for
// a model with no listed price.
export function estimateUsd(
  model: string,
  inputTokens: number | null,
  outputTokens: number | null,
): string | null {
  const price = USD_PER_MILLION_TOKENS.get(model);
  if (!price || inputTokens === null || outputTokens === null) return null;
  const usd =
    (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  return usd.toFixed(6);
}
