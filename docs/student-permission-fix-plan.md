# Student permissions: plan for the remaining bugs

Updated 29/12/2026.

## Where it stands

| Bug | State |
|---|---|
| 1, 4, 8, 10 | Fixed and pushed. App not deployed |
| 2 | Fixed and pushed. App not deployed |
| 5 | Fixed. Index deployed 29/12/2026 |
| 6 | Repair script preview on live data found no sessions to change |
| 3 | Accepted as it is (decided 28/12/2026) |
| 9, 11 | Fixed (29/12/2026), not committed |
| 7 | Open, planned below |

## Order and dependencies

An arrow means "must finish first".

```mermaid
flowchart TD
  F11["11 Tally check counts On Duty"] --> C["Run the tally check on live data"]
  F9a["9a Search keeps only Regular before cutting"] --> F9c["9c Route tests"]
  F9b["9b Section list: sort, then cut, and say so"] --> F9c
  F7a["7a Failing tests for Honors / Minor locks"] --> F7b["7b Gate Pass lock and release"]
  F7a --> F7c["7c Unit Permission sync"]
  F7b --> F7d["7d Lift stale locks in Honors / Minor"]
  F7c --> R["CI green, deploy the app"]
  F7d --> R
  F9c --> R
  C --> R
  R --> W["Browser walkthrough"]
```

11, 9 and 7 do not share files, so they can be done side by side.

## Bug 11: tally check (smallest, do first)

**Cause:** `scripts/attendance-tally.mjs check` skips On Duty entries, but the tally counts them as held and attended (`dayTally.ts`). The check can report differences that are not real.

**Change:** count On Duty as held and attended in `check`, and correct the note at the top of the script.

**Done when:** `check` reports no differences for a student with On Duty periods on the emulator. Then run `check` on live data (read only).

**Size:** small. **Risk:** none to the app, the script only reads.

## Bug 9: student search and section list

**Cause:** in `student-permissions/student-lookup`, search takes 20 students and then removes those who are not Regular, so matches can be missed. The section list is cut at 300 before it is sorted, with no notice.

**Change:**
1. Read more matches, keep Regular ones, then take 20.
2. Sort by Regd. No before cutting at 300, and return a `truncated` flag that `StudentPicker` shows.

**Done when:** a route test with 20 non-Regular matches first still returns the Regular student, and a 301 student section says the list is cut.

**Size:** small. **Risk:** low. Search reads a few more student records.

## Bug 7: Gate Pass and Unit Permission in Honors / Minor

**Cause:** `lockGatePassInSessions`, `releaseGatePassFromSessions` and `syncUnitLocksInSessions` (in `onDuty.ts`) look only at class attendance. A Honors / Minor session opened before the pass or unit work keeps its old mark. Sessions opened afterwards are already correct.

**Change:**
1. Write failing emulator tests first: lock, withdraw, unit Present, unit cancel.
2. Include `programmeAttendance` sessions in the three functions, without tally writes.
3. Lift stale gate pass locks in Honors / Minor sessions as class sessions do (`healStaleGatePassLocks`).

**Done when:** the new tests pass and the existing On Duty, gate pass and functional unit tests are unchanged.

**Size:** medium. **Risk:** highest of the three. `onDuty.ts` is used widely (25 files within two import steps) and two other modules depend on these functions.

## Before calling it production ready

- Deploy the app.
- Walk through it in a browser: raise, approve, upload proof, verify, revoke, withdraw. This needs test accounts and a test college.
- Compare a few students' attendance percentages with class registers.
