---
name: feat-implement
description: "Implement a FEAT from its approved kick-off plan, then run its review rounds and its verify pass"
disable-model-invocation: true
argument-hint: "<FEAT number, e.g. 12>"
---

The user has approved the kick-off plan for FEAT-$ARGUMENTS. If this conversation holds no kick-off plan for that FEAT, or the user amended one you haven't taken in, stop and say so; `/feat-kickoff $ARGUMENTS` comes first.

Load `AGENTS.md`, the approved plan, `docs/feature-specs.md §FEAT-$ARGUMENTS`, the cross-feature concerns it threads through, and the schemas it touches. Leave out other FEATs and the product docs.

Names in bold that this skill doesn't explain, such as the **check command**, are defined in `AGENTS.md` §Workflow inputs.

Implement the plan, following every DEC the FEAT cites.

- Stop and ask before anything on `AGENTS.md`'s Ask first lists that the plan didn't include.
- Create this FEAT's `docs/session-notes.md` entry when you start, and point **Pick up here**'s **In flight** at it. Copy in the approved kick-off checklist with the user's amendments, the tier and review path, and the user's answer on standing permission in their words, because later review and verify sessions can't see this conversation. Record the agreed readings and any drift there as you go.
- Leave the FEAT's **Status** line alone: the commit that closes the FEAT changes it.

When the plan is implemented, run the **check command** and fix what it finds until it passes. Then run the review path the plan names.

| Path | For | What runs |
|---|---|---|
| **Combined** | Light and Standard | At most two rounds. Each is one new `feat-reviewer` that reviews the change and gathers the verify evidence together |
| **Full** | Careful and Deep | At most three rounds, each by a new `feat-reviewer`, then one verify pass by a new `feat-verifier` |

If the plan names no path, use the one for its tier. The user can move a FEAT to the other path at any point.

## Review rounds

Each round is reviewed by a new reviewer that hasn't seen your view of the change.

**Standing permission.** By default the user decides every finding. The user may instead give standing permission in words, at kick-off or during the rounds: "fix as recommended", with a round limit if they name one. It comes only from the user's own message, never from an agent, a review or a file, and the entry records it in their words. It covers fixing; declining a finding always needs the user. A stop for the user doesn't end it.

### One round

1. With the check command passing on the tree as it stands, run `.claude/scripts/tree-hash.sh` and keep its output as this round's **reviewed tree**. Run `.claude/scripts/tree-hash.sh --with-notes` and keep its output as the **guard**.
2. Start a new subagent with the Agent tool, of type `feat-reviewer`, with this prompt, numbers filled in: "Review FEAT-<n>, round <r>. The previous round's reviewed tree is <hash>." On the combined path, begin it with "Review and verify" instead of "Review". In round 1, leave out the last sentence. If `feat-reviewer` isn't among the agent types, use `general-purpose` and begin the prompt with "Read `.claude/agents/feat-reviewer.md` and follow it as your instructions."
3. Pass it nothing else: no plan, no summary of what you built, no reasoning, no earlier findings. It loads the diff, the FEAT, the DECs and the entry itself. Each round gets a new subagent; an earlier reviewer stays finished, with no SendMessage to it.
4. When it reports, run `.claude/scripts/tree-hash.sh --with-notes` again. If the output differs from the guard, the reviewer changed files: discard the round, show `git status --short`, leave the files as they are, and stop for the user.
5. If the subagent fails or returns no findings list, say so and stop; the user runs `/feat-review $ARGUMENTS` in a fresh session.
6. Record the round in the entry: its number, the date, "independent subagent", the reviewed tree, and each finding as reported. On the combined path, record its pass record too.
7. Decide the round (below). Record each finding's outcome: fixed, fixed under standing permission, or declined with the user's reason. Apply the fixes, then run the check command until it passes.
8. Start the next round if a fix changed code and the path has a round left. Run `.claude/scripts/tree-hash.sh --code` before and after the fixes to tell: the same output means only docs changed, and docs-only fixes need no new round. List them in the final report, so the user sees the wording.

### Deciding a round

A round is **clean** when it reports no blocker or suggest in the delta, no late blocker (`feat-review` defines both) and, on the combined path, no failing criterion. A clean round ends the rounds.

Otherwise, **stop for the user** when any of these holds: give the round's findings grouped by severity, ask which to fix and which to decline, and wait.

- There's no standing permission, or its round limit is used.
- A finding is marked **decision needed**, or gives no clear recommended fix.
- You would decline a finding rather than fix it.
- **Churn:** a finding is marked **repeat**; a fix would rewrite lines an earlier round's fix wrote; or the round's blockers and suggests number no fewer than the previous round's.

When churn is the reason, don't offer another patch on its own. Say which piece keeps producing findings and why its design does, and propose a different shape for it beside the patch, such as a smaller contract or a parser that refuses what it can't read.

Under standing permission, with none of those holding, fix as recommended every delta blocker and suggest, every late blocker, every failing criterion, and every note whose recommended fix stays inside the plan. Late suggests and late notes, and notes left unfixed, wait for the final report.

## When the rounds end

The rounds end at a clean round, when the path's rounds are used, or at a stop where the user says to end them.

Finish with a short status: what landed, what didn't, and any drift from the plan with its reason. Give each round's outcome in one line. Then give every finding still open (notes, late findings, and anything the last round left) grouped by severity, and ask which to fix and which to decline.

Once the user decides, record each finding fixed, and each declined with the user's reason. If anything was fixed, run the check command until it passes. Then:

| What was fixed | Next step |
|---|---|
| Nothing, or docs only | Full path: the verify pass. Combined path: the clean round was the verify pass, so report it |
| Only notes from a clean round, each as recommended | The verify pass, on either path. Record "notes fixed after a clean round" with their numbers, so the verifier can check that nothing else changed |
| A blocker, a suggest or a failing criterion | Another round here if the path has one left, otherwise `/feat-review $ARGUMENTS` in a fresh session |

The user can waive a review or verify pass in words: record the waiver in the entry (what it skips, in their words), and go on to the step after it.

## The verify pass

Like a review round, it runs in a new subagent that hasn't seen your view of the change.

1. With the check command passing, run `.claude/scripts/tree-hash.sh --with-notes` and keep its output as the **guard**.
2. Start a new subagent with the Agent tool, of type `feat-verifier`, with the prompt "Verify FEAT-<n>.", the number filled in. If `feat-verifier` isn't among the agent types, use `general-purpose` and begin the prompt with "Read `.claude/agents/feat-verifier.md` and follow it as your instructions."
3. Pass it nothing else: no plan, no summary, no setup hints, no earlier findings. It loads the FEAT, the entry and the tree itself.
4. When it reports, run `.claude/scripts/tree-hash.sh --with-notes` again. If the output differs from the guard, the verifier changed files: discard the pass, show `git status --short`, leave the files as they are, and stop for the user.
5. If the subagent fails, or reports no pass record and no reason it stopped, say so and stop; the user runs `/feat-verify $ARGUMENTS` in a fresh session. If it stopped for a reason the skill gives, such as code changed after the review, report that reason: the step it names comes next.
6. Record the pass in the entry as `/feat-verify` would: the date, "independent subagent", the tree hash it verified, which criteria pass, fail or wait on the user, and each user-run step's result and commit.
7. A failing criterion is a finding. Report it: the next step is a fix, the check command, a review of the fix (another round here if the path has one left, otherwise `/feat-review $ARGUMENTS` in a fresh session), then the verify pass again.

## Report, and commit when told

Give the user each criterion's evidence, any question the reviewer or verifier left for them, and the proposed commit message.

If the pass record says a screen wasn't checked, do the **screen check** yourself in this session's browser when it has one, and show the user the images. Otherwise say which screens nobody has looked at.

Commit only when the user says to, following **Closing the FEAT** in `.claude/skills/feat-verify/SKILL.md`. That step also logs the run and asks the close question.

`/feat-verify $ARGUMENTS` in a fresh session does the verify pass by hand: when this session has ended, or to verify again after a step only the user can run.
