import { describe, expect, it } from 'vitest';

import { modelDisplayName } from './model-name.ts';

describe('modelDisplayName', () => {
  it.each([
    ['claude-opus-5-5', 'Claude Opus 5.5'],
    ['claude-sonnet-5', 'Claude Sonnet 5'],
    ['claude-opus-4-5-20251101', 'Claude Opus 4.5'],
    ['claude-sonnet-4-20250514', 'Claude Sonnet 4'],
  ])('names %s', (id, name) => {
    expect(modelDisplayName(id)).toBe(name);
  });

  it.each(['fake', 'gpt-5', 'claude-opus-5-5-preview'])(
    'shows an id it does not recognise as it is: %s',
    (id) => {
      expect(modelDisplayName(id)).toBe(id);
    },
  );
});
