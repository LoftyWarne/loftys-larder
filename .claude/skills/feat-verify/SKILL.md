---
name: feat-verify
description: "Gather the evidence that a FEAT's acceptance criteria pass, without changing code, then close it when told to commit"
disable-model-invocation: true
argument-hint: "<FEAT number, e.g. 12>"
---

FEAT-$ARGUMENTS is reported implemented. Gather the evidence without changing code.

Load `AGENTS.md`, `docs/feature-specs.md §FEAT-$ARGUMENTS`, and the FEAT's `docs/session-notes.md` entry, which holds the approved kick-off plan. Read code only as far as the evidence needs. Names in bold that this skill doesn't explain are defined in `AGENTS.md` §Workflow inputs.

## Is this tree ready?

- Run the **check command** on the tree as it stands, and use that output, never an earlier run. If it fails, stop and report the failure: the next step is a fix, not a verify pass.
- Read the entry's latest review round, and run `.claude/scripts/tree-hash.sh`. If its output is that round's reviewed tree, go on. If it differs, list the change with `git diff --stat <reviewed tree> $(.claude/scripts/tree-hash.sh)`, and go on only when one of these holds:
  - only files under `docs/` or Markdown files at the root changed
  - the round was clean, the entry says which of its notes were fixed afterwards, and the change holds those fixes and nothing else
  - the entry records the user's waiver, in their words, of the review of that change: name the waiver in your report
- Otherwise stop and say so: `/feat-review $ARGUMENTS` comes first, in a fresh session. Stop too if a finding from that round is neither fixed nor declined, or if the round records no reviewed tree and fixes came after it.

## Gather the evidence

1. For each acceptance criterion, give the evidence that it passes: a test name and file, or a manual probe and its output.
2. Flag each criterion you couldn't verify, and why. A criterion that fails is a finding: report it and fix nothing.
3. **Screens.** If the FEAT adds or changes a screen, run the project's **screen check**. Write the images to a new folder outside the repo, open each one, and compare it with the acceptance criteria and the spec's description of that screen. Look at a phone width and a desktop width, and at the empty, full and error states the FEAT has. Check that the right things are there, that nothing is clipped, overlapping or out of line with its neighbours, and that the wording matches. Give each image's path and what it shows. A mismatch with the spec is a failing criterion; something that only looks wrong is a question for the user. If you can't run the screen check, the record says "screens not checked", and why.
4. Run what you can of the FEAT's manual verification and gate check, and name the **steps only the user can do**. A lint probe through `eslint --stdin` must name an existing file in `--stdin-filename`: the type-aware parser refuses a path that isn't on disk. On a later pass, re-run everything you can run yourself. The entry says when each step that needed the user last passed and on which commit: ask whether to repeat one when the code it covers has changed since.
5. Note any drift from the kick-off plan and its reason.
6. Record this pass in the entry: the tree it verified (`.claude/scripts/tree-hash.sh`), that tree's code hash (`.claude/scripts/tree-hash.sh --code`), which criteria pass, which fail, which wait on the user, what the screen check showed, and each user-run step's result and commit.
7. If every criterion passes or waits only on a user step, propose one commit message, starting from the one in the Definition of done. Its body summarises the entry's agreed readings and drift, because the commit closes the entry. If any criterion fails, propose no commit, and say that the next round is a fix, the check command, a fresh `/feat-review $ARGUMENTS`, then `/feat-verify $ARGUMENTS` again.

Don't change the FEAT's **Status** line: only the commit that closes it does.

## Closing the FEAT

Don't ask to commit while a criterion fails. Once the report is given, every question in it is answered and a commit message is proposed:

- Run `.claude/scripts/tree-hash.sh --code`. If its output differs from the pass's code hash, code changed after the pass: verify again before asking, unless the user waives that in words.
- Ask about any **Waiting on you** item this FEAT's work shows is done.

Then ask with the AskUserQuestion tool, or in the message if it isn't available:

- **Commit:** name any user step still waiting.
- **Commit and push:** the same, and say in the option if a push deploys.
- **Not yet:** say that `/feat-verify $ARGUMENTS` in a fresh session verifies again after a user step.

In a cloud session, both commit options also say that closing pushes a row to the private `brain` repo.

Only when the user says to commit, by a button or in words:

1. Run `.claude/scripts/tree-hash.sh --code`. If its output differs from the pass's code hash, code changed after the pass: verify again first, unless the user waives that in words; record the waiver in the entry and name it in the commit body.
2. Close the entry as `docs/session-notes.md`'s header says. That includes setting the FEAT's **Status** line, and checking **Waiting on you**: add this FEAT's user steps, and take off any item the user confirmed is done. Status says `Shipped` even while user steps wait: those live on **Waiting on you**.
3. Commit, and push only if the user asked for that too.
4. Log the run. If `~/Projects/brain/scripts/feat-run.py` exists, run it from this repo, with the values from the entry:

   ```bash
   python3 ~/Projects/brain/scripts/feat-run.py $ARGUMENTS --tier <tier> --path <full or combined> --rounds <blockers and suggests per round, e.g. 4,1,0> --areas "<the same by area>" --verify <pass, or what failed> --waived "<what, or none>"
   ```

   It adds one row to the brain's log, outside this repo. If the script isn't there, as in a cloud session:

   1. Attach the user's private `brain` repo with push access, now and not earlier in the session, and clone it beside this repo, never inside it. The option the user chose covers this and the push, so don't ask again; if a tool asks for permission, the user answers it. Attaching a repo can turn this project's settings off, so keep attribution trailers out of any later commit yourself.
   2. From this repo, run the same command with the clone's `scripts/feat-run.py` and `--dry-run`. It prints how many sessions it counted. If the entry shows that part of the FEAT ran in another session, such as a kick-off, review or verify pass on another machine, add `--partial`.
   3. Run it again with `--push` in place of `--dry-run`. It commits and pushes one row to `brain`'s `main`. Change nothing else in the clone.
   4. Say whether the row was pushed, with its cost and minutes, and whether they're partial. If a step fails, don't work around it. Say what failed, and tell the user to run `git -C ~/Projects/brain pull --ff-only` on their own machine, then:
      - if the script printed the row, check that `feat-runs.md` doesn't have it already, and paste that row in as the last line. Give them the row
      - if it didn't, run the first command from this repo's folder. Give it to them filled in
5. End by asking: "Anything about how you work worth a `/note`?"
