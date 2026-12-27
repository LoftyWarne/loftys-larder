import { expect, test } from '@playwright/test';

import {
  assignRecipeToSlot,
  createPlan,
  createRecipe,
  resetHouseholdData,
  setHealthScore,
} from '../fixtures/db.ts';

// Health scoring on the `fake` scorer (DEC-112), which scores every recipe 7
// with this summary.
const FAKE_SUMMARY = 'Plenty of vegetables and fibre, but quite a lot of salt.';

test.describe('AI health scores', () => {
  test.beforeEach(async () => {
    await resetHouseholdData();
  });

  async function lentilSoup() {
    return createRecipe({
      name: 'Lentil soup',
      baseServings: 4,
      ingredients: [
        {
          name: 'Red lentils',
          quantity: '250',
          unit: 'g',
          category: 'Pantry',
        },
      ],
      method: [{ instruction: 'Simmer the lentils until soft.' }],
    });
  }

  test('Save & Finish leads to a score on the recipe page and its card', async ({
    page,
  }) => {
    const recipe = await lentilSoup();

    await page.goto(`/recipes/${String(recipe.id)}/edit`);
    await page.getByRole('button', { name: 'Save & Finish' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/recipes/${String(recipe.id)}/?$`),
    );

    const section = page.getByRole('region', { name: 'AI health score' });
    await expect(section).toContainText(FAKE_SUMMARY);
    await expect(section).toContainText('7out of 10');
    await expect(section).toContainText('Suggestion:');
    await expect(section).toContainText('by fake');
    await expect(
      section.getByRole('button', { name: 'Rescore' }),
    ).toBeVisible();

    await page.goto('/recipes');
    await expect(page.getByText('7/10', { exact: true })).toBeVisible();
    await expect(page.getByText('AI health score 7 out of 10')).toBeAttached();
  });

  test('Score on the recipe page scores an unscored recipe', async ({
    page,
  }) => {
    const recipe = await lentilSoup();

    await page.goto(`/recipes/${String(recipe.id)}`);
    const section = page.getByRole('region', { name: 'AI health score' });
    await expect(section).toContainText('Not scored yet');
    await section.getByRole('button', { name: 'Score' }).click();

    await expect(section).toContainText(FAKE_SUMMARY);
    await expect(
      section.getByRole('button', { name: 'Rescore' }),
    ).toBeVisible();
  });

  test('Score them on Settings scores every recipe that needs one', async ({
    page,
  }) => {
    await lentilSoup();
    for (const name of ['Leek soup', 'Pea soup']) {
      await createRecipe({
        name,
        baseServings: 4,
        ingredients: [
          {
            name: `${name} veg`,
            quantity: '250',
            unit: 'g',
            category: 'Pantry',
          },
        ],
      });
    }

    await page.goto('/settings');
    const section = page.getByRole('region', { name: 'Health scores' });
    await expect(section).toContainText('3 recipes need a health score');
    await section.getByRole('button', { name: 'Score them' }).click();

    await expect(section).toContainText('Scored 3 recipes.');
    await expect(section).toContainText('Every recipe has a current score.');

    await page.goto('/recipes');
    await expect(page.getByText('7/10', { exact: true })).toHaveCount(3);
  });

  test('renaming an ingredient puts the score of a recipe using it out of date', async ({
    page,
  }) => {
    const recipe = await lentilSoup();
    await setHealthScore(recipe.id, {
      score: 8,
      summary: 'Lots of fibre.',
      suggestion: null,
    });

    await page.goto('/ingredients');
    await page.getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit ingredient' });
    await dialog.getByLabel('Name').fill('Green lentils');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();

    await page.goto(`/recipes/${String(recipe.id)}`);
    await expect(
      page.getByRole('region', { name: 'AI health score' }),
    ).toContainText('out of date');

    await page.goto('/settings');
    await expect(
      page.getByRole('region', { name: 'Health scores' }),
    ).toContainText('1 recipe needs a health score');
  });

  test('a score made from a planner dish shows on the planner on the way back', async ({
    page,
  }) => {
    const recipe = await lentilSoup();
    const date = '2027-03-01';
    const plan = await createPlan(date, date);
    const slotId = plan.slotsByDateAndOccasion.get(`${date}|Dinner`);
    if (slotId === undefined) throw new Error('expected a dinner slot');
    await assignRecipeToSlot({
      slotId,
      recipeId: recipe.id,
      numberOfServings: 4,
    });

    await page.goto(`/plans/${String(plan.id)}`);
    const slot = page.locator(`[data-slot-id="${String(slotId)}"]`);
    await expect(slot).toContainText('Lentil soup');
    await expect(slot).not.toContainText('/10');

    // Both moves stay inside the app, so nothing reloads.
    await slot.getByRole('link', { name: 'Lentil soup', exact: true }).click();
    const section = page.getByRole('region', { name: 'AI health score' });
    await section.getByRole('button', { name: 'Score' }).click();
    await expect(section).toContainText(FAKE_SUMMARY);
    await page.goBack();

    await expect(slot.getByText('7/10', { exact: true })).toBeVisible();
  });
});
