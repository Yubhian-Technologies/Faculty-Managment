# Leave, Work Adjustment and Attendance: edge cases and breakages (27/12/2026)

Code review of the three modules and their overlap, plus read-only checks on live VWU and VIT data (last 60 days where dated). Nothing was written to the database. No names or IDs are included.

## Overview

The core bookkeeping holds up. The breakages are at the edges: what happens when nobody acts, when something is undone midway, and when two modules each assume the other checked.

**Fix first**

| # | Problem | Impact | Evidence |
|---|---|---|---|
| 1 | Undecided requests expire on the day after their first leave day, with no reminder to the approver | 23% (VWU) and 24% (VIT) of app requests expired | Live |
| 2 | Cancelling or revoking a leave already under way refunds **all** its days | Days already taken come back to the balance | Code; 1 live request cancelled after its start (balance not checked) |
| 3 | Faculty on full-day leave can still post class attendance | 60 sheets on leave days, 42 created after approval | Live |
| 4 | A day with a check-in and no check-out is Absent or Present depending on whether someone opened a screen | Payroll and reports read the stored value | Code + live |
| 5 | Check-out is accepted in the same minute as check-in, and the day counts as Present | 15 days | Live |
| 6 | One period can have both a class adjustment and a leave substitute | 32 periods | Live; new cases largely blocked since 23/12 |
| 7 | Sick leave cannot be applied after the day | A sick person ends up with no leave | Code |

**Do on 28/12:** 8 VWU and 7 VIT requests dated 28/12 were still undecided when checked. They expire on 29/12.

## Live data

| Check | VWU | VIT |
|---|---|---|
| Leave requests made in the app | 383 | 320 |
| Expired | 87 | 76 |
| ... waiting only on the approver | 67 | 67 |
| ... waiting on a substitute | 18 | 9 |
| ... where a substitute had already accepted | 44 | 53 |
| Expired: no attendance record on the first day | 71 | 66 |
| Expired: checked in that day anyway | 16 | 10 |
| Class sheets posted on a full-day leave (after approval) | 38 (25) by 14 people | 22 (17) by 9 people |
| Past days still Present with no check-out | 32 | 14 |
| Days marked Absent for a missed check-out | 133 | 40 |
| Check-out in the same minute as check-in | 5 | 10 |
| Periods with both an adjustment and a leave substitute | 28 | 4 |
| Class adjustment requests never answered | 26 | 11 |

Of the 60 sheets posted on leave days, 30 are On Duty. A person on duty may be on campus, so confirm the rule before blocking On Duty.

**Checked and clean in both colleges:** no two live app requests overlap; no balance `used` differs from the approved requests; no substitute was on approved leave at that period or double booked; no On Leave record lacks an approved leave; every full leave day has an attendance record.

**Imported history (VWU, 583 rows):** dated the 1st of a month with monthly totals. They show as overlaps and as Casual Leave over 3 days or Earned Leave under 3. They are not app faults, but the register and history show them as single-day leave.

## Cases

Status: **Broken** = happens now. **Risk** = the code allows it; not reproduced. **OK** = handled.

### A. Applying

| ID | Case | What happens | Status |
|---|---|---|---|
| A1 | Sunday-only or holiday-only range | Accepted with 0 days (1 approved CL on a Sunday in VWU) | Broken |
| A2 | Sick on the day, applies next morning | Refused: no past dates | Broken |
| A3 | Several pending requests, each within balance | All accepted; the excess becomes Loss of Pay at approval, with no warning when applying | Risk |
| A4 | Leave from 31/12 to 02/01 | All days charged to the starting year (`decideFinalStage.ts`) | Risk |
| A5 | Earned Leave while Casual Leave is pending | The gate reads `pending`, which is never reserved now | Risk |
| A6 | "Max requests per month" across a month end | Counted by start month only | Risk |
| A7 | "Max consecutive days" across a Sunday | Counts calendar days, the balance counts working days | Risk |
| A8 | Two tabs submit the same dates | Guarded by a transaction | OK |
| A9 | Edit and a new request at the same moment | Edit does not use that guard; overlapping requests are possible | Risk |
| A10 | Forenoon leave plus afternoon leave on one day | Allowed, treated as a full day | OK |
| A11 | CL joined to other leave across a Sunday | Refused. **This rule is not committed or deployed yet** | OK |
| A12 | Applicant already covering a colleague that day | Refused with the list of periods | OK |

### B. Deciding

| ID | Case | What happens | Status |
|---|---|---|---|
| B1 | Approver does nothing | Expires (finding 1). No reminder job exists under `api/cron` | Broken |
| B2 | Substitute never answers | Never reaches the approver, then expires | Broken |
| B3 | Applied the same day, approver sees it next day | Expired (22 VWU, 20 VIT) | Broken |
| B4 | Two approvers click together | One transaction; the second gets a conflict | OK |
| B5 | Attendance update fails after approval | Leave stays Approved, attendance not updated, no retry | Risk |
| B6 | Department has no HOD or was renamed | Request sits in no queue. None live today | Risk |
| B7 | Long leave (over 15 days) | No period substitutes; classes stay uncovered until someone presses Apply on the replacement | Risk |

### C. Cancel, revoke, change

| ID | Case | What happens | Status |
|---|---|---|---|
| C1 | 10-day leave cancelled on day 9 | All 10 days refunded; past On Leave records stay with no approved leave (`[id]/route.ts` CANCEL and REVOKE) | Broken |
| C2 | Cancel on the day | Today's On Leave record is deleted even after the person was away | Risk |
| C3 | Forenoon leave excused a late check-in, then cancelled | The late mark does not come back | Risk |
| C4 | Holiday declared after approval | The day stays charged | Risk |
| C5 | Sunday made a working day | Charged, but no On Leave record is written | Risk |
| C6 | HOD changes department after approving | Can no longer revoke | Risk |

### D. Work adjustment

| ID | Case | What happens | Status |
|---|---|---|---|
| D1 | Adjustment pending while leave names a substitute for the same period | Both ended up in force in 32 cases; accepting is now refused | Broken (old records) |
| D2 | Taker applies leave, names a substitute, then the adjustment is cancelled | Giver gets the period back while the substitute still holds it | Risk |
| D3 | Person on full-day leave hands their own period to a colleague | No check on the giver's own leave | Risk |
| D4 | Request never answered | Stays Pending after the date; the class has no owner change and nobody is told (26 VWU, 11 VIT) | Broken |
| D5 | Taker goes on leave | A substitute is asked for the taken period (1 VWU case without one) | OK |
| D6 | Substitute accepted, leave rejected or cancelled | Substitute released | OK |
| D7 | Substitute accepted, leave expired | Substitute still takes the class; the applicant is not on leave | OK by design, confusing |
| D8 | Substitute does not turn up | Original faculty is refused posting; the class waits for HOD correction | Risk |
| D9 | Timetable republished after approval | Matched by section, day, period and subject (16 + 6 past rows point at old slot IDs) | OK |
| D10 | Periods with more than one class sheet among D1 cases | 6 in VWU; may be lab batches or electives | Check by hand |

### E. Attendance

| ID | Case | What happens | Status |
|---|---|---|---|
| E1 | Check in and check out in the same minute | Present (finding 5) | Broken |
| E2 | Missed check-out | Flips to Absent only on screens that call `closeMissedCheckouts`; payroll (`payroll/runServer.ts`), dashboards and monthly upload read without it | Broken |
| E3 | Shift ends after midnight | Check-out is impossible | Risk |
| E4 | Two check-outs at once | Read then write, no transaction | Risk |
| E5 | HOD marks a day covered by full leave | Refused | OK |
| E6 | Import of a day that already has a record | Skipped, never overwritten | OK |
| E7 | Import of a day with approved leave | No leave check on import | Risk |

### F. Where all three meet

| ID | Case | What happens | Status |
|---|---|---|---|
| F1 | Checked in, then full-day leave approved | Day stays Present, leave still charged (1 live, On Duty) | Risk |
| F2 | Marked Absent, then leave approved | Stays Absent and the leave is charged | Risk |
| F3 | On leave, posts own class | Allowed (finding 3): the write gate checks substitutes, not leave | Broken |
| F4 | Leave expired, person stayed away, substitute taught | Class is covered, person has no leave and no attendance | Broken |
| F5 | Half-day leave, period starting just before 1 PM | Counts as forenoon by start time, even if most of it is after | Risk |
| F6 | Half-day leave and early check-out | Check-out ignores the afternoon leave and may ask for a reason | Risk |
| F7 | Leave pending, person checks in | Allowed; see F1 | OK |

### G. Access

| ID | Case | What happens | Status |
|---|---|---|---|
| G1 | Any college staff reads all attendance records and leave balances from the browser SDK | `firestore.rules` allows it for `isStaff`. The deployed rules may differ | Risk |

## Suggested order

1. Expiry: remind the approver on the first day, and let HOD or Principal decide a just-expired request (B1 to B3, F4).
2. Cancel and revoke: refund only days not yet taken (C1).
3. Refuse class posting on full-day leave, after deciding about On Duty (F3).
4. One nightly job that closes missed check-outs; a minimum gap before check-out (E1, E2).
5. Allow sick leave for the previous few days (A2); refuse 0-day requests (A1).
6. Block leave and adjustment on the same period in both directions; expire unanswered adjustments (D1 to D4).

## Limits of this review

- **Risk** rows come from reading the code and were not run.
- Payroll calculations, permissions, open electives, CRT and Functional Unit flows were not examined in depth.
- The live checks cover VWU and VIT only, on 27/12/2026.
