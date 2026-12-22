---
name: feat-review
description: "Review the current diff against a FEAT and its DECs, and for what could go wrong. Best run in a fresh session"
disable-model-invocation: true
argument-hint: "<FEAT number, e.g. 12>"
---

Review the current diff against `docs/feature-specs.md §FEAT-$ARGUMENTS` and the DECs it cites. The diff is the uncommitted changes, untracked files included; if the tree is clean, ask which commits to review.

If `/feat-implement` started you as its reviewer subagent, you are the independent review, and your prompt gives the round and the previous round's reviewed tree: skip the next paragraph, edit nothing, and end with the findings list as your final message. The session that implemented records the round in the entry.

If this session wrote the change, say so before starting: a reviewer that didn't write the code catches more, so suggest running `/feat-review $ARGUMENTS` in a fresh session. This round's number is one more than the entry's latest round, and the previous round's reviewed tree is the one that round records. Before reading the diff, run `.claude/scripts/tree-hash.sh` and keep its output as this round's reviewed tree.

Load `AGENTS.md`, the FEAT, the DECs it cites, `docs/non-goals.md`, the FEAT's `docs/session-notes.md` entry and the diff. Read the product docs only for the sections the FEAT cites, and the **reference repo**, where the project names one, when a finding turns on how it does something. Names in bold that this skill doesn't explain are defined in `AGENTS.md` §Workflow inputs.

The entry holds the approved kick-off plan, the readings agreed at kick-off, earlier review rounds and the findings the user declined in them, with reasons. Treat those as settled unless the code they cover has changed since.

## Delta and late

From round 2, review the whole diff, the **delta** first: the change since the previous round's reviewed tree, listed by `git diff --stat <previous tree> $(.claude/scripts/tree-hash.sh)` (drop `--stat` for a file's lines). Mark each finding **delta** when it is in that change, or **late** when it is in code an earlier round reviewed and nobody has touched since. If the entry records no previous tree, or git no longer has it, mark every finding delta and say why.

## Areas

For each area, report findings with a severity (blocker / suggest / note):

1. **DECs and readings:** for each cited DEC and agreed reading, does the diff follow it?
2. **Shared pieces:** were the existing ones used? Look for the project's **signs one was bypassed**, and for a copy of something a shared piece already does.
3. **Rules:** walk `AGENTS.md`'s Rules, Ask first and Never lists. Any hits?
4. **Acceptance criteria:** for each one, point at the code or test that meets it.
5. **Failure modes:** take each write, job, outbound call, endpoint, parser and migration the diff adds or changes, and ask what happens when it goes wrong:
   - **Two at once.** Can two requests, jobs or machines interleave here? What stops them: a lock, a unique constraint, a transaction? Are locks always taken in the same order?
   - **Twice.** Is it safe when a retry, a redelivered message or a double tap runs it again?
   - **Half way.** If it throws, times out or the process dies between two steps, what is left behind? Does anything swallow the error, or report success?
   - **Hostile or odd input.** Who can reach this endpoint or parser, and what does it do with the largest, emptiest or strangest input? What do its errors and logs give away?
   - **The real service.** Would the real provider accept this request? A fake adapter says yes to schemas, sizes and options that the real one refuses.
   - **Migration.** Does it fail on rows that already exist, hold a lock on a busy table, or break the version still running while the new one deploys?

   Give each finding the sequence that goes wrong, step by step ("A reads, B writes, A overwrites B"). A worry with no sequence is a note.
6. **Test quality:** for each test the diff adds or changes, would it fail if the behaviour it names broke? Look for:
   - an assertion that also passes on an empty, skipped or unrelated result
   - an expected value worked out by the same logic as the code, or copied from its output
   - a mock or fixture that decides the answer
   - a criterion, boundary or failure path from area 5 with no test at all

   Name the change to the code that the test would miss. A finding with no such change is a note.
7. **Non-goals:** does anything drift into `docs/non-goals.md`, or past the approved plan?
8. **Docs and comments:** does the diff leave a comment, a spec line or an `AGENTS.md` line untrue? The FEAT's **Status** line isn't one: it stays `Not built` until the closing commit.
9. **Suppressions:** every `eslint-disable`, `@ts-expect-error`, `@ts-ignore` or `prettier-ignore` is a finding.
10. **Private data:** does the diff, a fixture or the commit message hold a real address, name, key or personal detail?

## Review and verify together

Only when your prompt says "Review and verify". After the areas, gather the verify evidence on the same tree: run the **check command** once, then do steps 1 to 4 of `.claude/skills/feat-verify/SKILL.md` under "Gather the evidence". Area 4 above is then covered by that evidence. Report a failing criterion as a blocker in the findings list, and add the **pass record** after the counts line. The pass record counts as the verify pass only if this round is clean.

## Findings list

Number the findings, and give each:

- its severity, and from round 2 whether it is delta or late
- its area, `file:line`, the problem, and the recommended fix
- **decision needed** when the fix would touch `AGENTS.md`'s Ask first lists, contradict or settle a DEC, change the schema beyond the plan, or needs a choice between approaches
- **repeat**, naming the round, when it matches a finding an earlier round fixed or declined: a fix regressed, or the code under a declined finding changed

End with one line: the counts of blockers, suggests and notes, and the blockers and suggests by area (for example "1 blocker, 2 suggests, 3 notes; failure modes 2, tests 1").

Output the findings list, and make no edits until the user decides on it.

A reviewer subagent stops there and asks nothing. When the user ran this skill and there are findings, ask with the AskUserQuestion tool, or in the message if it isn't available: **Fix all as recommended**, or **I'll decide by number**. "All" leaves out every finding marked **decision needed** or **repeat**, and every one with no clear recommended fix. Say which those are, and ask about each as its own question, in the same call where they fit (four at most). For a **repeat**, offer a different shape beside the patch.

Then:

1. Record the round in the entry: its number, the date, the reviewed tree, each finding fixed, and each declined with the user's reason.
2. If the user asks this session to apply fixes, by a button or in words, apply them and run the check command until it passes. If the fixes changed code, the next round is `/feat-review $ARGUMENTS` in a fresh session: say so and stop.
3. If nothing is left to fix, `/feat-verify $ARGUMENTS` comes next. If this session wrote any of the change's code, say to run it in a fresh session. Otherwise offer **Verify now** and **Not yet**. Verify now means reading `.claude/skills/feat-verify/SKILL.md` and following it here. Its text holds a placeholder for the FEAT number, a dollar sign followed by ARGUMENTS: read it as $ARGUMENTS.

Never commit from this skill.
