# Session notes

Where the next session picks up, and the notes that work in flight needs across sessions.

## How this file works

- **Pick up here** is where a new session starts, so keep it current:
  - **In flight** names the work under way and points at its entry. The step that starts the work sets it: `/feat-implement` for a FEAT, `/investigate-bug` for a fix that will span sessions, or the agent starting any other work that will.
  - **Waiting on you** lists what only the user can do or decide, one line each: what to do, `since <date>`, and `blocks FEAT-nn` or `blocks nothing`. Kick-off checks it, and refuses a FEAT that an item blocks. A FEAT's **Status** line in the spec says only whether it shipped, so the user's own checks live here.
  - The commit that finishes the work moves it to **Last done** and names **Next**.
- An entry holds one piece of work in flight: the approved kick-off plan, the readings agreed at kick-off, drift with its reasons, each review round (findings fixed, and findings declined with the user's reason), and the latest verify pass. It lives through every round of review and verify. Entries go below **Pick up here**, newest first.
- The commit that finishes the work closes its entry:
  1. Move each gotcha or lookup that bit during the work to `docs/gotchas.md`, if it meets that file's bar.
  2. Move each note for a later FEAT into that FEAT's spec, and each item that waits on the user into **Waiting on you**. Ask the user about any item there that this work shows is done.
  3. If the work finishes a FEAT, set its **Status** line in `docs/feature-specs.md` to `Shipped YYYY-MM-DD.`, the date of the commit that finishes it: the last one, if it has two. A reopened FEAT keeps its first date and adds the new one, as in `Shipped 2026-06-14, again 2027-01-05.`
  4. Delete the entry and update **Pick up here**. The commit body summarises the entry's agreed readings and drift, so git history keeps them.
- If a commit lands without closing its entry, such as one made by hand, the next `/feat-kickoff` closes it.

## Pick up here

- **Last done:** FEAT-70, the health score chips on the planner's slot cards and Recipe Bank (2026-12-27), built ahead of FEAT-82 and FEAT-86. Its gate check is on **Waiting on you**.
- **In flight:** a photo import that fails as `invalid_proposal`. See **Import reply can't be read** below.
- **Next:** FEAT-82. Start with `/feat-kickoff 82`. The FEATs not built, in this order:
    1. FEAT-82, the eval runner and the Plan Proposal set. It times a 14-day plan against the household's library, the biggest unknown.
    2. FEAT-86, the Health Score set, before "Score them" scores existing recipes in bulk: a new scoring model puts every earlier score out of date.
    3. FEAT-87, the Recipe Import set, once the `model_usage` table has a few weeks of real corrections to choose inputs from.
- **Waiting on you.** Most of these come from the 152 entries cleared on 2026-11-22, so "since 2026-11-22 or earlier" means git history has the older entry.
  - **Load the older model records.** All for FEAT-85, since 2026-12-24, blocks nothing:
    - Load the 2026-12-20 Axiom export with a one-off SQL file kept outside this repo, a write to production. It takes only records older than the table's first live row, and its count and token totals must match the export. FEAT-85's implementation notes have the rules. An agent can write the SQL from the export. The second export those notes ask for isn't needed, so the 2027-01-19 deadline is gone: the table went live on 2026-12-24, and Axiom has no model records between 2026-12-13 and 2026-12-25 (queried 2026-12-26).
    - Run the queries in `OPERATIONS.md` § Model usage. November and December should both appear (manual step 5).
  - **Decide:**
    - **With no signal, reloading or opening the app shows "Something went wrong!", not the saved shopping list.** Found on 2026-12-23 with a browser probe. The list is cached, but `authedBeforeLoad` calls `getSession`, which throws offline, so FEAT-42's "reload still shows the last-fetched list" doesn't hold. The fix has to choose what a signed-in screen may show when the session can't be checked. Look at this with it: on a slow signal, the service worker can answer with a list saved before the ticks synced, so they look lost until the next read (found by reading the code, not reproduced). Put off by the user on 2026-12-23; start with the options for that screen. Blocks nothing.
  - **Try, with the real model:**
    - FEAT-74, reading 1: a 14-day Plan Proposal call has been timed only against the 14-recipe dev library, not the household's. If it doesn't fit one request, concern #22's background-work trigger fires and DEC-117 is amended. Since 2026-11-22 or earlier, blocks nothing.
    - FEAT-67, manual steps 1–3, with the real `anthropic` adapter (the gate check is steps 1 and 2). Don't run "Score them" over the whole library in production before FEAT-86: a new scoring model would put every score out of date. Since 2026-12-26, blocks nothing.
    - FEAT-66, gate steps 1–3, with the real `anthropic` adapter. Step 2 is the three-recipe consistency check that FEAT-86 compares its numbers with. Since 2026-11-22 or earlier, blocks FEAT-86.
    - The real `anthropic` adapter hasn't been called for FEAT-64 or FEAT-65 (including an 8-page PDF against the 75 s limit), as far as Axiom's 30 days to 2026-12-26 show. The rule is one real call before a feature's first deploy, and both are deployed. Since 2026-11-22 or earlier, blocks nothing.
  - **Check by hand.** This list is the only record that these checks are owed:
    - Gate checks: FEAT-78 to FEAT-81, and FEAT-83 steps 1 and 3 (an in-stock Staple inline with its amount and muted chip; the printed list. Step 2 is covered by e2e). Since 2026-11-22 or earlier, FEAT-83 since 2026-12-10, blocks nothing.
    - Manual verification: FEAT-59 (1–2), FEAT-61 (5, phone layout), FEAT-62 (1–5), FEAT-64 (1–4, including choosing a `.md` in iOS Files), FEAT-65 (1–6), FEAT-66 (1–6), FEAT-71 (1), FEAT-72, FEAT-73 (1–3, including Wake Lock in the iOS home-screen PWA), FEAT-75 (1–2), FEAT-76 (1), FEAT-77 (1), FEAT-81 (3: whether a proposal uses chicken near its Use-by early in the plan; the real call itself is done). Since 2026-11-22 or earlier, blocks nothing.
    - FEAT-69 gate check (manual verification step 1): pick 7+ on the recipes page, open a recipe, press Back. Since 2026-12-26, blocks nothing.
    - FEAT-70 gate check (manual verification step 1): open a plan with scored, out-of-date and unscored dishes, at phone width and at `lg`. Since 2026-12-27, blocks nothing.
    - On a real phone: sign-in by code in the installed iOS PWA with a real Resend email (DEC-114), the code field with iOS and Android autofill, and cook mode swipe. Since 2026-11-22 or earlier, blocks nothing.
    - Rehearse the three drills in `OPERATIONS.md` (restore A from a Fly snapshot, restore B from the R2 dump, and a rollback) and log each in its rehearsal log, which is empty: FEAT-51 shipped without them. First insert the canary row (§Canary row), a write to production. Restore A forks the production cluster. The rollback uses `flyctl releases rollback`, which current flyctl may not have: if so, redeploy an earlier image and fix the runbook. Since 2026-06-22, blocks nothing.

## Import reply can't be read

- **Symptom:** on 2026-12-28 a 3-photo import failed twice with `invalid_proposal` at path `(root)` (Sentry `LOFTYS-LARDER-BACKEND-7`). Not the time limit, and not cut off: under 5,000 of 16,000 output tokens.
- **Hypotheses:** the reply isn't valid JSON, or the recipe isn't nested under `recipe`.
- **Done:** the usage log now records the reply's shape (`replyProblem`, `replyStopReason`, `replyChars`, `replyJsonErrorAt`, `replyHeaderAtTop`). It stays after the fix.
- **Next:** after the deploy, the user retries the same photos. Read those fields in Axiom, then write a failing test and fix.

