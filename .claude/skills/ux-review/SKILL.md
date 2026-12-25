---
name: ux-review
description: "Walk one user journey through the running app, find UX problems and opportunities, rank them, and send each to the right next step. Changes no app code"
disable-model-invocation: true
argument-hint: "<journey: plan, shop, put-away, cook, change, use-up, find-recipe, add-recipe, upkeep or first-run; then 'retest' after fixes, or 'notes' to hand in notes from real use>"
---

Review this journey: $ARGUMENTS. If that's empty or names no journey below, ask which one. If the user describes a job the table lacks, agree its start, end and situation with them, add a row, and review it.

- **`<journey>`** alone: steps 1 to 8.
- **`<journey> retest`**: §Retest.
- **`<journey> notes`**: §Notes from real use.

**Draft:** the method is on trial until the user has judged a `shop` review. Delete this line when they have.

FEATs are checked against their own acceptance criteria, screen by screen. This looks for what that misses: the joins between screens, and whether the whole job is easy in the situation it's done in. Review one journey per session. Change no app code, and commit nothing until the user says to.

## Journeys

| Journey | The job, start to finish | Situation |
|---|---|---|
| `plan` | Plan next week, once by hand and once with "Plan with AI" | On the sofa, phone or laptop, two cooks with opinions |
| `shop` | Open the app, find this week's list, buy everything on it, and mark what's going into storage | One hand, patchy signal, both cooks ticking |
| `put-away` | From the ticked and marked list, put the food into storage with Storage Review | Tired, bags on the floor |
| `cook` | See what's for dinner, gather, cook, store the extra portions | Messy hands, phone propped up |
| `change` | Tonight changes: eat out, swap two days, eat leftovers | Ten seconds, mid-conversation |
| `use-up` | See what's in storage and needs eating, and get it into a meal | Fridge door open, before planning or shopping |
| `find-recipe` | Find something to cook by name, tag, time, ingredient or health score, and put it on the plan | Browsing, not sure what they want |
| `add-recipe` | Get a recipe in, by import and by hand or as a variation, correct it, and find it again | Found a link or a cookbook page, wants it saved |
| `upkeep` | Fix a wrong ingredient, Staple or stock amount | Something is wrong and they want it right |
| `first-run` | Sign in, choose a name, get to something useful | Never seen the app; rare here, so do it last |

## 1. Prepare

Load `AGENTS.md`, `CONTEXT.md`, `docs/session-notes.md`'s **Pick up here** block and, if it exists, `docs/ux-findings.md`. Leave the page components, the existing e2e specs, the DECs and `docs/non-goals.md` alone until step 5: knowing how a screen works, or why, stops you seeing it as a cook does.

Tell the user in a few lines the start state, what counts as done, and what you can't cover. Ask only if the job or situation looks wrong for their household. Otherwise carry on.

Then set up as `.claude/skills/ux-review/walkthrough.md` says. Read all of it first: several of its checks pass without testing anything if done the obvious way.

## 2. Walk the normal path

Start at `/` and get everywhere by tapping what's on screen. A `page.goto()` part-way hides the joins this review is for.

Go one screen at a time, at phone width. Look at the screenshot, then **write down what a cook would tap next and why, before you look up how to do it**. If the guess is wrong, that's a wrong turn: record it, and what misled you. Once the path is known, run it at desktop width too.

Open and look at every screenshot. A passing spec says nothing about UX. At each step ask:

- Is the next action obvious, and in reach of a thumb at phone width?
- Does the screen show what this moment needs, without scrolling past what it doesn't?
- Did the app show that the action worked?
- Can a mistake be undone?
- Did it ask for something it already knew?
- Does it use the same words and patterns as the last screen, and `CONTEXT.md`'s terms?

Count, at each width, the taps, the fields typed into, the screens visited and the wrong turns, from `/` to done. A tap, a drag or a tick is one tap each. Scrolling isn't counted.

## 3. Try the awkward states

Pick the ones that could break this journey, and name the ones you skipped:

- nothing there yet, and far too much (100+ recipes, long names, a 14-day plan)
- a slow connection, no connection, and opening the app with no connection
- a request or an AI call that fails, and an AI call that takes a minute, including leaving and coming back
- Back, a reload, and leaving part-way then returning
- both cooks at once, changing the same thing

Accessibility rules are covered by `e2e/specs/a11y.spec.ts`. Report here only what axe can't see.

## 4. Look for opportunities

Steps 2 and 3 find what's wrong. This asks what could be better when nothing is. For the whole journey:

- Which step could disappear, be done in advance, or be filled in from what the app already knows?
- What does the cook still do outside the app: on paper, in their head, or by messaging the other cook?
- What would halve the tap count?
- What should the journey before have handed over, and what could this one hand to the next?

Keep the best five at most. Each names the step it changes and the effort it saves.

## 5. Turn observations into findings

A problem says what a cook is trying to do, what gets in the way, and how you know. An opportunity says what they'd no longer have to do. "I'd have designed it differently" is neither.

Now read the components, DECs, FEATs and non-goals the journey touches. For each candidate:

1. **Reproduce it**, if it's a problem. Rule out a fault in the seed data or the spec.
2. **Is it deliberate?** Search `docs/design-decisions.md`, `docs/non-goals.md` and the FEAT. If so, close it with the reference. If the evidence meets the "Revisit when" clause, put that to the user as a question.
3. **Is it known?** Look in `docs/ux-findings.md`, **Waiting on you** and the FEATs not built. If so, still report and score it, link the existing item, and don't open a second one. If it waits on a decision, put that question to the user in the report.
4. **Score it**, 1 to 3 on each part. The score is your estimate until real use backs it.
   - How often a cook would meet it: 1 rarely, 2 some weeks, 3 most weeks.
   - For a problem, how much it hurts: 1 a moment's irritation, 2 slows or misleads them, 3 stops them or loses their work.
   - For an opportunity, how much it saves: 1 a tap or two, 2 a screen or some typing, 3 a chore they'd stop doing.
5. **Give it a route:**
   - **Bug:** breaks a criterion or plainly malfunctions → `/investigate-bug`
   - **Small fix:** wording, spacing, order, a missing confirmation; touches no DEC, schema or shared piece's contract → batched, as `docs/ux-findings.md`'s header says
   - **Feature:** new or reshaped behaviour → `/feat-spec`
   - **Deliberate:** closed, with its reference

**Rank** problems and opportunities in separate lists. Problems that hurt 3 come first, however rare. Then sort by the two parts multiplied, with ties going to the greater hurt or saving. Something seen in real use goes above an estimate with the same score.

Then look across the findings, earlier journeys' included, for ones that share a cause, and propose one fix for the cause.

## 6. Report

Show the user, in this order:

1. The journey in two sentences: does it work in its situation, and what is the worst part?
2. The problems, numbered: step, problem, evidence (a screenshot or a measurement), score, route and recommendation.
3. The opportunities, numbered on from the problems, in the same form.
4. The shared causes.
5. The counts at each width.
6. What wasn't covered, and why.
7. What only the user can do, as §Notes from real use lists.

Send the screenshots behind the top findings if you have a tool for it. Otherwise give their paths.

Then ask with the AskUserQuestion tool, or in the message if it isn't available: **Record all as recommended**, or **I'll decide by number**. "All" leaves out any finding that would reopen a DEC or a non-goal, or that waits on a decision: ask about each of those as its own question. Ask too which of the user's own checks they'll take on.

## 7. Record

Once the user has decided, write to `docs/ux-findings.md`. If it doesn't exist, create it, add its row to `AGENTS.md`'s docs table, and open it with a header that says:

- what the states mean, as below
- that numbers run on across journeys and are never reused
- how small fixes are done: a fresh session is told "fix UX findings 3, 5 and 8", makes them, runs the **check command** and **screen check** (`AGENTS.md` §Workflow inputs), offers a review by a fresh subagent, and sets each to `fixed <date>` in the same commit

It has a section per journey, holding:

- the date, the counts, and what wasn't covered
- **the seed**: how many recipes, plan days and stock items, and anything unusual
- **the steps**: the normal path as a numbered list, one tap or entry a line, so that a retest can follow it
- the findings: number, problem or opportunity, evidence, score, route, state

| State | Means | Set by |
|---|---|---|
| `open` | accepted, not fixed | this step |
| `fixed <date>` | the fix has landed | the commit that lands a small fix, or a retest |
| `checked <date>` | a retest saw it fixed | a retest |
| `declined: <reason>` | the user said no, in their words | this step |
| `deliberate: <reference>` | a DEC, FEAT or non-goal settles it | this step |

In `docs/session-notes.md`'s **Pick up here**, add each check the user took on to **Waiting on you**, with `since <date>` and what it blocks. If findings are open, add one line under **Next** that points to them, without moving the FEATs already there.

The repo is public. Describe screenshots instead of committing them, and rewrite notes from real use so they hold no names or personal details.

## 8. Commit

Delete the throwaway spec. Check in `git status` that this review's changes are only docs, and leave any other session's edits alone.

Propose one commit, `docs: record the <journey> UX review`, and ask with the AskUserQuestion tool, or in the message if it isn't available: **Commit**, **Commit and push** (say in the option if a push deploys), or **Not yet**. Fixes start in their own sessions, by their routes.

## Notes from real use

This is the strongest evidence, and only the user can gather it. Every report offers:

- **Notes for a fortnight:** each time the app annoys either cook, or they work around it, one line on what they were trying to do and what got in the way.
- **Watching the other cook** do the journey without helping, noting where they pause, go back or ask.
- **A real phone with the deployed app:** the installed app, one-handed reach, lost signal, and any check in **Waiting on you** that this journey covers.

With `notes`, skip steps 1 to 4. Load `docs/ux-findings.md` and ask for the notes if they weren't given. Match each to a finding and rescore it, marking the score as seen in real use. A note that matches nothing becomes a new finding through step 5. Notes about another journey go in that journey's section. Report what changed, then do steps 7 and 8. If the notes complete an item in **Waiting on you**, ask before removing it.

## Retest

With `retest`, load the journey's section. For each `open` or `fixed` finding, find out whether its fix has landed: look in `git log`, and ask about any you can't tell. If none has, say so and stop.

Set up as in step 1, with the recorded seed. Follow the recorded steps, taking the new path wherever a fix changed it, and repeat the awkward state behind each landed finding. Set what is fixed to `checked <date>`, and what isn't back to `open`. Compare the counts with those recorded, and report anything the fixes made worse as a new finding. Then do steps 7 and 8, replacing the recorded counts and steps with the new ones and keeping the old counts beside them.
