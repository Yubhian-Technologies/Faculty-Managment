---
paths:
  - "src/lib/attendance/pendingDay*"
  - "src/lib/attendance/regularization*"
  - "src/lib/attendance/checkInReasons*"
  - "src/lib/attendance/closeMissedCheckouts*"
  - "src/lib/attendance/fillMissingDays*"
  - "src/lib/attendance/notCheckedInClasses*"
  - "src/lib/functionalUnits/regularizations*"
  - "src/lib/facultyMonthlyReport/register*"
  - "src/app/api/college/attendance/regularizations/**"
  - "src/app/api/college/attendance/check-in/**"
  - "src/app/api/college/attendance/not-checked-in-classes/**"
  - "src/app/api/college/functional-units/regularizations/**"
  - "src/components/attendance/regularization/**"
  - "src/components/attendance/ForgotCheckOutStep*"
  - "src/components/attendance/NotCheckedInClassesCard*"
  - "src/types/attendanceRegularization*"
---

# Faculty attendance: no automatic Absent - missed check-ins / check-outs wait for a decision (regularization)

- **Two pending statuses** (`types/attendance.ts`, `lib/attendance/pendingDay.ts`): a past working day with no check-in = `NOT_CHECKED_IN` (synthesized by `fillMissingDays`, never stored); a check-in with no check-out = `NOT_CHECKED_OUT` (stored by `closeMissedCheckouts`). Read through `effectiveStatus` (no migration): an older stored `ABSENT` + the old missed-check-out remark with no `regularization`, and an `ABSENT` with `forgotCheckOut.status` PENDING (the older Forgot Check-Out step), are `NOT_CHECKED_OUT`. A real `ABSENT` ("Absent (LOP)") comes only from a decision of Loss of Pay or a manual mark. Declared faculty holidays reach `fillMissingDays` (`facultyHolidayDates`); the report route's `applyCalendarOffAndUnmarkedStatus` gives `NOT_CHECKED_IN`. Every view shows them amber "Not Checked In / Out"; the Attendance Register (`lib/facultyMonthlyReport/register*`, `faculty-monthly-report?view=register`) prints them blank (FN from the check-in for Not Checked Out), "A" only for LOP.
- **One store:** `colleges/{c}/attendanceRegularizations/{uid}_{YYYY-MM-DD}` (`types/attendanceRegularization.ts`; PENDING | DECIDED | RETURNED | WITHDRAWN, `version`, `history`, `via` CHECK_IN | FORGOT_CHECK_OUT, `unitRoute`). Rules pure in `lib/attendance/regularization.ts`, IO `regularizationServer.ts`. Window `sendWindow`: this month until the 25th, up to yesterday (same as Correct Attendance).
- **Two ways in, one request:**
  - My Attendance (`MyPendingDays` on the self-attendance pages): Give Reason / Apply Leave per pending day (`POST attendance/regularizations`).
  - The next check-in (was "Forgot Check-Out", `lib/attendance/checkInReasons{,Server}.ts`): `POST attendance/check-in` lists the window's days with a check-in and no check-out and nothing sent yet (`missedDaysOf` + no regularization doc), refuses 400 `FORGOT_CHECKOUT_REASON_REQUIRED` (+ `days`) until `forgotCheckOutReasons: {date: reason}` (5-300 characters) covers them - BEFORE the face / phone proof. Each reason becomes a regularization (ask REASON, `via: CHECK_IN`) in the check-in's own transaction, the record stays `NOT_CHECKED_OUT`. The step (`ForgotCheckOutStep`, in `MarkAttendanceDialog`, both face and phone) reads `GET attendance/regularizations?view=check-in`. Nothing is asked of someone nobody decides for (the Principal). The person is read only when there are missed days.
  - **Older Forgot Check-Out requests** (`forgotCheckOuts/{same id}`, status PENDING; no new ones written): read as sent regularizations (`fromForgot`) in My Attendance and every inbox; deciding / returning / withdrawing writes the regularization and closes the old doc (ACCEPTED / REJECTED / MOVED + `movedTo`); its record's `forgotCheckOut` mark follows.
- **Who decides** (`approverFor`, `canDecide`, `inboxApprovers`): a Functional Unit member (`resolveUnitRoute`) -> the unit head (`UNIT_HEAD`); faculty -> their HOD (`canHodEditDepartment`; no HOD -> the Principal is told); Office-Only faculty -> the College Office; HOD / VP / office-head roles -> the Principal; unit staff (`COLLEGE_STAFF`) -> their unit head by label, else the College Office. The Principal may decide any day, the VP any but a VP's; never one's own; the Principal's own day has no approver. Inboxes: Faculty Attendance > **Regularizations** (`?tab=regularize`; old `?tab=forgot` links map there) on `/hod/faculty-attendance` and `/principal/attendance-report` (Principal / VP list days sent to the Principal + the College Office's), College Office > Staff Attendance > Regularizations, unit head > Unit Attendance > Regularizations (`GET functional-units/regularizations?unit=`, `POST .../[collegeId]/[id]` via `lib/functionalUnits/regularizations.ts`: one `unitRoute.approverUnitId in` query per campus college, `canDecideUnitRoute` live, saved as "<name> (Unit Head, <unit>)"; the HOD is refused). Waiting for You items on the HOD / Principal dashboards. A day nothing was sent for is decided from the person's month view (`PersonPendingDays`, `GET ?view=person&uid=`).
- **DECIDE** (one transaction, 409 if the day is no longer pending / stale / the balance is short): PRESENT / HALF_DAY (+ half) with times, LEAVE (an APPROVED `leaveRequests` doc `fromRegularizationId` + balance `used`), LOP (ABSENT, remark required). The record gets `regularization {id, outcome, byName, at}`; the late count is re-judged; audit `ATTENDANCE_REGULARIZED`; the person notified. RETURN needs remarks (they may send again). Routes `GET/POST attendance/regularizations`, `POST .../[id]` {DECIDE | RETURN | WITHDRAW}. Notifications `ATTENDANCE_REGULARIZATION_SENT / _DECIDED / _RETURNED`.
- **Payroll:** a waiting day is Loss of Pay until decided (`payDaysFor` `pending` -> `pendingLop` / `pendingDates`, "Not regularized" on the line; `loadPendingDays` in `runServer.ts`). Recalculate picks a decision up; a RELEASED month never changes.
- **Teachers Not Checked In** (`NotCheckedInClassesCard` on the faculty home for a class in-charge and on the HOD dashboard; `GET attendance/not-checked-in-classes`, `lib/attendance/notCheckedInClasses{,Server}.ts`, 60 s per viewer): after the late cut-off, teachers of the viewer's sections not checked in today with classes not over yet. Adjust Class -> `/leave/adjustments?for=<facultyId>&adjust=<slotId>`.
- Tests: `lib/attendance/{pendingDay,regularization,checkInReasons}.test.ts`, `api/college/attendance/checkInReasons.route.test.ts` (check-in -> HOD / unit head decides, older requests), `lib/payroll/lop.test.ts`, `lib/attendance/notCheckedInClasses.test.ts`, `lib/facultyMonthlyReport/register.test.ts`.
