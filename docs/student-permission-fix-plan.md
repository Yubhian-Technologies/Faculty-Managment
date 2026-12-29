# Student permissions: plan for the remaining bugs

Updated 28/12/2026. Commit `8ab5cbc46` (Honors / Minor sync, retry of unfinished updates, class holidays, no Class Representative access) is pushed, not deployed. The faculty guide indexes are live and the proof due dates are filled in.

Proof links are left as they are (decided 28/12/2026), so bug 3 is not planned.

Bugs 1, 4, 8 and 10 are fixed and pass on the emulator (28/12/2026). They are not deployed.

Bugs 2, 5 and 6 are built (29/12/2026). Bug 5 takes effect when the indexes are deployed, and bug 6 when the repair script is run.

## Dependency graph

An arrow means "must finish first", usually because both boxes edit the same file. Boxes with no path between them can be done in parallel.

```mermaid
flowchart TD
  subgraph G0["Gate 0 - release what is pushed"]
    R1["R1 CI green"] --> R2["R2 Deploy the app"] --> R3["R3 Browser walkthrough"]
    R2 --> R4["R4 Tally check against registers"]
  end

  R3 --> B1
  R3 --> B8
  R3 --> B9
  R3 --> B11

  subgraph W1["Wave 1 - small, in parallel"]
    B1["1 Section change after approval<br/>kind.ts"]
    B8["8 Dates in messages<br/>notifications.ts, edit.ts, proofAfter.ts"]
    B9["9 Student search and section list<br/>student-lookup"]
    B11["11 Tally check script<br/>attendance-tally.mjs"]
  end

  subgraph W2["Wave 2 - attendance behaviour"]
    B10["10 Audit entry after rejected proof<br/>kind.ts"]
    D1{"Decide: withdrawal keeps<br/>or removes past days"} --> B4["4 Withdrawal asks keep or remove<br/>proofAfter.ts"]
    B7["7 Gate Pass and Unit updates<br/>reach Honors / Minor, onDuty.ts"]
  end

  B1 --> B10
  B8 --> B4

  subgraph W3["Wave 3 - scale and repair"]
    B5["5 On Duty record size limit<br/>firestore.indexes.json"]
    B2["2 Faster large group approval<br/>onDuty.ts, notifications.ts"]
    B6["6 Repair old Honors / Minor marks<br/>new script"]
  end

  B7 --> B2
  B8 --> B2
  B1 --> B6
  R3 --> B5

  B4 --> T["Final gate: regression tests,<br/>500 student load test, walkthrough"]
  B10 --> T
  B2 --> T
  B5 --> T
  B6 --> T
  B9 --> T
  B11 --> T
```

## Gate 0: release

| Id | What | Done when |
|---|---|---|
| R1 | Commit the pending `checkOutBlockers/sources.ts` change and fix the Exam Cell menu test (neither is in this module) | CI passes on the branch |
| R2 | Deploy the app | The new build is live |
| R3 | As student, HOD and faculty guide: raise, approve, upload proof, verify, revoke, withdraw | Every step behaves; anything that fails is added to this plan |
| R4 | Compare a few students' percentages with their class registers | They match; otherwise rebuild the tally |

## Bugs

| # | Change | Done when | Size |
|---|---|---|---|
| 1 | Done. Add the students' current sections to the sessions that are updated and released | Emulator test: approve, move section, revoke; no On Duty is left | M |
| 8 | Done. Show DD/MM/YYYY in notification summaries and the edit clash message | Unit test on the message text | S |
| 9 | Filter to Regular before limiting the search; say when the section list is cut at 300 | Route test with 20 non-regular matches first | S |
| 11 | Count On Duty as held and attended in `check` | `check` reports no differences | S |
| 10 | Done. Write the audit entry when revoking after a rejected proof | Emulator test reads `permissionAudit` | S |
| 4 | Done. Ask keep or remove when an HOD or Principal withdraws a proof-pending request | Emulator test for both choices | M |
| 7 | Gate Pass and Unit Permission releases use both session collections (touches those modules) | Programme emulator test extended | M |
| 2 | Built. Update sessions and send notifications a few at a time | A 500 student approval finishes within the request time limit on the emulator | M |
| 5 | Built. Exempt `byStudent` on `onDutyDays` from single-field indexing, then deploy indexes | A load test with several thousand students on one day passes | S |
| 6 | Built. Script that re-applies approved permissions to `programmeAttendance`, dry run first | A second dry run lists no changes | M |

Sizes: S under half a day, M about a day, for a person. Rough estimates.

## Order to work in

1. **Pilot:** Gate 0, then 1, 8 and 10.
2. **Before full rollout:** 4, 2, 5 and 6.
3. **Cleanup:** 7, 9 and 11.

## Decided

When an HOD or Principal ends a proof-pending permission raised by someone else, they choose whether to keep or remove the recorded attendance, the same as Revoke (28/12/2026).

Requests raised before the class holiday fix keep their old covered days. No repair is planned for them.
