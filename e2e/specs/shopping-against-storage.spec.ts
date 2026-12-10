import { expect, test } from '@playwright/test';

import {
  assignRecipeToSlot,
  createIngredient,
  createPlan,
  createRecipe,
  createStockItem,
  getPool,
  resetHouseholdData,
} from '../fixtures/db.ts';

test.describe('shopping against storage, and Staples', () => {
  test.beforeEach(async () => {
    await resetHouseholdData();
  });

  // Manual verification step 1. e2e can't move the clock, so "the day after
  // that dish" is the Reservation's day moved into the past.
  test('uses held cod instead of buying it, and it leaves storage after the dish', async ({
    page,
  }) => {
    const cod = await createIngredient({
      name: 'Cod',
      unit: 'g',
      category: 'Fish',
    });
    const pie = await createRecipe({
      name: 'Fish pie',
      baseServings: 1,
      ingredients: [
        { name: 'Cod', quantity: '400', unit: 'g', category: 'Fish' },
      ],
    });
    const today = ymd(new Date());
    const tomorrow = ymd(addDays(new Date(), 1));
    await createStockItem({
      location: 'freezer',
      ingredientId: cod,
      quantity: '500',
      addedOn: ymd(addDays(new Date(), -20)),
    });
    const plan = await createPlan(today, tomorrow);
    const slotId = plan.slotsByDateAndOccasion.get(`${tomorrow}|Dinner`);
    if (slotId === undefined) throw new Error('missing Dinner slot');
    await assignRecipeToSlot({ slotId, recipeId: pie.id, numberOfServings: 1 });

    await page.goto(`/plans/${String(plan.id)}/shopping`);
    const line = page.locator(`[data-ingredient-id="${String(cod)}"]`);
    await line.getByRole('button', { name: /Cod: In freezer: 500 g/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Cod' });
    await sheet.getByRole('button', { name: 'Use 400 g from storage' }).click();
    await expect(sheet).toBeHidden();
    await expect(line.getByText('From storage')).toBeVisible();
    await expect(line.getByRole('checkbox')).toHaveCount(0);

    await page.goto('/storage?location=freezer');
    await expect(
      page
        .getByRole('region', { name: 'Ingredients' })
        .getByText('500 g, 400 g reserved'),
    ).toBeVisible();

    await getPool().query(
      `update stock_reservations set needed_on = current_date - 1`,
    );
    await page.reload();
    await expect(
      page
        .getByRole('region', { name: 'Ingredients' })
        .getByText('100 g', { exact: true }),
    ).toBeVisible();
  });

  // Manual verification step 2.
  test('restocks a running-low Staple on a tick, and puts it back on an untick', async ({
    page,
  }) => {
    await createIngredient({
      name: 'Olive oil',
      unit: 'ml',
      category: 'Pantry',
    });
    const today = ymd(new Date());
    const plan = await createPlan(today, ymd(addDays(new Date(), 1)));

    await page.goto('/storage?location=pantry');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add to storage' });
    await dialog.getByRole('radio', { name: 'Staple' }).click();
    await dialog.getByLabel('Staple', { exact: true }).fill('olive');
    await page.getByRole('option', { name: /Olive oil/i }).click();
    await dialog.getByRole('button', { name: 'Add Staple' }).click();
    await expect(dialog).toBeHidden();
    const staples = page.getByRole('region', { name: 'Staples' });
    const oil = staples.getByRole('radiogroup', {
      name: /Olive oil: how much you have/i,
    });
    await expect(oil).toBeVisible();
    await oil.getByRole('radio', { name: 'Running low' }).click();
    await expect(
      oil.getByRole('radio', { name: 'Running low' }),
    ).toHaveAttribute('aria-checked', 'true');

    await page.goto(`/plans/${String(plan.id)}/shopping`);
    const pantry = page.locator('[data-shopping-category]', {
      has: page.getByRole('heading', { name: 'Pantry' }),
    });
    const line = pantry.locator('[data-shopping-staple]', {
      hasText: 'Olive oil',
    });
    const chip = line.locator('[data-shopping-staple-chip]');
    await expect(chip).toHaveText('In pantry: running low');
    await expect(page.getByText('Staples to restock')).toHaveCount(0);
    const tick = line.getByRole('checkbox', { name: /Olive oil/i });
    await tick.click();
    await expect(tick).toBeChecked();
    await expect(chip).toHaveText('In pantry: running low → in stock');
    await expect.poll(stapleState).toBe('in_stock');

    await page.goto('/storage?location=pantry');
    await expect(oil.getByRole('radio', { name: 'In stock' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    await page.goto(`/plans/${String(plan.id)}/shopping`);
    await line.getByRole('checkbox', { name: /Olive oil/i }).click();
    await expect(chip).toHaveText('In pantry: running low');
    await expect.poll(stapleState).toBe('running_low');
    await page.goto('/storage?location=pantry');
    await expect(
      oil.getByRole('radio', { name: 'Running low' }),
    ).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('Staples inline on the list', () => {
  test.beforeEach(async () => {
    await resetHouseholdData();
  });

  test('restocks a Staple from a tick made offline once the tick drains', async ({
    page,
    context,
  }) => {
    const oil = await createIngredient({
      name: 'Olive oil',
      unit: 'ml',
      category: 'Pantry',
    });
    await getPool().query(
      `update ingredients set staple_state = 'out', staple_location = 'pantry' where id = $1`,
      [oil],
    );
    const today = ymd(new Date());
    const plan = await createPlan(today, ymd(addDays(new Date(), 1)));

    await page.goto(`/plans/${String(plan.id)}/shopping`);
    const line = page.locator('[data-shopping-staple]', {
      hasText: 'Olive oil',
    });
    const chip = line.locator('[data-shopping-staple-chip]');
    await expect(chip).toHaveText('In pantry: out');

    await context.setOffline(true);
    await line.getByRole('checkbox', { name: /Olive oil/i }).click();
    await expect(chip).toHaveText('In pantry: out → in stock');
    expect(await stapleState()).toBe('out');

    await context.setOffline(false);
    await expect.poll(stapleState).toBe('in_stock');
  });
});

test.describe('the Storage Review', () => {
  test.beforeEach(async () => {
    await resetHouseholdData();
  });

  // A plan with one dish tomorrow, needing `quantity` g of mince and 1 tsp of
  // cumin.
  async function mincePlan(quantity: string): Promise<{
    planId: number;
    mince: number;
    cumin: number;
  }> {
    const mince = await createIngredient({
      name: 'Mince',
      unit: 'g',
      category: 'Meat',
    });
    const cumin = await createIngredient({
      name: 'Cumin',
      unit: 'tsp',
      category: 'Pantry',
    });
    await createIngredient({
      name: 'Tinned soup',
      unit: 'g',
      category: 'Pantry',
    });
    const ragu = await createRecipe({
      name: 'Ragu',
      baseServings: 1,
      ingredients: [
        { name: 'Mince', quantity, unit: 'g', category: 'Meat' },
        { name: 'Cumin', quantity: '1', unit: 'tsp', category: 'Pantry' },
      ],
    });
    const tomorrow = ymd(addDays(new Date(), 1));
    const plan = await createPlan(ymd(new Date()), tomorrow);
    const slotId = plan.slotsByDateAndOccasion.get(`${tomorrow}|Dinner`);
    if (slotId === undefined) throw new Error('missing Dinner slot');
    await assignRecipeToSlot({
      slotId,
      recipeId: ragu.id,
      numberOfServings: 1,
    });
    return { planId: plan.id, mince, cumin };
  }

  async function stockCount(): Promise<number> {
    const { rows } = await getPool().query<{ count: number }>(
      `select count(*)::int as count from stock_items`,
    );
    return rows[0]?.count ?? 0;
  }

  // Manual verification steps 1 to 3.
  test('marks bought items, then adds them to storage with a Staple and an extra', async ({
    page,
  }) => {
    const { planId, mince, cumin } = await mincePlan('400');
    await page.goto(`/plans/${String(planId)}/shopping`);
    const minceLine = page.locator(`[data-ingredient-id="${String(mince)}"]`);
    const cuminLine = page.locator(`[data-ingredient-id="${String(cumin)}"]`);
    await expect(page.locator('[data-shopping-mark]')).toHaveCount(0);

    for (const line of [minceLine, cuminLine]) {
      await line.getByRole('checkbox').click();
      const marked = page.waitForResponse(
        (response) =>
          response.url().includes('shopping.toggleChecked') &&
          (response.request().postData() ?? '').includes('isMarked'),
      );
      await line.getByRole('button', { name: /^Add to storage: / }).click();
      await marked;
    }
    expect(await stockCount()).toBe(0);

    await page.reload();
    await expect(minceLine.getByRole('checkbox')).toBeChecked();
    await expect(
      minceLine.getByRole('button', { name: 'Add to storage: Mince' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', { name: 'Storage review (2)' }).click();

    const minceItem = page.getByRole('form', { name: 'Mince' });
    await expect(minceItem.getByLabel('Amount')).toHaveValue('');
    await minceItem.getByLabel('Where').selectOption('fridge');
    await minceItem.getByLabel('Amount').fill('500');
    await minceItem.getByRole('button', { name: 'Confirm Mince' }).click();
    await expect(page.getByText('Added Mince to the Fridge.')).toBeVisible();
    await expect(minceItem).toBeHidden();

    const cuminItem = page.getByRole('form', { name: 'Cumin' });
    await cuminItem.getByRole('radio', { name: 'Staple' }).click();
    await cuminItem.getByLabel('Where').selectOption('pantry');
    await cuminItem.getByRole('button', { name: 'Confirm Cumin' }).click();
    await expect(page.getByText('Saved Cumin as a Staple.')).toBeVisible();

    await page.getByLabel('Bought something else?').fill('soup');
    await page.getByRole('option', { name: 'Tinned soup' }).click();
    const soupItem = page.getByRole('form', { name: 'Tinned soup' });
    await soupItem.getByLabel('Where').selectOption('pantry');
    await soupItem.getByLabel('Amount').fill('800');
    await soupItem.getByRole('button', { name: 'Confirm Tinned soup' }).click();
    await expect(
      page.getByText('Added Tinned soup to the Pantry.'),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Back to the shopping list' }).click();
    await expect(minceLine.getByText('Added to storage')).toBeVisible();
    await expect(minceLine.getByRole('checkbox')).toBeChecked();
    await expect(minceLine.locator('[data-shopping-mark]')).toHaveCount(0);
    await expect(cuminLine.getByText('In pantry: in stock')).toBeVisible();
    await expect(page.getByText('Tinned soup')).toHaveCount(0);

    await page.goto('/storage?location=fridge');
    await expect(page.getByText('500 g, 400 g reserved')).toBeVisible();
    await page.goto('/storage?location=pantry');
    await expect(
      page.getByRole('region', { name: 'Staples' }).getByText('Cumin'),
    ).toBeVisible();
    await expect(page.getByText('800 g')).toBeVisible();
  });

  // Manual verification step 4.
  test('brings a line back for the rest when too little was bought', async ({
    page,
  }) => {
    const { planId, mince } = await mincePlan('500');
    await page.goto(`/plans/${String(planId)}/shopping`);
    const line = page.locator(`[data-ingredient-id="${String(mince)}"]`);
    await line.getByRole('checkbox').click();
    await line.getByRole('button', { name: 'Add to storage: Mince' }).click();
    await page.getByRole('link', { name: 'Storage review (1)' }).click();
    const item = page.getByRole('form', { name: 'Mince' });
    await item.getByLabel('Where').selectOption('freezer');
    await item.getByLabel('Amount').fill('300');
    await item.getByRole('button', { name: 'Confirm Mince' }).click();
    await expect(page.getByText('Added Mince to the Freezer.')).toBeVisible();

    await page.getByRole('link', { name: 'Back to the shopping list' }).click();
    await expect(line.getByText('200 g to buy')).toBeVisible();
    await expect(line.getByRole('checkbox')).not.toBeChecked();
    await expect(line.locator('[data-shopping-mark]')).toHaveCount(0);
  });

  test('keeps a mark made offline once it drains', async ({
    page,
    context,
  }) => {
    const { planId, mince } = await mincePlan('400');
    await page.goto(`/plans/${String(planId)}/shopping`);
    const line = page.locator(`[data-ingredient-id="${String(mince)}"]`);
    await expect(line).toBeVisible();

    await context.setOffline(true);
    await line.getByRole('checkbox').click();
    const chip = line.getByRole('button', { name: 'Add to storage: Mince' });
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', { name: 'Storage review (1)' }),
    ).toBeDisabled();

    await context.setOffline(false);
    await expect
      .poll(async () => {
        const { rows } = await getPool().query<{ is_marked: boolean }>(
          `select is_marked from shopping_list_items
           where is_checked and ingredient_id = $1`,
          [mince],
        );
        return rows[0]?.is_marked;
      })
      .toBe(true);
  });
});

async function stapleState(): Promise<string | undefined> {
  const { rows } = await getPool().query<{ staple_state: string }>(
    `select staple_state from ingredients where lower(name) = 'olive oil'`,
  );
  return rows[0]?.staple_state;
}

function ymd(d: Date): string {
  const y = String(d.getFullYear());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}
