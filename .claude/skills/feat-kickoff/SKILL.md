---
name: feat-kickoff
description: "Kick off a FEAT: check what it waits on, propose the plan, settle its readings, write no code"
disable-model-invocation: true
argument-hint: "<FEAT number, e.g. 12>"
---

Kick off FEAT-$ARGUMENTS. Write no code in this step.

Load `AGENTS.md`, `docs/feature-specs.md §FEAT-$ARGUMENTS`, the DECs it cites, the cross-feature concerns it threads through, the `docs/gotchas.md` sections for the areas it touches, and `docs/session-notes.md`'s **Pick up here** block with any entry it points to. Leave out the rest of `feature-specs.md`, any part of the product docs the FEAT doesn't cite, and `non-goals.md` unless you're ruling out scope.

Names in bold that this skill doesn't explain, such as **shared pieces**, are defined in `AGENTS.md` §Workflow inputs.

## Before the plan

1. If an entry's work is already committed, close the entry first, as that file's header says. Then read this FEAT's **Status** line in `docs/feature-specs.md`:
   - **Missing:** add `**Status:** Not built.` after its Estimate line, and say so.
   - **`Shipped` or `Removed`:** stop and say so. Go on only if the user says in words that the FEAT is being reopened, and record why in the plan. The line stays as it is until the closing commit.
   - **`Not built`:** go on.
2. Read every item in **Waiting on you** and sort it:
   - **Looks done:** the repo shows it, such as a line in the production log, a commit or a setting in the code. Give that evidence and ask the user to confirm, so the item can come off. Never take one off on your own evidence.
   - **Blocks this FEAT:** the item says so, or this FEAT's dependencies, acceptance criteria, gate check or first deploy need its result.
   - **Still waiting, and unrelated:** give the count, not the list.
3. If an item blocks this FEAT, stop here, with no plan. Name it, say what this FEAT needs from it, and give the user the exact steps to clear it. Go on when the user says it's done, or tells you in words to go ahead without it. Then the plan records what that leaves unproven, and the item stays on the list.

## The plan

Propose:

1. The files you'll touch, grouped by workspace, and confirm that every import fits the workspace table in `AGENTS.md`.
2. The schemas that are new or extended, and where they'll live (**schemas**).
3. The **shared pieces** you'll reuse, and any new helper you're tempted to add.
4. Your answer to each of the FEAT's Readings, framed as a question, plus anything else ambiguous in its acceptance criteria. Flag any reading that would change a DEC.
5. The DECs that constrain the implementation.
6. Schema changes, new dependencies, and new config or secrets.
7. The tests the Definition of done asks for, including the project's **tests to expect**. Name the failure each one would catch.
8. If the FEAT adds or changes a screen: which screens and states the **screen check** will look at.
9. The tier, and what follows from it:
   - The model and effort for `/feat-implement`, mapped through the project's **model tiers**. Keep the FEAT's tier, or move it with the reason when this plan came out bigger or smaller than the spec.
   - The review path: **combined** for Light and Standard, **full** for Careful and Deep. Propose the full path for a smaller FEAT too when it opens a new way in from outside, changes existing rows, or handles a new secret.
10. Standing permission for the review rounds: recommend whether `/feat-implement` may fix findings as recommended without stopping each round, and for how many rounds. The start options below ask for it. Without a yes, by a button or in words, the user decides every round.

Output a numbered checklist the user can approve or amend. If a step only the user can do must come first, give its steps and wait until it's done. Then ask with the AskUserQuestion tool, or in the message if it isn't available, whether to start `/feat-implement $ARGUMENTS`:

- **Start, fix review findings as recommended:** accepts every recommendation, and gives standing permission for the number of rounds the option names. Offer it only when you recommend standing permission.
- **Start, I decide each review round:** accepts every other recommendation.
- **Not yet:** the user amends the plan or answers the questions one by one. Update the checklist, then ask again.

No start option covers a reading that would change a DEC, a question with no recommendation, or a **Waiting on you** item that looks done. Ask each of those as its own question, and don't start until they're answered.

Implementing starts only when the user picks a start option, approves in words, or runs `/feat-implement $ARGUMENTS`. For the first two:

1. If the plan's tier needs another model or effort, offer the switch first.
2. Read `.claude/skills/feat-implement/SKILL.md` and follow it in this session, since the Skill tool can't start it. Its text holds a placeholder for the FEAT number, a dollar sign followed by ARGUMENTS: read it as $ARGUMENTS.
