import { describe, expect, it } from 'vitest';

import type {
  CreateRecipeFromImportInput,
  RecipeImportProposal,
} from '../../shared/src/index.ts';
import { compareReview } from '../src/lib/recipe-import/review-changes.ts';

const PROPOSAL: RecipeImportProposal = {
  header: {
    name: 'Tomato Soup',
    description: 'Line one\r\nLine two',
    baseServings: 4,
    activeTimeMins: 10,
    totalTimeMins: null,
    estimatedCostPerServing: null,
    imageUrl: null,
    sourceUrl: null,
    sourceDetail: null,
    caloriesPerServing: 210,
    proteinPerServing: 4.5,
    carbsPerServing: null,
    fatPerServing: null,
    saturatedFatPerServing: null,
    fibrePerServing: null,
    sugarPerServing: null,
    saltPerServing: null,
  },
  source: { newName: 'Soup Weekly' },
  newIngredients: [
    {
      key: 'n1',
      name: 'Basil',
      categoryId: null,
      defaultUnitId: 1,
      isPlant: true,
      averageShelfLifeDays: 5,
    },
  ],
  ingredients: [
    {
      key: 'i1',
      ingredient: { id: 7 },
      quantity: '30.000',
      prepTypeId: null,
      isOptional: false,
      originalLine: '2 tbsp olive oil',
    },
    {
      key: 'i2',
      ingredient: { newKey: 'n1' },
      quantity: '2.500',
      prepTypeId: 3,
      isOptional: true,
      originalLine: 'a few basil leaves',
    },
  ],
  method: [
    {
      key: 's1',
      instruction: 'Fry gently.\nStir.',
      safetyNote: null,
      tip: 'Low heat.',
      prepAhead: null,
      ingredients: [{ ingredient: { id: 7 }, quantity: null }],
    },
    {
      key: 's2',
      instruction: 'Simmer.',
      safetyNote: null,
      tip: null,
      prepAhead: null,
      ingredients: [],
    },
  ],
  tags: ['Quick'],
  estimates: [],
  notes: [],
  reader: { adapter: 'fake', model: 'fake' },
  input: { kind: 'text', text: 'Tomato Soup' },
};

type Saved = CreateRecipeFromImportInput;

// What the editor sends when nothing was touched: trailing zeros trimmed,
// line breaks as a browser rewrites them.
const oil: Saved['lines'][number] = {
  key: 'i1',
  ingredient: { id: 7, unitId: 2 },
  quantity: '30',
  prepTypeId: null,
  isOptional: false,
};
const basil: Saved['lines'][number] = {
  key: 'i2',
  ingredient: { newKey: 'n1' },
  quantity: '2.5',
  prepTypeId: 3,
  isOptional: true,
};
const fry: Saved['steps'][number] = {
  key: 's1',
  instruction: 'Fry gently.\nStir.',
  safetyNote: null,
  tip: 'Low heat.',
  prepAhead: null,
  ingredients: [],
};
const simmer: Saved['steps'][number] = {
  key: 's2',
  instruction: 'Simmer.',
  safetyNote: null,
  tip: null,
  prepAhead: null,
  ingredients: [],
};
const newBasil: Saved['newIngredients'][number] = {
  key: 'n1',
  name: 'Basil',
  categoryId: 9,
  defaultUnitId: 1,
  isPlant: true,
  averageShelfLifeDays: 5,
};
const UNTOUCHED: Saved = {
  draftId: 1,
  header: {
    ...PROPOSAL.header,
    description: 'Line one\nLine two',
    nutritionIsEstimated: true,
  },
  source: { newName: 'Soup Weekly' },
  newIngredients: [newBasil],
  lines: [oil, basil],
  steps: [fry, simmer],
  tagNames: ['Quick'],
};

const categorised: RecipeImportProposal = {
  ...PROPOSAL,
  newIngredients: PROPOSAL.newIngredients.map((ingredient) => ({
    ...ingredient,
    categoryId: 9,
  })),
};

function compare(saved: Partial<Saved> = {}, proposal = categorised) {
  return compareReview(proposal, { ...UNTOUCHED, ...saved });
}

describe('compareReview', () => {
  it('finds no corrections in an untouched import', () => {
    expect(compare()).toEqual({
      fieldsChanged: [],
      fieldsFilled: [],
      ingredients: {
        proposed: 2,
        added: 0,
        removed: 0,
        changed: 0,
        changedIngredient: 0,
        changedQuantity: 0,
        changedPrep: 0,
        changedOptional: 0,
      },
      steps: { proposed: 2, added: 0, removed: 0, changed: 0 },
      newIngredientsChanged: 0,
      tags: { added: 0, removed: 0 },
    });
  });

  it('lists fields changed or cleared apart from fields filled in', () => {
    const changes = compare({
      header: {
        ...UNTOUCHED.header,
        name: 'Red Soup',
        caloriesPerServing: null,
        totalTimeMins: 30,
        sourceDetail: 'p. 4',
      },
    });
    expect(changes.fieldsChanged).toEqual(['name', 'caloriesPerServing']);
    expect(changes.fieldsFilled).toEqual(['totalTimeMins', 'sourceDetail']);
  });

  it('counts the source as a field', () => {
    expect(compare({ source: { id: 3 } }).fieldsChanged).toEqual(['source']);
    expect(compare({ source: null }).fieldsChanged).toEqual(['source']);
    expect(
      compare({ source: { id: 3 } }, { ...categorised, source: null })
        .fieldsFilled,
    ).toEqual(['source']);
  });

  it('leaves out cost, image and the estimated-nutrition label', () => {
    const changes = compare({
      header: {
        ...UNTOUCHED.header,
        estimatedCostPerServing: '1.20',
        imageUrl: 'https://example.com/soup.jpg',
        nutritionIsEstimated: false,
      },
    });
    expect(changes.fieldsChanged).toEqual([]);
    expect(changes.fieldsFilled).toEqual([]);
  });

  it('counts a row changed in two ways once, and once in each split', () => {
    expect(
      compare({
        lines: [{ ...oil, quantity: '45', isOptional: true }, basil],
      }).ingredients,
    ).toMatchObject({
      changed: 1,
      changedQuantity: 1,
      changedOptional: 1,
      changedPrep: 0,
      changedIngredient: 0,
    });
  });

  it('counts a proposed ingredient swapped for an existing one', () => {
    const changes = compare({
      lines: [
        oil,
        { ...basil, ingredient: { id: 12, unitId: 1 }, prepTypeId: null },
      ],
      newIngredients: [],
    });
    expect(changes.ingredients).toMatchObject({
      changed: 1,
      changedIngredient: 1,
      changedPrep: 1,
    });
    expect(changes.newIngredientsChanged).toBe(0);
  });

  it('counts rows and steps added and removed, and ignores reordering', () => {
    const reordered = compare({ lines: [basil, oil], steps: [simmer, fry] });
    expect(reordered.ingredients).toMatchObject({ changed: 0, added: 0 });
    expect(reordered.steps).toMatchObject({ changed: 0, added: 0 });

    const changes = compare({
      lines: [oil, { ...oil, key: 'new-1' }, { ...oil, key: 'new-2' }],
      steps: [fry, { ...simmer, key: 'new-1' }],
    });
    expect(changes.ingredients).toMatchObject({
      proposed: 2,
      added: 2,
      removed: 1,
      changed: 0,
    });
    expect(changes.steps).toEqual({
      proposed: 2,
      added: 1,
      removed: 1,
      changed: 0,
    });
  });

  it.each([
    ['text', { instruction: 'Fry hard.' }],
    ['safety note', { safetyNote: 'Hot oil.' }],
    ['tip', { tip: null }],
    ['prep-ahead', { prepAhead: 'optional' as const }],
  ])('counts a step whose %s changed', (_name, patch) => {
    expect(compare({ steps: [{ ...fry, ...patch }, simmer] }).steps).toEqual({
      proposed: 2,
      added: 0,
      removed: 0,
      changed: 1,
    });
  });

  it.each([
    ['name', { name: 'Thai basil' }],
    ['category', { categoryId: 8 }],
    ['unit', { defaultUnitId: 2 }],
    ['plant mark', { isPlant: false }],
    ['shelf life', { averageShelfLifeDays: null }],
  ])('counts a new ingredient saved with a different %s', (_name, patch) => {
    expect(
      compare({ newIngredients: [{ ...newBasil, ...patch }] })
        .newIngredientsChanged,
    ).toBe(1);
  });

  it('counts a new ingredient whose blank category was filled in', () => {
    expect(compare({}, PROPOSAL).newIngredientsChanged).toBe(1);
  });

  it('counts tags added and removed, ignoring case', () => {
    expect(compare({ tagNames: ['quick'] }).tags).toEqual({
      added: 0,
      removed: 0,
    });
    expect(compare({ tagNames: ['Vegan', 'Soup'] }).tags).toEqual({
      added: 2,
      removed: 1,
    });
  });

  it('leaves the row or step counts out when keys are missing or repeat', () => {
    const noRowKeys = compare({ lines: [{ ...oil, key: undefined }, basil] });
    expect(noRowKeys).not.toHaveProperty('ingredients');
    expect(noRowKeys).toHaveProperty('steps');

    const repeated = compare({ steps: [fry, { ...simmer, key: 's1' }] });
    expect(repeated).not.toHaveProperty('steps');
    expect(repeated).toHaveProperty('ingredients');
  });
});
