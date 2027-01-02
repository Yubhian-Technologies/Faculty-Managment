# Action Plan: Office Unit Shifts, Permissions and Swaps

Status: proposed, not built. Date: 02/01/2027. Checked against `main` and live settings on this date.

## Goal

A unit head works with their staff the way an HOD works with faculty. This starts with the VWU Library and applies to every office unit.

## VWU Library today

| Item | Current setting |
|---|---|
| Staff | 7: Librarian, Assistant Librarian, 3 Library Assistants, Computer Operator, Attender |
| Unit Head | The Librarian (chosen in unit settings; nobody holds the Library role) |
| Leave approver | Unit Head |
| Shifts | None, so all follow the college: 08:00 to 16:30, 10 minutes grace |
| Module access | All staff have Books, Loans and Reservations |
| Books and loans | None entered yet |

For comparison, VIT Library has 4 shifts with all 4 staff on one of them, and sends leave to the Principal.

## VWU Library shifts (given 02/01/2027)

| Staff | Timings |
|---|---|
| Library Assistant (Naveen Kumar) and Attender (Srinivasaraju) | Between 08:00 and 12:00 midnight, changing shift every week |
| Library Assistant (Navaratnam) | 09:00 to 18:00 |
| Other 4 staff | Not given; college timings until told otherwise |

**Sunday is a working day for the Library.**

What this needs beyond the current system:

| Need | Today | Change |
|---|---|---|
| Sunday working for one unit | Sunday is a day off; a Working Day is set per date and per role, so it would cover all supporting staff | A unit setting for working days, used by check-in, missed days, leave day counting, reports and the dashboard |
| A shift ending at midnight | An end of 00:00 is refused, and check-out after midnight fails because the day has changed | Allow a midnight end and accept check-out for a short time after it |
| Weekly shift change | The head changes the two people in unit settings each week | A weekly rotation, built with the dated entries of Phase 3 |

## HOD and faculty compared with unit head and staff

| Work | HOD | Unit Head today | Phase |
|---|---|---|---|
| Approve leave and short permissions | Yes | Yes, where the unit's approver is Unit Head | Done |
| Daily attendance, corrections, monthly report, missed check-ins | Yes | Yes | Done |
| Set shifts and who works them | Timetable | Yes | Done |
| Give and approve standing check-in / check-out permissions | Yes | No | 1 |
| Staff can request such a permission | Yes | No | 1 |
| Reset face / phone registration | Yes | Only a holder of a unit head role | 2 |
| See a member's leave balance and history | Yes | No | 2 |
| Adjust or swap duty | Class adjustments | No | 3 |
| Cover during leave | Substitutes | One optional colleague | 4 |
| Today at a glance on the home page | Yes | Built, not yet committed | 5 |

## Phase 0: set up the shifts (no code)

The Librarian (My Unit > Settings) or the College Office (Office Units > Library) adds the shifts and puts each person on one. Check-in, check-out and late marking follow the shift at once. The check-out reminder does not until Phase 2. Overnight shifts are not supported.

## Phase 1: check-in / check-out permission, all office units

Functional Unit heads already have this (`lib/functionalUnits/attendancePermissionUnit.ts`). Follow the same pattern.

1. Add `lib/officeUnits/attendancePermissionUnit.ts`: who heads this person's unit, and the people a head may give permissions to.
2. `api/college/attendance/permissions` and `[id]`: let the head give, accept, change and end their staff's permissions.
3. Let unit staff request one. Today only faculty, HODs and unit head role holders can.
4. Send the request to the Unit Head. A unit with no head sends it to the Principal / Vice Principal.
5. Let the Principal / Vice Principal give a permission to a head chosen in unit settings. Today they cannot.
6. Add a Permissions view under My Unit > Attendance, using the existing panel and dialog.
7. Show staff their own shift times on the request form.

A person in both a Functional Unit and an office unit stays with the Functional Unit head, as check-in timings already do.

## Phase 2: close the smaller gaps

1. Let a head chosen in unit settings reset face / phone registration.
2. Let the head see their staff's leave balance and history.
3. Send the check-out reminder at the end of the person's shift. It now opens only around the college's End Time.

## Phase 3: adjust and swap shifts

Shifts are fixed per person today, with no dates. This phase adds dated changes.

**Data.** One entry per person per date with the shift that applies and why (swap, head change, leave cover). A dated entry wins over the person's usual shift, which wins over college timings.

**Flow.**

1. A staff member picks dates, then either swaps with a colleague or asks for another shift.
2. For a swap, the colleague accepts.
3. The Unit Head approves. Both are notified.
4. The head can also change someone's shift directly.

**Rules.** No past dates. No day already checked in. No day on approved leave. One change per person per date. Can be cancelled before the day.

**Where dates must be passed through.** `officeUnitTimings` and `personLateAfter` / `personForenoonLateAfter` / `personEndTime`, used by check-in, check-out, early check-out, Correct Attendance, attendance import, leave sync, short permissions and timed alerts.

**Screens.** A week view of who works when for the head and staff, and today's shift on the staff home page.

This phase carries the most risk, because it changes how late arrival is judged.

## Phase 4: cover during leave

As set out in [office-unit-leave-adjustments-plan.md](office-unit-leave-adjustments-plan.md): several colleagues can cover a long leave, each accepts, the head approves. In the Library the covering person takes the timings of the person on leave, using the dated entries from Phase 3.

## Phase 5: the head's home page

Built on branch `feat/office-unit-dashboard`, not yet committed: today's staff with shift, check-in and check-out, late, on leave, requests and pending actions, upcoming leave and the month. It shows for the head of any office unit. Standing permission requests join it with Phase 1, and shift swaps with Phase 3.

## Tests

Route tests per phase. Emulator tests for a swap, a head change and a cover, each followed by a check-in and a check-out on that day. Update `.claude/rules/office-units.md` as each phase lands.

## Questions to decide

| Question | Proposed answer |
|---|---|
| How is 08:00 to midnight split between the two? | 08:00 to 16:00 and 16:00 to midnight, to be confirmed |
| Which day is each person's weekly off, now that Sunday is working? | Needed from the Librarian |
| Does the Unit Head decide permissions even where leave goes to the Principal (VIT Library)? | Yes |
| Is a swap for whole days only? | Yes |
| Does the covering person take the end time as well as the check-in time? | Yes |
| Who decides the Unit Head's own permissions? | Principal / Vice Principal |

## Before building

Start a new branch from `main`. The current local branch is 95 commits behind and holds uncommitted changes from other work.
