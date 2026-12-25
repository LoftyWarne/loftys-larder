# Running the walkthrough

How `/ux-review` drives the app. It uses the e2e server and its own `lofty_e2e` database, never the dev database or production. Every e2e run wipes `lofty_e2e`. `pnpm dev` won't do: it has no service worker, so it can't show offline behaviour.

## Set up

1. Docker must be running, with this repo's Postgres up (`docker compose up -d postgres`) and `e2e/.env` in place, copied from `e2e/.env.example`.
2. Stop a server already on port 3100 only if you started it. Otherwise ask.
3. Run `pnpm --filter e2e prepare-db`, then `pnpm --filter backend build && pnpm --filter frontend build`.
4. Write the walkthrough as a throwaway spec, `e2e/specs/ux-<journey>.spec.ts`. Never commit it.
5. Run it with `pnpm e2e --config screens.config.ts --output <folder> specs/ux-<journey>.spec.ts`. Add `--project=phone` (with the `=`, or it takes the spec's path as another project) while finding the path. **Use a new folder outside the repo for every run**, because Playwright empties the folder first.

## Write the spec

- **Seed** with the helpers in `e2e/fixtures/`, with made-up names and a library like a real household's: about 30 recipes, a full week planned, some stock. Write down the seed's shape for the record.
- **Separate tests** for the normal path and each awkward state. Each calls `resetHouseholdData()` and seeds first, and sets `test.setTimeout(180_000)`: the default is 30 seconds.
- **At each step**, wait for the screen's content, then save to `testInfo.outputPath()`, numbered in order:
  - a screenshot of the viewport, which shows what a cook sees and can reach
  - a full-page one too, if the screen scrolls
  - `await page.locator('body').ariaSnapshot()`, which gives the names to tap without reading the components
- **Go one screen at a time:** run, look, decide the next tap, add it, run again.

## Connection states

The service worker sits between the page and the network for the shopping list, so the obvious checks pass without testing anything.

- **Before any connection check,** wait for the worker to take control, then reload the shopping list once so that it's cached. An installed app is in that state. Wait with the line below: the app's security policy blocks `page.waitForFunction()` with a string.

  ```ts
  await expect
    .poll(() => page.evaluate('!!navigator.serviceWorker.controller'))
    .toBe(true);
  ```

- **Slow or failing requests:** use `context.route()`. `page.route()` and DevTools throttling don't reach requests the worker makes. Count the hits, and discard the check if there were none. Try both:
  - **Everything:** `**/api/**`, which is what bad signal is like. The session check runs first and isn't cached, so it can hold up or break a screen whose data is saved.
  - **The list alone:** `**/shopping.getForPlan**`. The worker shows the cached list once a reply takes over 3 seconds.
- **No connection:** `context.setOffline(true)`.
- **Opening with no connection:** go offline, then open a new page in the same context.

## AI calls

The model features use `fake` adapters here. Judge the screens around a result, not how good it is.

- **Failures** come from a marker in the text: the Brief for planning, the pasted text for an import, the recipe's name for a health score. All three know `[fake:timeout]`, `[fake:unavailable]`, `[fake:invalid]` and `[fake:rejected]`. A health score and a plan also know `[fake:refused]`, and an import `[fake:not-a-recipe]`.
- **Waiting:** the fakes answer at once, and the real ones can take over a minute. Hold the request open, look at the waiting screen, leave and come back, then release it:

  ```ts
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route('**/api/trpc/planProposals.propose**', async (route) => {
    await held;
    await route.continue();
  });
  // Start it, take the screenshots, leave, come back, then:
  release();
  ```

## Two cooks

- **Both changing one thing:** two browser contexts. They're the same signed-in user, which is fine for shared data.
- **Screens that list the cooks,** such as who's eating: insert a second, made-up `users` row (`id`, `name`, an `example.com` `email`) through `getPool()`. `resetHouseholdData()` leaves users alone, so reset the household data and delete the row both before inserting it, in case an earlier run was stopped, and in `afterAll`.
- **Signed in as the second cook** isn't possible: e2e allows one email.

## First run

Specs start signed in and named. For `first-run`, blank the name with `setUserName(email, '')`, then open a context with `storageState: { cookies: [], origins: [] }`. Don't use `test.use` for that: it has leaked into other tests. The sign-in code is `SIGN_IN_CODE_FIXED` in `e2e/playwright.config.ts`. In `afterEach`, call `setUserName(email, E2E_USER_NAME)`, or later tests in the same run land on `/welcome`. Seed the usual library: a new cook joins a household that already has one.

## Can't be covered here

Say so in the report where the journey meets one:

- image and PDF uploads, since e2e's Cloudinary details are fake
- the quality of an AI result
- a real email, the installed iOS app, keeping the screen awake, and how the app feels in one hand
