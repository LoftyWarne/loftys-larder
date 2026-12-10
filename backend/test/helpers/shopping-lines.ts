import type {
  ShoppingListCategory,
  ShoppingListLine,
  ShoppingStapleLine,
} from '../../../shared/src/index.ts';

interface ListWithCategories {
  categories: ShoppingListCategory[];
}

// A list's ingredient lines, in category order, leaving out Staple lines.
export function ingredientLines(list: ListWithCategories): ShoppingListLine[] {
  return list.categories
    .flatMap((cat) => cat.lines)
    .filter((line): line is ShoppingListLine => line.kind === 'ingredient');
}

// A list's Staple lines, in category order.
export function stapleLines(list: ListWithCategories): ShoppingStapleLine[] {
  return list.categories
    .flatMap((cat) => cat.lines)
    .filter((line): line is ShoppingStapleLine => line.kind === 'staple');
}
