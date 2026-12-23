---
paths:
  - "src/lib/attendance/forgotCheckOut*"
  - "src/lib/attendance/closeMissedCheckouts*"
  - "src/app/api/college/attendance/check-in/**"
  - "src/app/api/college/attendance/forgot-check-out/**"
  - "src/app/api/college/functional-units/forgot-check-out/**"
  - "src/lib/functionalUnits/forgotCheckOut*"
  - "src/components/attendance/ForgotCheckOut*"
  - "src/components/hod/HodDashboardHome*"
---

# Forgot Check-Out (a reason at the next check-in; the approver accepts)

- **What:** a day the person checked in on and never checked out is still closed Absent (`closeMissedCheckouts`, unchanged). At their next check-in, `POST attendance/check-in` lists every such day of THIS month (from the 1st, before today: still PRESENT, or ABSENT with `MISSED_CHECKOUT_REMARK`; a day an HOD corrected to anything else, or one with a reason already sent, is not asked - `missedDaysOf`) and refuses 400 `FORGOT_CHECKOUT_REASON_REQUIRED` (+ `days`) until `forgotCheckOutReasons: {date: reason}` (3-300 characters each) covers them. Checked BEFORE the face / phone proof, so a phone signature is never used up. One query of the person's records (index `attendanceRecords (facultyId, date desc)`, already deployed; days judged by the record id's date).
- **Saved in the check-in's own transaction:** `colleges/{c}/forgotCheckOuts/{recordId}` (one per person per day - the attendance record's id) {uid, name, department, role ("HOD" for a seat), officeOnly, unitRoute, date, checkIn, reason, status PENDING | ACCEPTED | REJECTED, decidedBy...}; the record gets `status: ABSENT`, `missedCheckOut`, `forgotCheckOut {status, reason, ...}` and the remark `FORGOT_PENDING_REMARK` (reports show it).
- **Who decides** (`canDecideForgot`, pure `lib/attendance/forgotCheckOut.ts`): faculty -> their HOD (`facultyManageableDepartmentNames`); HOD / VP / unit-head roles -> Principal / VP; Office-Only Faculty and `COLLEGE_STAFF` -> also the College Office; a Functional Unit member (`resolveUnitRoute`) -> the unit head (`functional-units/forgot-check-out`, `lib/functionalUnits/forgotCheckOut.ts`, the leave-inbox `routed` query), the HOD only views; the Principal / VP may decide any; never one's own; the VP never the Principal's.
- **Decision** (`decideForgot`, one transaction for request + record; `recordUpdateFor`): ACCEPT -> the day becomes PRESENT, remark "Check-out not recorded - reason accepted by <name>" (`closeMissedCheckouts` skips `forgotCheckOut.status === "ACCEPTED"`); REJECT (remark required) -> stays ABSENT with the remark. A day corrected meanwhile (check-out added) keeps its status. Late count unchanged (the day's late arrival was counted at check-in either way). Payroll reads the status, so a not-yet-released month follows; a released month never changes.
- **Screens:** the check-in dialog wrapper (`MarkAttendanceDialog` -> `ForgotCheckOutStep`, both face and phone); HOD `/hod/faculty-attendance?tab=forgot`, Principal / VP `/principal/attendance-report?tab=forgot` (`ForgotCheckOutPanel`, accept many at once); College Office > Staff Attendance > "Forgot Check-Out"; unit head > Unit Attendance > "Forgot Check-Out". Notifications `FORGOT_CHECKOUT`; audit `FORGOT_CHECKOUT_REASON_SENT` / `_ACCEPTED` / `_REJECTED`.
- HOD dashboard: a "Forgot Check-Out" tile in Waiting for You (`HodDashboardHome`, waiting rows with `canDecide`, hidden when Faculty Attendance is hidden by Nav Visibility). Tests `forgotCheckOut.test.ts`, `forgotCheckOut.route.test.ts`.
