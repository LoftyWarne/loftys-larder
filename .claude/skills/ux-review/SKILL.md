---
name: ux-review
description: "Walk one user journey through the running app, find UX problems and opportunities, rank them, and send each to the right next step. Changes no app code"
disable-model-invocation: true
argument-hint: "<journey: plan, shop, put-away, cook, change, add-recipe, upkeep or first-run; add 'retest' after fixes>"
---

Review this journey: $ARGUMENTS. If that's empty or isn't in the table below, ask which one.

**Draft:** the method is on trial until the user has judged a `shop` review. Delete this line when they have.

FEATs are checked against their own acceptance criteria, screen by screen. This looks for what that misses: the joins between screens, and whether the whole job is easy in the situation it's done in. Review one journey per session. Change no app code, and commit nothing until the user says to.

## Journeys

| Journey | The job, start to finish | Situation |
|---|---|---|
| `plan` | Plan next week, once by hand and once with "Plan with AI" | On the sofa, phone or laptop, two cooks with opinions |
| `shop` | Open the app, find this week's list, buy everything on it | One hand, patchy signal, both cooks ticking |
| `put-away` | Put bought food into storage with Storage Review | Tired, bags on the floor |
| `cook` | See what's for dinner, gather, cook, store the extra portions | Messy hands, phone propped up |
| `change` | Tonight changes: eat out, swap two days, use leftovers | Ten seconds, mid-conversation |
| `add-recipe` | Import a recipe, correct it, find it again | Found a link, wants it saved |
| `upkeep` | Fix a wrong ingredient, Staple or stock amount | Something is wrong and they want it right |
| `first-run` | Sign in, choose a name, get to something useful | Never seen the app; rare here, so do it last |

## 1. Prepare

Load `AGENTS.md`, `CONTEXT.md`, `docs/non-goals.md`, `docs/session-notes.md`'s **Pick up here** block and, if it exists, `docs/ux-findings.md`. Skim the journey's page components and existing e2e specs. Leave the DECs until step 4, so that they don't talk you out of a problem before you've seen it.

Then tell the user in a few lines the start state, the steps you expect, and anything you can't cover. Ask only if the journey's job or situation looks wrong for their household. Otherwise carry on.

Ask whether they have notes from real use (step 5). Don't wait for them.

## 2. Set up

Use the e2e server and its own `lofty_e2e` database, never the dev database or production. Every e2e run wipes `lofty_e2e`. Don't use `pnpm dev` for this: it has no service worker, so it can't show offline behaviour.

1. Docker must be running, with this repo's Postgres up (`docker compose up -d postgres`) and `e2e/.env` in place, copied from `e2e/.env.example`.
2. Stop a server already on port 3100 only if you started it. Otherwise ask.
3. Run `pnpm --filter e2e prepare-db`, then `pnpm --filter backend build && pnpm --filter frontend build`.
4. Write the walkthrough as a throwaway spec, `e2e/specs/ux-<journey>.spec.ts`. Seed it with the helpers in `e2e/fixtures/`, using made-up names and a library that looks like a real household's: about 30 recipes and a full week. Save a screenshot at every step with `testInfo.outputPath()`, numbered in order.
5. Run it at both widths: `pnpm e2e --config screens.config.ts --output <a new folder outside the repo> specs/ux-<journey>.spec.ts`.

The model features use their `fake` adapters here, so judge the screens around an AI result, not how good the result is. Image and PDF uploads need Cloudinary, which e2e fakes. List both as not covered where the journey meets them.

## 3. Walk it

**Pass A, the normal path.** Start at `/` and get everywhere by tapping what's on screen. A `page.goto()` part-way hides the joins this review is for. Open every screenshot and look at it: a passing spec says nothing about UX. At each step ask:

- Is the next action obvious, and in reach of a thumb at phone width?
- Does the screen show what this moment needs, without scrolling past what it doesn't?
- Did the app show that the action worked?
- Can a mistake be undone?
- Did it ask for something it already knew?
- Does it use the same words and patterns as the last screen, and `CONTEXT.md`'s terms?

Count, at each width, the taps, the fields typed into and the screens visited, from `/` to done. One tap, one drag or one tick is a tap each; scrolling isn't counted.

**Pass B, awkward states.** Repeat the parts of the journey that each one could break:

- nothing there yet, and far too much (100+ recipes, long names, a 14-day plan)
- a slow connection, no connection, and opening the app with no connection
- a request or an AI call that fails
- Back, a reload, and leaving part-way then returning
- both cooks at once: two browser contexts changing the same thing

Accessibility rules are covered by `e2e/specs/a11y.spec.ts`. Report here only what axe can't see.

## 4. Turn observations into findings

A finding says what a cook is trying to do, what gets in the way, and how you know. "I'd have designed it differently" isn't one.

For each candidate:

1. **Reproduce it.** Rule out a fault in the seed data or the spec.
2. **Check whether it's deliberate.** Search `docs/design-decisions.md`, `docs/non-goals.md` and the FEAT. If it is, close it with the reference. If the evidence meets the "Revisit when" clause, put that to the user as a question.
3. **Check whether it's known:** in `docs/ux-findings.md`, **Waiting on you** or a FEAT that isn't built.
4. **Score it:** how often a cook would meet it (1 rarely, 2 some weeks, 3 most weeks) × how much it hurts (1 a moment's irritation, 2 slows them down or misleads them, 3 stops them or loses their work). The score is your estimate until real use backs it.
5. **Give it a route:**
   - **Bug:** it breaks a criterion or plainly malfunctions → `/investigate-bug`
   - **Small fix:** wording, spacing, order, a missing confirmation; no DEC, schema or shared piece touched → batched with this journey's others
   - **Opportunity:** a new or reshaped behaviour → `/feat-spec`
   - **Deliberate:** closed, with its reference

Then look across the findings, earlier journeys' included, for ones that share a cause, and propose one fix for the cause.

## 5. Real use

This is the strongest evidence, and only the user can gather it. Offer it at the end of the review:

- **Notes for a fortnight:** each time the app annoys either cook, or they work around it, one line on what they were trying to do and what got in the way.
- **Watch the other cook** do the journey without helping. Note where they pause, go back or ask.
- **On a real phone, with the deployed app:** the installed app, one-handed reach, lost signal, and any check in **Waiting on you** that this journey covers.

When notes arrive, match them to findings and rescore. Something seen in real use ranks above an estimate with the same score.

## 6. Report

Show the user, in this order:

1. The journey in two sentences: does it work in its situation, and what is the worst part?
2. The findings, numbered, highest score first: step, problem, evidence (its screenshot or a measurement), score, route and recommendation.
3. The shared causes.
4. The counts of taps, fields and screens at each width.
5. What wasn't covered, and why.

Send the screenshots behind the top findings if you have a tool for it. Otherwise give their paths.

Then ask with the AskUserQuestion tool, or in the message if it isn't available: **Record all as recommended**, or **I'll decide by number**. Ask separately about any finding that would reopen a DEC or a non-goal.

## 7. Record

Once the user has decided, write to `docs/ux-findings.md`. If it doesn't exist, create it and add its row to `AGENTS.md`'s docs table. It has a section per journey, holding the date, the counts, what wasn't covered, and a table: number, problem, evidence, score, route, state (`open`, `fixed <date>`, `declined: <the user's reason>`, or `deliberate: <reference>`). Numbers run on across journeys and are never reused.

The repo is public. Describe screenshots instead of committing them, and rewrite notes from real use so they hold no names or personal details.

Delete the throwaway spec, and check that `git status` shows only the docs. Propose one commit, `docs: record the <journey> UX review`. Fixes start in their own sessions, by their routes.

## Retest

With `retest`, repeat pass A and the pass B states behind each fixed finding, on the same seed shape. Compare the counts with those recorded, mark what is fixed, reopen what isn't, and report anything the fixes made worse.
