---
name: feat-spec
description: "Turn a new feature idea into a FEAT spec and any DECs it needs, by grilling the user first; write docs only, no code"
disable-model-invocation: true
argument-hint: "<the idea, in a sentence or two>"
---

The user has a new feature idea: $ARGUMENTS

Turn it into a FEAT spec ready for `/feat-kickoff`. Write docs only, never code, and commit nothing until the user says to.

Load `AGENTS.md`, `CONTEXT.md`, `docs/non-goals.md` if it exists, and `docs/session-notes.md`'s **Pick up here** block. From `docs/feature-specs.md` read only the opening conventions, the model tiers, the cross-feature concerns' headings, and the two most recent FEATs as a model of the layout. Read a DEC or an older FEAT only when the idea touches it.

## 1. Grill

Call the Skill tool for `grilling`, and run its interview on the idea until the user confirms you share one understanding of it. In the interview, also settle:

- **Fit:** which DECs, non-goals and cross-feature concerns the idea touches. An idea that contradicts a DEC or crosses a non-goal is a question for the user, never a quiet amendment.
- **Size:** if the idea is bigger than the project's usual FEAT, propose how to split it, one FEAT per piece that ships on its own.
- **Words:** each new term the feature brings, and whether `CONTEXT.md` already has a word for it.
- **Edges:** limits, defaults, what happens when it fails, and what it must not do. These are what a later spec most often loses, so pin each one to a number or a sentence the user agreed.

Record nothing in files during the interview: answers still move, and the DEC, FEAT and terms must be written in one consistent pass. Instead, every few rounds, and whenever the user asks, post a **Settled so far** summary in the chat: each agreed answer in one line, in the user's wording, with any later answer that replaced an earlier one shown as replaced. If the session ends early, that summary is what the user pastes into a new one, so keep it complete enough to carry on from.

## 2. Write

Once the user confirms, write:

1. **DECs.** A new DEC for each decision that's hard to reverse, would surprise a reader without its context, or chose between real alternatives. Number it after the last DEC and copy the layout of the most recent one. When the idea changes an earlier DEC, add an amendment line to it, dated, naming the new DEC or FEAT.
2. **The FEAT.** Number it after the last FEAT, and copy the layout of the most recent one, section for section. Its **Status** line reads `Not built.`. Acceptance criteria are plain bullets, each one a check someone could run. Every limit, default and "must not" from the interview appears in the criteria or the notes, in the words the user agreed. Readings the interview left open go in as questions for kick-off. Cite each DEC it follows.
3. **Concerns.** Add the FEAT to each cross-feature concern it threads through, in that concern's **Threads through** line.
4. **Terms.** Add each new agreed term to `CONTEXT.md`, in its existing format.
5. **Ranges.** Update the FEAT and DEC ranges in `AGENTS.md`'s docs table.
6. **Pick up here.** Add the FEAT to **Next** or after it, in the order the user wants it built.

## 3. Check and hand over

- Re-read the FEAT against the interview. Ask about any answer it doesn't carry, rather than leaving it out.
- Report what you wrote, file by file, and the decisions you made that the user didn't: each a numbered question with your recommendation.
- Propose one commit, `docs: scope <the feature> (DEC-nn, FEAT-nn)`. Once the numbered questions are answered and the answers are written in, ask with the AskUserQuestion tool, or in the message if it isn't available: **Commit**, **Commit and push** (say in the option if a push deploys), or **Not yet**. Commit only when the user says to.
- Say that the build starts in a fresh session with `/feat-kickoff <n>`.
