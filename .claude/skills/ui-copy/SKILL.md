---
name: ui-copy
description: Audit and rewrite the on-screen wording of this app, one screen at a time - over-explained descriptions, AI filler, grammar, unclear errors, inconsistent terms. Use when asked to clean up, shorten, proofread or review UI text, and as a wording check whenever a screen is created or changed.
argument-hint: "<route such as /hod/students | component path | 'next'>"
---

# UI copy: say only what the user needs

The usual fault in this app is not bad words. It is a screen explaining itself. A calculator needs
"+", not "Press + to add two numbers". Most fixes are deletions.

House rules win over general UX-writing advice: CLAUDE.md "UI language" and DESIGN.md section 17.
In particular buttons, titles, labels and tabs are **Title Case** here.

## Workflow

1. **List the text.** For a route (in Git Bash prefix `MSYS_NO_PATHCONV=1`):
   `node .claude/skills/ui-copy/scripts/scan-copy.mjs --screen /hod/students`
   For components: `--files <paths>` (flagged only). For "next": run with no arguments and take the
   wordiest file with no uncommitted changes (`git status`).
2. **Read the code around each text** before changing it. You must know what the control does and when
   the text shows. The flags are hints: judge every text, flagged or not.
3. **Decide per text: delete, shorten, fix or keep** (tests below).
4. **Search tests and callers** for the old string (`grep -rnF "old text" src tests`). Update a test that
   asserts wording. If code compares against the string, leave it and report it.
5. **Edit text only.** No logic, layout, class or prop changes, except removing an element left empty by
   a deletion (and its unused import).
6. **Verify:** `--files` on what you changed, eslint on those files, the tests that mention them, and
   `npx tsc --noEmit`.
7. **Report** a before / after table, with anything kept on purpose or needing the user's decision.

Work on one screen, or one shared component, per change so it can be reviewed. A shared component
changes every screen that uses it: say which.

## Delete when

- It describes the visible control: "Click a row to edit it", "Use the filters below to narrow the list".
- It repeats the title: "Sections" / "Create and manage sections."
- It explains what every user of this screen already knows from their job.
- It describes how the software works inside: syncing, sessions, records, "automatically".
- It reassures without a fact, or the same fact is elsewhere on the screen.

## Keep (shorten, never drop)

- Consequences: what is deleted, locked, sent, charged, or cannot be undone.
- Rules the user cannot see: limits, formats, deadlines, who approves, what is skipped.
- Why something is disabled, empty or refused, and the next step.
- `aria-label`, `alt` and field labels. Screen readers need them.

If you cannot tell whether a fact matters, keep it and list it for the user. Never invent a rule,
number or behaviour to make a sentence read better.

## Write

| Element | Pattern | Example |
|---|---|---|
| Page description | None, or one sentence with a fact the title lacks | "Detained students are not promoted." |
| Button | Verb + object | "Save Marks" |
| Help text | The rule, at most 20 words | "PDF, up to 5 MB." |
| Empty state | What is missing + next step | "No blocks yet. Add a block." |
| Error | "Unable to [verb] [object]." + reason or next step | "Unable to save the marks. Try again." |
| Success | "[Object] [past verb]." | "Marks saved." |
| Confirm | Action + consequence | "Delete this block? Its rooms are deleted too." |

- Use plain words, active voice and one idea per sentence. No " - " or em dash joining two sentences, no "!".
- Name the thing ("period", "request"), not "data", "item" or "entry". Use one name per concept everywhere.
- Use respectful wording: "Allowed IPs" not "whitelisted", "Chairperson" not "Chairman". "Handicapped"
  becomes "Differently Abled", but check first: import column headers must keep matching the files
  colleges already have.

## Never reword

- WhatsApp templates (`src/lib/whatsapp/**`): the text must match the approved template exactly.
- Excel / CSV column headers, enum values, status keys, audit action names, Firestore field names.
- Legal, payment-gateway and statutory wording, certificates, offer letters: propose, do not edit.
- Text typed by users or stored in Firestore.
