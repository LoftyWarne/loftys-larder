import type {
  CreateRecipeFromImportInput,
  RecipeImportProposal,
  RecipeImportProposalHeader,
} from '../../../../shared/src/index.ts';

// What the cook corrected in Import Review: the server's proposal against
// what "Create recipe" sent (DEC-119). Names of fields and counts only, never
// a value.

interface RowCounts {
  proposed: number;
  added: number;
  removed: number;
  changed: number;
}

interface IngredientCounts extends RowCounts {
  changedIngredient: number;
  changedQuantity: number;
  changedPrep: number;
  changedOptional: number;
}

export interface ReviewChanges {
  // The reader gave a value and the cook changed or cleared it.
  fieldsChanged: string[];
  // The reader left it empty and the cook filled it in.
  fieldsFilled: string[];
  // Left out when the rows can't be matched: an installed app on an old
  // bundle doesn't send their keys.
  ingredients?: IngredientCounts;
  steps?: RowCounts;
  newIngredientsChanged: number;
  tags: { added: number; removed: number };
}

type ComparedField = Exclude<
  keyof RecipeImportProposalHeader,
  // A reader never fills these (DEC-106).
  'estimatedCostPerServing' | 'imageUrl'
>;

// A record, so a header field added later has to be placed here.
const COMPARED_FIELDS: Record<ComparedField, true> = {
  name: true,
  description: true,
  baseServings: true,
  activeTimeMins: true,
  totalTimeMins: true,
  sourceUrl: true,
  sourceDetail: true,
  caloriesPerServing: true,
  proteinPerServing: true,
  carbsPerServing: true,
  fatPerServing: true,
  saturatedFatPerServing: true,
  fibrePerServing: true,
  sugarPerServing: true,
  saltPerServing: true,
};

export function compareReview(
  proposal: RecipeImportProposal,
  saved: CreateRecipeFromImportInput,
): ReviewChanges {
  const fieldsChanged: string[] = [];
  const fieldsFilled: string[] = [];
  const compareField = (
    field: string,
    before: string | number | null,
    after: string | number | null,
  ) => {
    if (before === after) return;
    (before === null ? fieldsFilled : fieldsChanged).push(field);
  };
  for (const field of Object.keys(COMPARED_FIELDS) as ComparedField[]) {
    compareField(
      field,
      comparable(proposal.header[field]),
      comparable(saved.header[field]),
    );
  }
  compareField('source', sourceKey(proposal.source), sourceKey(saved.source));

  const ingredients = compareIngredients(proposal.ingredients, saved.lines);
  const steps = compareSteps(proposal.method, saved.steps);
  return {
    fieldsChanged,
    fieldsFilled,
    ...(ingredients && { ingredients }),
    ...(steps && { steps }),
    newIngredientsChanged: countChangedNewIngredients(proposal, saved),
    tags: compareTags(proposal.tags, saved.tagNames),
  };
}

function compareIngredients(
  proposed: RecipeImportProposal['ingredients'],
  saved: CreateRecipeFromImportInput['lines'],
): IngredientCounts | null {
  const match = matchByKey(proposed, saved);
  if (!match) return null;
  const counts: IngredientCounts = {
    ...match.counts,
    changed: 0,
    changedIngredient: 0,
    changedQuantity: 0,
    changedPrep: 0,
    changedOptional: 0,
  };
  for (const [before, after] of match.pairs) {
    const ingredient =
      ingredientKey(before.ingredient) !== ingredientKey(after.ingredient);
    // As numbers: the editor trims trailing zeros.
    const quantity = Number(before.quantity) !== Number(after.quantity);
    const prep = before.prepTypeId !== after.prepTypeId;
    const optional = before.isOptional !== after.isOptional;
    if (ingredient) counts.changedIngredient += 1;
    if (quantity) counts.changedQuantity += 1;
    if (prep) counts.changedPrep += 1;
    if (optional) counts.changedOptional += 1;
    if (ingredient || quantity || prep || optional) counts.changed += 1;
  }
  return counts;
}

// A step's ingredient links follow the ingredient rows, so they aren't
// compared.
function compareSteps(
  proposed: RecipeImportProposal['method'],
  saved: CreateRecipeFromImportInput['steps'],
): RowCounts | null {
  const match = matchByKey(proposed, saved);
  if (!match) return null;
  const changed = match.pairs.filter(
    ([before, after]) =>
      comparable(before.instruction) !== comparable(after.instruction) ||
      comparable(before.safetyNote) !== comparable(after.safetyNote) ||
      comparable(before.tip) !== comparable(after.tip) ||
      before.prepAhead !== after.prepAhead,
  ).length;
  return { ...match.counts, changed };
}

function countChangedNewIngredients(
  proposal: RecipeImportProposal,
  saved: CreateRecipeFromImportInput,
): number {
  const proposedByKey = new Map(
    proposal.newIngredients.map((ingredient) => [ingredient.key, ingredient]),
  );
  // One the cook dropped isn't saved, so it doesn't count.
  const used = new Set(
    saved.lines.flatMap((line) =>
      'newKey' in line.ingredient ? [line.ingredient.newKey] : [],
    ),
  );
  return saved.newIngredients.filter((after) => {
    const before = proposedByKey.get(after.key);
    return (
      before !== undefined &&
      used.has(after.key) &&
      (comparable(before.name) !== comparable(after.name) ||
        before.categoryId !== after.categoryId ||
        before.defaultUnitId !== after.defaultUnitId ||
        before.isPlant !== after.isPlant ||
        before.averageShelfLifeDays !== after.averageShelfLifeDays)
    );
  }).length;
}

function compareTags(
  proposed: readonly string[],
  saved: readonly string[],
): ReviewChanges['tags'] {
  const before = new Set(proposed.map((tag) => tag.toLowerCase()));
  const after = new Set(saved.map((tag) => tag.toLowerCase()));
  return {
    added: [...after].filter((tag) => !before.has(tag)).length,
    removed: [...before].filter((tag) => !after.has(tag)).length,
  };
}

// Rows match by key, never by order or name, so a reordered row isn't a
// correction. Null when a saved row has no key or shares one, rather than a
// guess.
function matchByKey<P extends { key: string }, S extends { key?: string }>(
  proposed: readonly P[],
  saved: readonly S[],
): {
  counts: Pick<RowCounts, 'proposed' | 'added' | 'removed'>;
  pairs: [P, S][];
} | null {
  const savedByKey = new Map<string, S>();
  for (const row of saved) {
    if (row.key === undefined || savedByKey.has(row.key)) return null;
    savedByKey.set(row.key, row);
  }
  const pairs = proposed.flatMap((before): [P, S][] => {
    const after = savedByKey.get(before.key);
    return after === undefined ? [] : [[before, after]];
  });
  return {
    counts: {
      proposed: proposed.length,
      added: saved.length - pairs.length,
      removed: proposed.length - pairs.length,
    },
    pairs,
  };
}

// Text without its outer space and line breaks, and null when nothing's left.
// Browsers rewrite line breaks: a textarea turns "\r\n" into "\n", and a
// one-line input drops them.
function comparable(value: string | number | null): string | number | null {
  if (typeof value !== 'string') return value;
  const text = value.replace(/[\r\n]+/g, '').trim();
  return text === '' ? null : text;
}

function ingredientKey(ref: { id: number } | { newKey: string }): string {
  return 'id' in ref ? `id:${String(ref.id)}` : `new:${ref.newKey}`;
}

function sourceKey(source: RecipeImportProposal['source']): string | null {
  if (source === null) return null;
  return 'id' in source
    ? `id:${String(source.id)}`
    : `new:${source.newName.trim()}`;
}
