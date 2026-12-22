---
name: investigate-bug
description: "Investigate a bug: check the gotchas, form a hypothesis, propose an experiment, then fix it behind a failing test"
disable-model-invocation: true
argument-hint: "<one-line bug description, with repro steps if known>"
---

Bug: $ARGUMENTS

Treat the repro and suspected surface as unknown unless the description gives them.

Grep `docs/gotchas.md` for the error text first. Then load `AGENTS.md`, the DECs for the surface, `docs/session-notes.md`'s **Pick up here** block with any entry it points to, and the failing code. Read `docs/feature-specs.md` only to re-check acceptance criteria.

## Before the fix

Don't fix yet. Propose:

1. The smallest set of files to read to confirm or refute your hypothesis.
2. Your hypothesis in one sentence, plus one alternative you haven't ruled out.
3. The cheapest experiment whose result would falsify it.
4. Whether the bug suggests a DEC needs revisiting (yes or no, and which).
5. The test that will reproduce it: which file, and what it will assert.

Then ask with the AskUserQuestion tool, or in the message if it isn't available:

- **Go ahead:** run the experiment. If the hypothesis holds, make the fix; if not, come back with a new proposal.
- **Change the approach:** the user says what to do differently.

Wait for the user's go before changing code. Going ahead doesn't approve changing a DEC: if item 4 says yes, ask about it as a separate question at the same time. If the fix will span sessions, open an entry in `docs/session-notes.md` and point **In flight** at it.

## The fix

1. Write the test first, and run it against the code as it is. Show it failing, for the reason your hypothesis gives. If it passes, or fails for another reason, the hypothesis is wrong: go back to the proposal.
2. Fix the cause, with the smallest change that does it.
3. Show the same test passing, then run the **check command** (`AGENTS.md` §Workflow inputs). The test stays.

Some bugs can't be reproduced in a test: a real phone, a production setting, a third party's answer. Say so before the fix, with the reason, and give the probe that shows the bug now and will show it gone.

Then say whether the cause earns a `docs/gotchas.md` entry, a guard, or a comment where it bites, and add it in the same commit. If the same mistake could be sitting elsewhere, search for it and list what you find.

Then propose a commit message, and ask with the AskUserQuestion tool, or in the message if it isn't available: **Commit**, **Commit and push** (say in the option if a push deploys), **Review first** (by a fresh subagent, then ask again; offer it for anything bigger than a small fix), or **Not yet**. Commit only when the user says to.
