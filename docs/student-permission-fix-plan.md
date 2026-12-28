# Student permissions: plan to release and clear the remaining bugs

Status on 28/12/2026. Done in the working tree, not committed: Honors / Minor sync, retry of unfinished attendance updates, Class Representative access removed, class-specific holidays and Mid exam days.

## Dependency graph

An arrow means "must finish first". Boxes with no path between them can be done in parallel.

```mermaid
flowchart TD
  subgraph W0["Wave 0 - release what is done"]
    R1["R1 Review and commit permission files"] --> R2["R2 Deploy the 2 faculty guide indexes"]
    R2 --> R3["R3 Deploy the app"]
    R3 --> R4["R4 Apply the proof due date backfill"]
    R3 --> R5["R5 Confirm the attendance tally was rebuilt"]
  end

  subgraph W1["Wave 1 - small, independent"]
    B1["B1 Dates in messages"]
    B2["B2 Audit entry on revoke after rejected proof"]
    B3["B3 Student search and roster limit"]
    B4["B4 Tally check script counting rule"]
    B5["B5 On Duty day index exemption"]
  end

  subgraph W2["Wave 2 - attendance behaviour"]
    D1{"D1 Decide: keep or remove on withdrawal"} --> B6["B6 Withdrawal asks keep or remove"]
    B7["B7 Section change after approval"]
    B8["B8 Gate pass and unit updates reach Honors / Minor"]
  end

  subgraph W3["Wave 3 - scale and repair"]
    B9["B9 Faster large group approval"]
    B10["B10 Repair old Honors / Minor marks"]
  end

  R3 --> W1
  B7 --> B9
  B6 --> B9
  R3 --> B10
  W2 --> T["T Browser walkthrough and end-to-end tests"]
  W3 --> T
  D2{"D2 Decide: are permanent proof links acceptable"} -->|No| B11["B11 Signed-in proof download"]
  B11 --> T
```

## Release steps (Wave 0)

| Id | What | How to know it worked |
|---|---|---|
| R1 | Commit only the permission files. The working tree also holds unrelated changes. | `git show --stat` lists permission, approvals, On Duty and Class Representative files only |
| R2 | `firebase deploy --only firestore:indexes`. Answer **No** if it offers to delete indexes that are only on the live project. | Both `payload.guideUid` indexes show as enabled; a faculty guide can open Involving Me |
| R3 | Deploy the app | Retry banner and Class Representative menu behave as described |
| R4 | `npx tsx --env-file=.env scripts/backfill-proof-due.mts --apply` (30 requests on 28/12/2026) | A second dry run reports 0 |
| R5 | All 4 colleges are marked tally-ready. If `ATTENDANCE_TALLY` is on and they were built before 22/12/2026, rebuild so On Duty counts. | A student's percentage matches the class register |

## Bugs

| Id | Bug | Change | Files | Check | Size |
|---|---|---|---|---|---|
| B1 | Messages show YYYY-MM-DD | Use `dmy` in both `summary` helpers and the edit clash message | `notifications.ts`, `proofAfter.ts`, `edit.ts` | Unit test on the message text | S |
| B2 | No audit entry when revoking after a rejected proof | Write the audit entry before the early return | `kind.ts` | Emulator test reads `permissionAudit` | S |
| B3 | Search misses students; roster stops at 300 silently | Read more than 20 before filtering to Regular; return `truncated` and show it | `student-lookup/route.ts`, `StudentPicker.tsx` | Route test with 20 non-regular matches first | S |
| B4 | Tally `check` still leaves On Duty out of held and attended | Count it as both | `scripts/attendance-tally.mjs` | `check` reports no differences | S |
| B5 | One On Duty document per college per day may hit the index-entry limit | Exempt `byStudent` from single-field indexing | `firestore.indexes.json` | Index exemption visible in the console; needs a deploy | S |
| B6 | HOD / Principal withdrawal of a proof-pending request removes past days without asking | Reuse the revoke keep / remove choice (needs D1) | `proofAfter.ts`, `useRequestActionDialog.ts` | Emulator test for both choices | M |
| B7 | After a section change, revoke looks only in the old section | Add the students' current sections to the session targets | `kind.ts` | Emulator test: approve, move, revoke | M |
| B8 | Gate pass and unit releases skip Honors / Minor | Use `existingSessions` in the other release functions | `onDuty.ts` (other modules) | Extend the programme emulator test | M |
| B9 | Large group approval runs one item at a time | Run session transactions and notifications a few at a time | `onDuty.ts`, `notifications.ts` | Time a 500-student approval on the emulator | M |
| B10 | Marks missed before the fix stay wrong | Dry-run script that re-applies approved permissions to `programmeAttendance` | new script | Dry run lists changes; a second run after apply lists none | M |
| B11 | Proof links open without sign-in and never expire (only if D2 is No) | Serve proof through a signed-in route and drop the download token | upload route, new proof route, `RequestCard.tsx` | Signed-out request is refused | L |

Sizes: S under half a day, M about a day, L two days or more. These are rough estimates for a person.

## Decisions needed

- **D1:** When an HOD or Principal withdraws a permission that is waiting for proof, should attendance already recorded be kept, removed, or chosen each time? Suggested: chosen each time, as revoke does.
- **D2:** Are permanent proof links acceptable for medical documents? Suggested: no, if medical letters are uploaded.
