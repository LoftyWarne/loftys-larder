import type {
  RecipeIngredientLine,
  RecipeMethodStep,
} from '@loftys-larder/shared';

import { MethodStepBody } from '@/components/method-step-body.tsx';
import { stepIngredientChips } from '@/lib/step-ingredient-amounts.ts';
import { mentionsQuantity } from '@/lib/step-highlights.ts';

// A recipe's method steps at `servings`. Chip amounts scale; amounts written
// into a step's text can't, so a scaled view says so (DEC-98, DEC-99).
export function RecipeMethodList({
  ingredients,
  method,
  servings,
  baseServings,
}: {
  ingredients: readonly RecipeIngredientLine[];
  method: readonly RecipeMethodStep[];
  servings: number;
  baseServings: number;
}): React.ReactElement {
  if (method.length === 0) {
    return <p className="text-sm text-muted-foreground">No method yet.</p>;
  }
  const ingredientNames = ingredients.map((line) => line.ingredientName);
  const unitNames = ingredients.map((line) => line.unitName);
  const factor = servings / baseServings;
  const isScaled = servings !== baseServings;
  const chipsByStep = stepIngredientChips(ingredients, method);
  const stepsStateAmounts =
    isScaled &&
    method.some((step) => mentionsQuantity(step.instruction, unitNames));
  return (
    <>
      {stepsStateAmounts && (
        <p className="text-sm text-muted-foreground">
          Amounts written in the steps are for the original {baseServings}{' '}
          servings.
        </p>
      )}
      <ol className="space-y-2 list-decimal pl-5">
        {method.map((step) => (
          <li key={step.id} className="text-sm">
            <MethodStepBody
              step={step}
              chips={chipsByStep.get(step.id) ?? []}
              factor={factor}
              ingredientNames={ingredientNames}
              unitNames={unitNames}
              boldQuantities={!isScaled}
            />
          </li>
        ))}
      </ol>
    </>
  );
}
