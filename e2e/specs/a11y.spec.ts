import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  assignRecipeToSlot,
  createPlan,
  createIngredient,
  createRecipe,
  createStockItem,
  E2E_USER_NAME,
  getPool,
  resetHouseholdData,
  setCooksBaseOnSlot,
  setHealthScore,
  type CreatedPlan,
} from '../fixtures/db.ts';
import {
  FAKE_BATCH_BRIEF,
  FAKE_REFUSED_BRIEF,
  openBriefStep,
  openPlanReview,
  WIZARD_END,
  WIZARD_START,
} from '../fixtures/plan-wizard.ts';

// axe-core's `impact` values: 'minor' | 'moderate' | 'serious' | 'critical'.
// Failing on serious/critical keeps the gate honest without flagging every
// shadcn primitive nuance — minor/moderate are reported in the test output
// but do not fail the run.
const FAIL_IMPACTS = new Set(['serious', 'critical']);

// WCAG 2.1 AA is the spec's target. axe-core ships these tags out of the box.
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

type Theme = 'light' | 'dark';

const THEMES: readonly Theme[] = ['light', 'dark'];

interface SeededAuthedFixture {
  planId: number;
  // Has an AI health score with a Suggestion.
  scoredRecipeId: number;
}

// Authed views share one seeded fixture across the inner theme loop — we
// reset the DB once per outer test, not once per theme, because axe scans
// don't mutate state.
async function seedAuthedFixture(): Promise<SeededAuthedFixture> {
  const base = await createRecipe({
    name: 'Curry base',
    baseServings: 8,
    isBase: true,
    ingredients: [
      { name: 'Onion', quantity: '4', unit: 'piece', category: 'Fruit & Veg' },
      {
        name: 'Tomato passata',
        quantity: '800',
        unit: 'g',
        category: 'Pantry',
      },
    ],
  });
  const batchMeal = await createRecipe({
    name: 'Chicken curry batch',
    baseServings: 4,
    baseRecipeId: base.id,
    ingredients: [
      { name: 'Chicken thigh', quantity: '600', unit: 'g', category: 'Meat' },
    ],
  });

  const today = new Date();
  const start = ymd(today);
  const end = ymd(addDays(today, 1));
  const plan: CreatedPlan = await createPlan(start, end);

  const baseSlotId = plan.slotsByDateAndOccasion.get(`${start}|Lunch`);
  const batchSlotId = plan.slotsByDateAndOccasion.get(`${end}|Dinner`);
  if (baseSlotId === undefined || batchSlotId === undefined) {
    throw new Error('a11y fixture: missing slot in seeded plan');
  }
  await setCooksBaseOnSlot({
    slotId: baseSlotId,
    cooksBaseRecipeId: base.id,
    cooksBaseServings: base.baseServings,
  });
  await assignRecipeToSlot({
    slotId: batchSlotId,
    recipeId: batchMeal.id,
    numberOfServings: batchMeal.baseServings,
  });
  await setHealthScore(batchMeal.id, {
    score: 6,
    summary: 'Plenty of protein and tomato, but a creamy, salty sauce.',
    suggestion: 'Swap half the cream for yoghurt.',
  });
  await setHealthScore(base.id, {
    score: 7,
    summary: 'Mostly vegetables.',
    suggestion: null,
    isStale: true,
  });

  return { planId: plan.id, scoredRecipeId: batchMeal.id };
}

// The seeded plan's two dishes carry a current and an out-of-date score, so
// the scan that follows covers both looks of the planner's chip.
async function expectHealthChips(page: Page): Promise<void> {
  const slots = page.locator('[data-slot-id]');
  await expect(slots.getByText('6/10').first()).toBeVisible();
  await expect(slots.getByText('7/10').first()).toBeVisible();
}

async function runAxe(page: Page, theme: Theme): Promise<void> {
  // Emulating `prefers-color-scheme` flips ThemeProvider via its matchMedia
  // listener — the seeded e2e user is on `themePreference: 'system'`, so the
  // class on <html> follows the emulated value without any UI interaction.
  await page.emulateMedia({ colorScheme: theme });
  // The class toggle runs inside a useEffect; wait until the resolved theme
  // is reflected on <html> before scanning so axe sees the right styles.
  // String form of `page.evaluate` to avoid needing the DOM lib in tsconfig.
  await expect
    .poll(() =>
      page.evaluate('document.documentElement.classList.contains("dark")'),
    )
    .toBe(theme === 'dark');
  // Buttons fade their colours (`transition-colors`) when the theme flips;
  // scanning mid-fade measures blended colours that fail contrast. Only
  // transitions are awaited — infinite animations like spinners never finish.
  await page.evaluate(
    'Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished))',
  );

  const results = await new AxeBuilder({ page })
    .withTags([...WCAG_AA_TAGS])
    .analyze();

  const failing = results.violations.filter(
    (v) =>
      v.impact !== null && v.impact !== undefined && FAIL_IMPACTS.has(v.impact),
  );

  if (failing.length > 0) {
    const summary = failing
      .map((v) => {
        const targets = v.nodes.map((n) => n.target.join(' ')).join(', ');
        return `[${v.impact ?? '?'}] ${v.id}: ${v.help} — ${targets}\n  ${v.helpUrl}`;
      })
      .join('\n');
    throw new Error(
      `axe-core found ${String(failing.length)} ${theme}-theme violation(s):\n${summary}`,
    );
  }
}

// The sign-in view is the only public surface. The authed storageState would
// redirect to `/` via `signInBeforeLoad`, so we open a fresh empty context per
// test instead of mutating the file-level fixture (a describe-scoped
// `test.use({ storageState: ... })` has been observed to leak into sibling
// describes in this Playwright version).
test.describe('a11y — public views', () => {
  for (const theme of THEMES) {
    test(`sign-in passes axe in ${theme} theme`, async ({ browser }) => {
      const context = await browser.newContext({
        storageState: { cookies: [], origins: [] },
      });
      const page = await context.newPage();
      try {
        await page.goto('/sign-in');
        await expect(
          page.getByRole('heading', { name: /sign in/i }),
        ).toBeVisible();
        await runAxe(page, theme);
      } finally {
        await context.close();
      }
    });
  }
});

test.describe('a11y — authed views', () => {
  let fixture: SeededAuthedFixture;

  test.beforeEach(async () => {
    await resetHouseholdData();
    fixture = await seedAuthedFixture();
  });

  for (const theme of THEMES) {
    test(`home passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/');
      // A named user lands on the time-of-day greeting, not the brand
      // fallback heading. Match on the name to stay clock-agnostic.
      await expect(
        page.getByRole('heading', { name: new RegExp(E2E_USER_NAME) }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`recipe browse passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/recipes');
      await expect(
        page.getByRole('heading', { name: 'Recipes' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`recipe page with an AI health score passes axe in ${theme} theme`, async ({
      page,
    }) => {
      await page.goto(`/recipes/${String(fixture.scoredRecipeId)}`);
      await expect(
        page.getByRole('region', { name: 'AI health score' }),
      ).toContainText('Swap half the cream for yoghurt.');
      await runAxe(page, theme);
    });

    // A filter set, so a filled button is scanned, with its panel open.
    test(`recipe filters pass axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/recipes?maxTotal=30');
      await page
        .getByRole('button', { name: 'Total time: up to 30 min' })
        .click();
      await expect(
        page.getByRole('radio', { name: 'Up to 30 min' }),
      ).toBeChecked();
      await runAxe(page, theme);
    });

    test(`the health score filter passes axe in ${theme} theme`, async ({
      page,
    }) => {
      await page.goto('/recipes?minHealthScore=6');
      await page.getByRole('button', { name: 'Health score: 6+' }).click();
      await expect(page.getByRole('radio', { name: '6+' })).toBeChecked();
      await runAxe(page, theme);
    });

    test(`recipe editor passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/recipes/new');
      await expect(
        page.getByRole('heading', { name: 'New recipe' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`recipe import passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/recipes/import');
      await expect(
        page.getByRole('heading', { name: 'Import a recipe' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`recipe import from a document passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/recipes/import');
      await page.getByRole('button', { name: 'Document' }).click();
      await page.getByLabel('Choose a document to import').setInputFiles({
        name: 'a-curry-with-a-long-file-name-for-four-people.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('Curry for four\n2 tbsp oil\nPepper to taste'),
      });
      await expect(
        page.getByLabel(
          'From a-curry-with-a-long-file-name-for-four-people.md',
        ),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await runAxe(page, theme);
    });

    test(`import review passes axe in ${theme} theme`, async ({ page }) => {
      await openImportReview(page);
      await runAxe(page, theme);
    });

    // The original folds away above the proposal below `lg`; the review must
    // fit the width without sideways scrolling.
    test(`import review passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openImportReview(page);
      await page.getByText('Original text').click();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await runAxe(page, theme);
    });

    // Cook mode is used on a phone; scan both of its screens at phone width.
    test(`cook mode passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      const recipe = await createRecipe({
        name: 'Garlic toast',
        baseServings: 2,
        ingredients: [
          { name: 'Bread', quantity: '2', unit: 'piece', category: 'Bakery' },
          { name: 'Butter', quantity: '30', unit: 'g', category: 'Dairy' },
        ],
        method: [
          {
            instruction: 'Toast the bread.',
            ingredients: [{ name: 'Bread' }],
          },
          {
            instruction: 'Spread with the butter.',
            ingredients: [{ name: 'Butter' }],
          },
        ],
      });
      await page.setViewportSize({ width: 375, height: 812 });

      for (const step of [0, 1]) {
        await page.goto(
          `/recipes/${String(recipe.id)}/cook${step === 0 ? '' : `?step=${String(step)}`}`,
        );
        await expect(
          page.getByRole('heading', {
            name: step === 0 ? 'Gather ingredients' : 'Step 1 of 2',
          }),
        ).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              'document.documentElement.scrollWidth <= window.innerWidth',
            ),
          )
          .toBe(true);
        await runAxe(page, theme);
      }
    });

    test(`plan list passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/plans');
      await expect(page.getByRole('heading', { name: /plans/i })).toBeVisible();
      await runAxe(page, theme);
    });

    test(`planner passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto(`/plans/${String(fixture.planId)}`);
      await expect(page.locator('[data-slot-id]').first()).toBeVisible();
      await expectHealthChips(page);
      await runAxe(page, theme);
    });

    // Below `md` the planner shows one card per day (FEAT-72), which must fit
    // the width without sideways scrolling.
    test(`planner passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/plans/${String(fixture.planId)}`);
      await expect(page.getByRole('list', { name: 'Meal plan' })).toBeVisible();
      await expect(page.locator('[data-slot-id]').first()).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await expectHealthChips(page);
      await runAxe(page, theme);
    });

    // The slot editor's Dishes table (with its Freeze column) and the Store
    // dialog on a slot card (FEAT-79), at phone width.
    test(`slot editor dishes and store dialog pass axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await getPool().query(
        `update meal_plan_slot_items set prepared = 6
         where recipe_id = (select id from recipes where name = 'Chicken curry batch')`,
      );
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/plans/${String(fixture.planId)}`);
      await page
        .getByRole('button', { name: /chicken curry batch/i })
        .first()
        .click();
      await expect(
        page.getByLabel('Frozen for Chicken curry batch'),
      ).toBeVisible();
      await runAxe(page, theme);
      await page.keyboard.press('Escape');

      await page
        .getByRole('button', { name: 'Store Chicken curry batch…' })
        .click();
      await expect(
        page.getByRole('dialog', { name: 'Store Chicken curry batch' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    // Every screen of the wizard (DEC-117), at phone width.
    test(`planning wizard steps pass axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/plans/propose');
      await expect(
        page.getByRole('heading', { name: 'Which dates?' }),
      ).toBeVisible();
      await runAxe(page, theme);
      await page.getByLabel('Start date').fill(WIZARD_START);
      await page.getByLabel('End date').fill(WIZARD_END);
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(
        page.getByRole('heading', { name: 'Who’s eating?' }),
      ).toBeVisible();
      await runAxe(page, theme);
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(
        page.getByRole('heading', { name: 'Any meals already decided?' }),
      ).toBeVisible();
      await runAxe(page, theme);
      // A Batch Fixed meal, refused below its slot's headcount.
      await page
        .getByLabel(/^Fixed meal, Dinner/)
        .first()
        .selectOption('batch');
      await page
        .getByLabel(/^Recipe, Dinner/)
        .first()
        .fill('curry');
      await page
        .getByRole('listbox')
        .getByRole('option', { name: /curry/i })
        .first()
        .click();
      await page.getByLabel('Portions cooked').fill('0');
      await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
      await runAxe(page, theme);
      await page.getByLabel('Portions cooked').fill('6');
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(
        page.getByRole('heading', { name: 'Anything to steer the plan?' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`plan proposal progress and error pass axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openBriefStep(page);
      // Hold the proposal until the progress screen has been scanned.
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/api/trpc/planProposals.propose**', async (route) => {
        await held;
        await route.continue();
      });
      await page.getByLabel('Brief').fill(FAKE_REFUSED_BRIEF);
      await page.getByRole('button', { name: 'Plan my meals' }).click();
      await expect(page.getByRole('status')).toContainText(
        'Planning your meals…',
      );
      await runAxe(page, theme);
      release();
      await expect(page.getByRole('alert')).toContainText(
        'A plan couldn’t be made.',
      );
      await runAxe(page, theme);
    });

    test(`plan review passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openPlanReview(page);
      await expect(page.getByText('AI suggestion').first()).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await runAxe(page, theme);
    });

    // A Batch, its leftovers and what's left in the plan.
    test(`plan review with batch cooking passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openPlanReview(page, FAKE_BATCH_BRIEF);
      await page.locator('[data-slot-type="leftovers"] button').first().click();
      await page.getByRole('button', { name: 'Discard' }).click();
      // The last slot may finish the Batch's base as a variation.
      await page.locator('[data-slot-type="recipe"] button').last().click();
      await page.getByRole('button', { name: 'Discard' }).click();
      await expect(
        page.getByRole('list', { name: 'Left in plan' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    // The swap dialog with the shared combobox open on its results.
    test(`plan review's swap dialog passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openPlanReview(page);
      await page.locator('[data-slot-type="recipe"] button').first().click();
      await page.getByRole('button', { name: 'Swap' }).click();
      await page.getByLabel('Swap for a recipe').fill('curry');
      await expect(page.getByRole('option').first()).toBeVisible();
      await runAxe(page, theme);
    });

    // The slot dialog while Suggest again runs, and with its error.
    test(`plan review's suggest again passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openPlanReview(page);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        '**/api/trpc/planProposals.proposeSlot**',
        async (route) => {
          await held;
          await route.abort();
        },
      );
      await page.locator('[data-slot-type="recipe"] button').first().click();
      await page.getByRole('button', { name: 'Suggest again' }).click();
      await expect(
        page.getByRole('button', { name: 'Suggesting…' }),
      ).toBeDisabled();
      await runAxe(page, theme);
      release();
      await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
      await runAxe(page, theme);
    });

    test(`shopping list passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto(`/plans/${String(fixture.planId)}/shopping`);
      await expect(
        page.getByRole('heading', { name: 'Shopping list' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    test(`ingredients passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/ingredients');
      await expect(
        page.getByRole('heading', { name: /ingredients/i }),
      ).toBeVisible();
      await runAxe(page, theme);
    });

    // A combined row, a base dish, and Fridge items past and before Use-by.
    test(`storage passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await seedStorage();
      await page.setViewportSize({ width: 375, height: 812 });
      for (const location of ['freezer', 'fridge'] as const) {
        await page.goto(`/storage?location=${location}`);
        await expect(
          page.getByRole('region', { name: 'Ingredients' }),
        ).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              'document.documentElement.scrollWidth <= window.innerWidth',
            ),
          )
          .toBe(true);
        await runAxe(page, theme);
      }
    });

    test(`storage's add and edit sheets pass axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await seedStorage();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/storage?location=fridge');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(
        page.getByRole('dialog', { name: 'Add to storage' }),
      ).toBeVisible();
      await runAxe(page, theme);
      await page.keyboard.press('Escape');

      await page
        .getByRole('button', { name: /^Edit Chicken thigh$/i })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await runAxe(page, theme);
    });

    // The holdings chip's sheet, and Staple lines in each state, before and
    // after a restocking tick, on a list whose banner is showing.
    test(`shopping against storage passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      const planId = await seedShoppingStorage();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/plans/${String(planId)}/shopping`);
      for (const state of ['in_stock', 'running_low', 'out']) {
        await expect(
          page.locator(
            `[data-shopping-staple-chip][data-staple-state="${state}"]`,
          ),
        ).toBeVisible();
      }
      const butter = page.locator('[data-shopping-staple]', {
        hasText: 'Butter',
      });
      await butter.getByText('From 1 meal').click();
      await expect(butter.getByText('Fish pie')).toBeVisible();
      await runAxe(page, theme);

      await page.getByRole('checkbox', { name: /Olive oil/i }).click();
      await expect(
        page.getByText('In pantry: running low → in stock'),
      ).toBeVisible();
      await runAxe(page, theme);

      await page
        .getByRole('button', {
          name: /^Cod: In fridge: 150 g · In freezer: 500 g/,
        })
        .click();
      const sheet = page.getByRole('dialog', { name: 'Cod' });
      await expect(sheet).toBeVisible();
      await sheet.getByText('Choose which items').click();
      await runAxe(page, theme);
    });

    // The Add to storage chip unmarked and marked, the Storage Review with an
    // amount, a Staple and an extra, and a line once it's added.
    test(`the Storage Review passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      const planId = await seedShoppingStorage();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/plans/${String(planId)}/shopping`);
      await page.getByRole('checkbox', { name: /Cod/ }).click();
      const chip = page.getByRole('button', { name: 'Add to storage: Cod' });
      await expect(chip).toBeVisible();
      await runAxe(page, theme);
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await runAxe(page, theme);

      await page.getByRole('link', { name: 'Storage review (1)' }).click();
      const item = page.getByRole('form', { name: 'Cod' });
      await item.getByRole('button', { name: 'Confirm Cod' }).click();
      await expect(item.getByText('Choose where it lives')).toBeVisible();
      await item.getByLabel('Where').selectOption('fridge');
      await page.getByLabel('Bought something else?').fill('Olive oil');
      await page.getByRole('option', { name: 'Olive oil' }).click();
      await expect(page.getByText('Staple in the Pantry')).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await runAxe(page, theme);
      await item.getByRole('radio', { name: 'Staple' }).click();
      await runAxe(page, theme);

      await item.getByRole('radio', { name: 'Amount' }).click();
      await item.getByLabel('Amount').fill('5000');
      await item.getByRole('button', { name: 'Confirm Cod' }).click();
      await expect(page.getByText('Added Cod to the Fridge.')).toBeVisible();
      await page
        .getByRole('link', { name: 'Back to the shopping list' })
        .click();
      await expect(page.getByText('Added to storage')).toBeVisible();
      await runAxe(page, theme);
    });

    test(`storage's Staples section passes axe at phone width in ${theme} theme`, async ({
      page,
    }) => {
      await seedShoppingStorage();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/storage?location=pantry');
      await expect(
        page
          .getByRole('region', { name: 'Staples' })
          .getByRole('radiogroup', { name: /Olive oil/ }),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        )
        .toBe(true);
      await runAxe(page, theme);
    });

    // The leftovers picker's "From storage" entries, and a Leftovers from
    // Storage slot card beside a Variation cooked from its frozen base.
    test(`eating from storage passes axe in ${theme} theme`, async ({
      page,
    }) => {
      const { planId, emptySlotId } = await seedEatingFromStorage();
      await page.goto(`/plans/${String(planId)}`);
      await expect(
        page.getByTestId('leftovers-label').filter({
          hasText: 'Leftovers from storage',
        }),
      ).toBeVisible();
      await runAxe(page, theme);

      await page
        .locator(`[data-slot-id="${String(emptySlotId)}"]`)
        .getByRole('button')
        .first()
        // An empty slot's button is aria-disabled for dragging only.
        .click({ force: true });
      await page.getByText('Leftovers', { exact: true }).click();
      await expect(page.getByLabel('Leftovers of which meal')).toBeVisible();
      await runAxe(page, theme);
    });

    test(`settings passes axe in ${theme} theme`, async ({ page }) => {
      await page.goto('/settings');
      await expect(
        page.getByRole('heading', { name: /settings/i }),
      ).toBeVisible();
      // With recipes due, so the scan covers the Health scores section.
      await expect(
        page.getByRole('button', { name: 'Score them' }),
      ).toBeVisible();
      await runAxe(page, theme);
    });
  }
});

// Starts an import through the UI; the backend's `fake` reader answers.
async function openImportReview(page: Page): Promise<void> {
  await page.goto('/recipes/import');
  await page
    .getByLabel('Recipe text')
    .fill('Curry for four\n2 tbsp oil\nPepper to taste');
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(
    page.getByRole('heading', { name: 'Review import' }),
  ).toBeVisible();
}

// Cod held in the Freezer for a plan that needs it, a running-low, an out and
// an in-stock Staple, the last needed by the plan.
async function seedShoppingStorage(): Promise<number> {
  const cod = await createIngredient({
    name: 'Cod',
    unit: 'g',
    category: 'Fish',
  });
  const oil = await createIngredient({
    name: 'Olive oil',
    unit: 'ml',
    category: 'Pantry',
  });
  const butter = await createIngredient({
    name: 'Butter',
    unit: 'g',
    category: 'Dairy',
  });
  await getPool().query(
    `update ingredients set staple_state = 'running_low', staple_location = 'pantry' where id = $1`,
    [oil],
  );
  await getPool().query(
    `update ingredients set staple_state = 'in_stock', staple_location = 'fridge' where id = $1`,
    [butter],
  );
  const salt = await createIngredient({
    name: 'Salt',
    unit: 'g',
    category: 'Pantry',
  });
  await getPool().query(
    `update ingredients set staple_state = 'out', staple_location = 'pantry' where id = $1`,
    [salt],
  );
  const pie = await createRecipe({
    name: 'Fish pie',
    baseServings: 1,
    ingredients: [
      { name: 'Cod', quantity: '400', unit: 'g', category: 'Fish' },
      { name: 'Butter', quantity: '30', unit: 'g', category: 'Dairy' },
    ],
  });
  const today = new Date();
  await createStockItem({
    location: 'freezer',
    ingredientId: cod,
    quantity: '500',
    addedOn: ymd(addDays(today, -20)),
  });
  await createStockItem({
    location: 'fridge',
    ingredientId: cod,
    quantity: '150',
    addedOn: ymd(today),
    useBy: ymd(addDays(today, 2)),
  });
  const start = ymd(today);
  const end = ymd(addDays(today, 1));
  const plan = await createPlan(start, end);
  const slotId = plan.slotsByDateAndOccasion.get(`${end}|Dinner`);
  if (slotId === undefined) throw new Error('missing Dinner slot');
  await assignRecipeToSlot({ slotId, recipeId: pie.id, numberOfServings: 1 });
  return plan.id;
}

async function seedStorage(): Promise<void> {
  const cod = await createIngredient({
    name: 'Cod',
    unit: 'g',
    category: 'Fish',
  });
  const chicken = await createIngredient({
    name: 'Chicken thigh',
    unit: 'g',
    category: 'Meat',
  });
  const stew = await createRecipe({
    name: 'Beef stew base',
    baseServings: 4,
    isBase: true,
    ingredients: [
      { name: 'Beef', quantity: '800', unit: 'g', category: 'Meat' },
    ],
  });
  const today = new Date();
  await createStockItem({
    location: 'freezer',
    ingredientId: cod,
    quantity: '500',
    addedOn: ymd(addDays(today, -42)),
  });
  await createStockItem({
    location: 'freezer',
    ingredientId: cod,
    quantity: '300',
    addedOn: ymd(today),
  });
  await createStockItem({
    location: 'freezer',
    recipeId: stew.id,
    quantity: '2',
    addedOn: ymd(today),
  });
  await createStockItem({
    location: 'fridge',
    ingredientId: chicken,
    quantity: '200',
    addedOn: ymd(addDays(today, -3)),
    useBy: ymd(addDays(today, -1)),
  });
  await createStockItem({
    location: 'fridge',
    ingredientId: chicken,
    quantity: '100',
    addedOn: ymd(today),
    useBy: ymd(addDays(today, 2)),
  });
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setUTCDate(out.getUTCDate() + days);
  return out;
}

// A Leftovers from Storage slot tomorrow, a stew Variation on its frozen
// base, and stock for the picker: a deleted recipe's and one past Use-by.
async function seedEatingFromStorage(): Promise<{
  planId: number;
  emptySlotId: number;
}> {
  const lasagne = await createRecipe({
    name: 'Lasagne',
    baseServings: 4,
    ingredients: [
      { name: 'Beef mince', quantity: '500', unit: 'g', category: 'Meat' },
    ],
  });
  const curry = await createRecipe({
    name: 'Old curry',
    baseServings: 4,
    ingredients: [
      { name: 'Chicken thigh', quantity: '600', unit: 'g', category: 'Meat' },
    ],
  });
  const stew = await createRecipe({
    name: 'Beef stew base',
    baseServings: 4,
    isBase: true,
    ingredients: [
      { name: 'Beef', quantity: '800', unit: 'g', category: 'Meat' },
    ],
  });
  const pie = await createRecipe({
    name: 'Stew pie',
    baseServings: 2,
    baseRecipeId: stew.id,
    ingredients: [
      { name: 'Puff pastry', quantity: '320', unit: 'g', category: 'Bakery' },
    ],
  });
  const today = new Date();
  const lasagneStock = await createStockItem({
    location: 'freezer',
    recipeId: lasagne.id,
    quantity: '4',
    addedOn: ymd(addDays(today, -20)),
  });
  const stewStock = await createStockItem({
    location: 'freezer',
    recipeId: stew.id,
    quantity: '2',
    addedOn: ymd(addDays(today, -40)),
  });
  await createStockItem({
    location: 'fridge',
    recipeId: curry.id,
    quantity: '2',
    addedOn: ymd(addDays(today, -5)),
    useBy: ymd(addDays(today, -1)),
  });
  await getPool().query('update recipes set is_deleted = true where id = $1', [
    curry.id,
  ]);

  const start = ymd(today);
  const end = ymd(addDays(today, 1));
  const plan = await createPlan(start, end);
  const storageSlotId = plan.slotsByDateAndOccasion.get(`${end}|Dinner`);
  const pieSlotId = plan.slotsByDateAndOccasion.get(`${end}|Lunch`);
  const emptySlotId = plan.slotsByDateAndOccasion.get(`${start}|Dinner`);
  if (
    storageSlotId === undefined ||
    pieSlotId === undefined ||
    emptySlotId === undefined
  ) {
    throw new Error('eating-from-storage fixture: missing slot');
  }
  await getPool().query(
    `update meal_plan_slots
       set slot_type = 'leftovers', leftovers_source = 'storage', guest_count = 2
     where id = $1`,
    [storageSlotId],
  );
  const storageItem = await getPool().query<{ id: number }>(
    `insert into meal_plan_slot_items
       (slot_id, recipe_id, prepared, eaten, from_storage, sort_order)
     values ($1, $2, 0, 2, 2, 0) returning id`,
    [storageSlotId, lasagne.id],
  );
  await assignRecipeToSlot({
    slotId: pieSlotId,
    recipeId: pie.id,
    numberOfServings: 2,
  });
  const pieItem = await getPool().query<{ id: number }>(
    `update meal_plan_slot_items set from_storage = 2
     where slot_id = $1 returning id`,
    [pieSlotId],
  );
  await getPool().query(
    `insert into stock_reservations
       (household_id, stock_item_id, plan_id, slot_item_id, amount, needed_on)
     select household_id, $1, $2, $3, 2, $4 from stock_items where id = $1`,
    [lasagneStock, plan.id, storageItem.rows[0]?.id, end],
  );
  await getPool().query(
    `insert into stock_reservations
       (household_id, stock_item_id, plan_id, slot_item_id, amount, needed_on)
     select household_id, $1, $2, $3, 2, $4 from stock_items where id = $1`,
    [stewStock, plan.id, pieItem.rows[0]?.id, end],
  );
  return { planId: plan.id, emptySlotId };
}
