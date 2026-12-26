# After a review: notes and retests

For `/ux-review <journey> notes` and `/ux-review <journey> retest`. Step numbers are those in `SKILL.md`. Load the same docs as its step 1 first.

## Notes

Skip steps 1 to 4. Ask for the notes if they weren't given.

1. Match each note to a finding in `docs/ux-findings.md`, if the file exists. Rescore it, and mark the score as seen in real use.
2. A note that matches nothing becomes a new finding through step 5. Set up as step 1 says only if one needs reproducing. What a cook saw is still a finding when you can't reproduce it: say that you couldn't.
3. Put notes about another journey in that journey's section.
4. Report what changed, and ask about new findings, and any that now meet a "Revisit when" clause, as step 6 does.
5. Do steps 7 and 8. If the file is new, or the journey has no review yet, leave its counts, seed and steps as "not walked yet". If the notes complete an item in **Waiting on you**, ask before removing it.

## Retest

1. Load the journey's section. For each `open`, `fixed` or `tracked` finding, find out whether its fix has landed: look in `git log` and at the item that tracks it, and ask about any you can't tell. If none has, say so and stop.
2. Set up as step 1 says, with the recorded seed. Use the same size and number of cooks. Work out its hash again as `SKILL.md` step 7 does. If it differs, or either run had uncommitted seed changes, the sample household may have changed: say what changed (`git diff <recorded hash> HEAD:backend/src/db/seeds`), and don't put a different count down to the fix alone. Follow the recorded steps, taking the new path wherever a fix changed it. Repeat the awkward state behind each landed finding.
3. Set what is fixed to `checked <date>`. Set what isn't back to `open`, or to `tracked` if another item owns it.
4. Compare the counts with those recorded. Report anything the fixes made worse as a new finding.
5. Report, and ask about new findings as step 6 does.
6. Do steps 7 and 8. Record the new counts and steps, and keep the old counts beside them. If no finding is `open` in any journey, delete the line about them from **Next**.
