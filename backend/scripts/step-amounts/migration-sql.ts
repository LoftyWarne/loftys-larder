export interface ReviewedRewrite {
  id: number;
  before: string;
  after: string;
}

function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

// A row changes only if its text is still exactly what was reviewed, so the
// migration is a no-op on dev, e2e and test databases and on any step edited
// since the export.
export function stepAmountsMigrationSql(
  rewrites: readonly ReviewedRewrite[],
): string {
  if (rewrites.length === 0) throw new Error('no rewrites to apply');
  const rows = rewrites
    .map(
      (r) => `    (${String(r.id)}, ${literal(r.before)}, ${literal(r.after)})`,
    )
    .join(',\n');
  return `-- Data migration: remove ingredient amounts from method step text, which
-- doesn't scale with the portions cooked (DEC-98 amended). Each rewrite was
-- proposed offline and reviewed; a row changes only if its text is still
-- exactly what was reviewed. Edited method text makes a health score stale
-- (DEC-101), for the recipe and its variations.
WITH reviewed (id, before, after) AS (
  VALUES
${rows}
),
changed AS (
  UPDATE "recipe_method" AS m
    SET "instruction" = reviewed.after
    FROM reviewed
    WHERE m."id" = reviewed.id AND m."instruction" = reviewed.before
    RETURNING m."recipe_id"
)
UPDATE "recipe_health_scores"
  SET "is_stale" = true
  WHERE "recipe_id" IN (
    SELECT r."id" FROM "recipes" AS r
    WHERE r."id" IN (SELECT "recipe_id" FROM changed)
       OR r."base_recipe_id" IN (SELECT "recipe_id" FROM changed)
  );
`;
}
