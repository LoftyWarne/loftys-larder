import { RECIPE_VIEW_SERVINGS_MAX, type Recipe } from '@loftys-larder/shared';
import { useState } from 'react';

import { PlanAheadSummary } from '@/components/plan-ahead-summary.tsx';
import { PortionsStepper } from '@/components/portions-stepper.tsx';
import { RecipeIngredientList } from '@/components/recipe-ingredient-list.tsx';
import { RecipeMethodList } from '@/components/recipe-method-list.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import type { RecipePreviewTarget } from '@/lib/recipe-preview.ts';
import { trpc } from '@/lib/trpc.ts';

// A read-only look at a recipe without leaving the page: what it needs and how
// it's made. It has no links out, because it's opened where navigating away
// would lose work.
export function RecipePreviewDialog({
  target,
  onClose,
}: {
  target: RecipePreviewTarget | null;
  onClose: () => void;
}): React.ReactElement {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="left-0 right-0 top-auto bottom-0 max-h-[85dvh] max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-t-lg rounded-b-none sm:bottom-auto sm:left-[50%] sm:right-auto sm:top-[50%] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg lg:max-w-2xl">
        {target && (
          <RecipePreviewBody
            key={`${String(target.recipeId)}|${String(target.servings)}`}
            target={target}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RecipePreviewBody({
  target,
}: {
  target: RecipePreviewTarget;
}): React.ReactElement {
  const query = trpc.recipes.get.useQuery(
    { id: target.recipeId },
    { retry: false },
  );
  const recipe = query.data;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{recipe?.name ?? target.recipeName}</DialogTitle>
        <DialogDescription>
          {recipe?.description ?? 'A look at the recipe.'}
        </DialogDescription>
      </DialogHeader>
      {query.isLoading && <p role="status">Loading recipe…</p>}
      {query.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load recipe: {query.error.message}
        </p>
      )}
      {recipe && (
        <RecipePreviewDetail
          recipe={recipe}
          initialServings={target.servings}
        />
      )}
    </>
  );
}

function RecipePreviewDetail({
  recipe,
  initialServings,
}: {
  recipe: Recipe;
  initialServings: number | null;
}): React.ReactElement {
  const [servings, setServings] = useState(
    initialServings ?? recipe.baseServings,
  );
  const ingredientNames = recipe.ingredients.map((line) => line.ingredientName);
  const unitNames = recipe.ingredients.map((line) => line.unitName);

  // A step rather than a target, so two quick taps on + add two servings.
  function updateServings(update: (current: number) => number): void {
    setServings((current) =>
      Math.min(Math.max(update(current), 1), RECIPE_VIEW_SERVINGS_MAX),
    );
  }

  return (
    <div className="space-y-4">
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>Serves {String(recipe.baseServings)}</span>
        {recipe.totalTimeMins !== null && (
          <span>· {String(recipe.totalTimeMins)} min total</span>
        )}
        {recipe.activeTimeMins !== null && (
          <span>· {String(recipe.activeTimeMins)} min active</span>
        )}
        <span>· 🌱 {String(recipe.plantPointsCount)}</span>
      </p>
      {recipe.imageUrl && (
        <img
          src={recipe.imageUrl}
          alt={recipe.name}
          className="aspect-[4/3] w-full rounded-lg object-cover"
        />
      )}
      <section
        className="space-y-2"
        aria-labelledby="recipe-preview-ingredients"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3
            id="recipe-preview-ingredients"
            className="text-base font-semibold"
          >
            Ingredients
          </h3>
          <PortionsStepper
            servings={servings}
            baseServings={recipe.baseServings}
            max={RECIPE_VIEW_SERVINGS_MAX}
            onStep={(delta) => {
              updateServings((current) => current + delta);
            }}
            onReset={() => {
              updateServings(() => recipe.baseServings);
            }}
          />
        </div>
        <RecipeIngredientList
          ingredients={recipe.ingredients}
          factor={servings / recipe.baseServings}
        />
      </section>
      <PlanAheadSummary
        method={recipe.method}
        ingredientNames={ingredientNames}
        unitNames={unitNames}
        boldQuantities={servings === recipe.baseServings}
      />
      <section className="space-y-2" aria-labelledby="recipe-preview-method">
        <h3 id="recipe-preview-method" className="text-base font-semibold">
          Method
        </h3>
        <RecipeMethodList
          ingredients={recipe.ingredients}
          method={recipe.method}
          servings={servings}
          baseServings={recipe.baseServings}
        />
      </section>
    </div>
  );
}
