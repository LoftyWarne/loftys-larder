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

- **Last done:** recipe previews in the plan wizard (2026-12-13). The last FEAT shipped was FEAT-84, the Storage Review.
- **In flight:** nothing.
- **Next:** FEAT-85, usage data for the model features. Start with `/feat-kickoff 85`.
  - **Deadline:** deploy before 2027-01-19, when Axiom starts to delete the records made since the 2026-12-20 export. If it slips, export them again first.
  - **After that,** in this order. These are the only other FEATs not built:
    1. FEAT-82, the eval runner and the Plan Proposal set. It times a 14-day plan against the household's library, the biggest unknown.
    2. FEAT-86, the Health Score set, before FEAT-67 scores existing recipes in bulk: a new scoring model puts every earlier score out of date.
    3. FEAT-67 to FEAT-70, the rest of health scoring.
    4. FEAT-87, the Recipe Import set, once FEAT-85 has a few weeks of real corrections to choose inputs from.
- **Waiting on you.** Most of these come from the 152 entries cleared on 2026-11-22, so "since 2026-11-22 or earlier" means git history has the older entry.
  - **Decide:**
    - **A tick made offline is lost if the app closes or reloads before it reconnects.** Found on 2026-12-23 while looking into why "Pending sync" never shows. TanStack Query pauses the save while offline instead of failing it, so `onError` never puts it in the IndexedDB queue, for ordinary lines and Staples alike. Proposed fix: `networkMode: 'always'` on `useOptimisticCheckToggle`'s mutation, behind a failing test and an offline e2e. Go ahead? Since 2026-12-10, blocks nothing.
    - FEAT-83's independent review (2026-12-23, commit 1540d97): no blockers, five suggestions. Fix them?
      1. A Staple ticked while in stock, then set to low or out, shows as already bought. Clear its ticks in `ingredients.setStapleState`. Doing so for ticks that stored a replaced state changes FEAT-80 reading 5.
      2. `toggleChecked` doesn't return a Staple's state, so the chip can be wrong when someone else changed it first. Return it and apply it in `onSettled`.
      3. `line-contributors.tsx`: `text-muted-foreground/80` is below AA contrast in the light theme. Drop the `/80`, and open a disclosure in the axe scan.
      4. Backend tests miss a needed Staple's `contributingSlots` and `isOptional`, and a needed Staple on a past plan.
      5. No test covers how a Staple line prints.
      Since 2026-12-23, blocks nothing.
  - **Try, with the real model:**
    - FEAT-74, reading 1: a 14-day Plan Proposal call has been timed only against the 14-recipe dev library, not the household's. If it doesn't fit one request, concern #22's background-work trigger fires and DEC-117 is amended. Since 2026-11-22 or earlier, blocks nothing.
    - FEAT-66, gate steps 1–3, with the real `anthropic` adapter. Step 2 is the three-recipe consistency check that FEAT-86 compares its numbers with. Since 2026-11-22 or earlier, blocks FEAT-86.
    - The real `anthropic` adapter hasn't been called for FEAT-63, FEAT-64, FEAT-65 (including an 8-page PDF against the 75 s limit), FEAT-75 to FEAT-77, or FEAT-81 (step 3). The rule is one real call before a feature's first deploy, and these are all deployed. Since 2026-11-22 or earlier, blocks nothing.
    - FEAT-60 to FEAT-62 had one real image import after the 2026-10-04 schema fix. A run in production is still owed. Since 2026-11-22 or earlier, blocks nothing.
  - **Check by hand.** This list is the only record that these checks are owed:
    - Gate checks: FEAT-78 to FEAT-81, and FEAT-83 steps 1 and 3 (an in-stock Staple inline with its amount and muted chip; the printed list. Step 2 is covered by e2e). Since 2026-11-22 or earlier, FEAT-83 since 2026-12-10, blocks nothing.
    - Manual verification: FEAT-59 (1–2), FEAT-61 (5, phone layout), FEAT-62 (1–5), FEAT-64 (1–4, including choosing a `.md` in iOS Files), FEAT-65 (1–6), FEAT-66 (1–6), FEAT-71 (1), FEAT-72, FEAT-73 (1–3, including Wake Lock in the iOS home-screen PWA), FEAT-75 (1–2), FEAT-76 (1), FEAT-77 (1). Since 2026-11-22 or earlier, blocks nothing.
    - On a real phone: sign-in by code in the installed iOS PWA with a real Resend email (DEC-114), the code field with iOS and Android autofill, and cook mode swipe. Since 2026-11-22 or earlier, blocks nothing.
    - Rehearse the three drills in `OPERATIONS.md` (restore A from a Fly snapshot, restore B from the R2 dump, and a rollback) and log each in its rehearsal log, which is empty: FEAT-51 shipped without them. First insert the canary row (§Canary row), a write to production. Restore A forks the production cluster. The rollback uses `flyctl releases rollback`, which current flyctl may not have: if so, redeploy an earlier image and fix the runbook. Since 2026-06-22, blocks nothing.
