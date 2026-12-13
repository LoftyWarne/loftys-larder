import type { RecipeIngredientLine } from '@loftys-larder/shared';

import { formatScaledQuantity } from '@/lib/scale-quantity.ts';

// A recipe's ingredient lines, scaled for display by `factor` (DEC-98).
export function RecipeIngredientList({
  ingredients,
  factor,
}: {
  ingredients: readonly RecipeIngredientLine[];
  factor: number;
}): React.ReactElement {
  if (ingredients.length === 0) {
    return <p className="text-sm text-muted-foreground">No ingredients yet.</p>;
  }
  return (
    <ul className="space-y-1">
      {ingredients.map((line) => (
        <li key={line.id} className="text-sm">
          <span className="font-medium">
            {formatScaledQuantity(Number(line.quantity), line.unitName, factor)}{' '}
            {line.unitName}
          </span>{' '}
          {line.ingredientName}
          {line.prepTypeName && (
            <span className="text-muted-foreground">, {line.prepTypeName}</span>
          )}
          {line.isOptional && (
            <span className="text-muted-foreground"> (optional)</span>
          )}
        </li>
      ))}
    </ul>
  );
}
