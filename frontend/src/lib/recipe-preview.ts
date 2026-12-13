import { createContext, useContext } from 'react';

// A recipe to show in a preview, at `servings` portions (null: its own).
export interface RecipePreviewTarget {
  recipeId: number;
  recipeName: string;
  servings: number | null;
}

// Set where leaving the page would lose unsaved work, such as Plan Review: dish
// names there open a preview instead of navigating to the recipe page.
export const RecipePreviewContext = createContext<
  ((target: RecipePreviewTarget) => void) | null
>(null);

export function useRecipePreview():
  | ((target: RecipePreviewTarget) => void)
  | null {
  return useContext(RecipePreviewContext);
}
