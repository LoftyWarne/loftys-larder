import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { appRouter } from '../src/trpc/router.ts';

// Zod checks every entry of a list and reports each bad one, so a list with
// no maximum lets one request use all the server's memory.

function uncappedLists(node: unknown, path: string): string[] {
  if (typeof node !== 'object' || node === null) return [];
  const own =
    'type' in node && node.type === 'array' && !('maxItems' in node)
      ? [path]
      : [];
  return [
    ...own,
    ...Object.entries(node).flatMap(([key, child]) =>
      uncappedLists(child, `${path}.${key}`),
    ),
  ];
}

function inputSchemas(): [string, z.ZodType[]][] {
  return Object.entries(appRouter._def.procedures).map(([name, procedure]) => [
    name,
    (procedure as unknown as { _def: { inputs: z.ZodType[] } })._def.inputs,
  ]);
}

describe('request limits', () => {
  it('finds a list with no maximum length', () => {
    const schema = z.object({ rows: z.array(z.string()) });
    expect(uncappedLists(z.toJSONSchema(schema), 'probe')).toEqual([
      'probe.properties.rows',
    ]);
  });

  it('caps every list a procedure accepts', () => {
    const schemas = inputSchemas();
    expect(schemas.some(([, inputs]) => inputs.length > 0)).toBe(true);
    expect(
      schemas.flatMap(([name, inputs]) =>
        inputs.flatMap((input) =>
          uncappedLists(
            z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }),
            name,
          ),
        ),
      ),
    ).toEqual([]);
  });
});
