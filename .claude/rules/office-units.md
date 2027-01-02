---
paths:
  - "src/lib/officeUnits/**"
  - "src/lib/library/desk.ts"
  - "src/components/officeUnits/**"
  - "src/components/attendance/OfficeUnitsCard.tsx"
  - "src/app/(dashboard)/unit-approvals/**"
  - "src/app/(dashboard)/library/page.tsx"
  - "src/app/(dashboard)/college-staff/page.tsx"
  - "src/app/api/college/office-units/**"
  - "src/app/api/college/library/**"
---

# Office Units (Library, Exam Cell, IQAC ...): cards, unit settings, approvals, library desk

- **Screen:** College Office > Office Units: a card per unit -> its staff (`?unit=`) -> their profile. Unit settings sit on the unit view.
- **Settings** (`settings/officeUnitConfig`, `lib/officeUnits/config.ts`): the unit view's Settings tab, read only until Edit. Per unit `approver` (UNIT_HEAD default | COLLEGE_OFFICE | PRINCIPAL = the college's routing), `headUid` (else the built-in unit's role holder), `shifts` (name, start, end, grace; no overnight shift) and `shiftOf` (staff -> shift). Principal / VP / College Office change all; a head changes everything except who the head is (so also who approves leave). `approver` PERSON = `approverUid`, a staff member of the unit (the head can decide too; the head's own request follows the college's routing, never their own staff).
- **Shift timetable:** `shiftOf` = every day; `weekShiftOf` (weekday -> shift or "college") overrides a day. Anything judging a past or future day passes its date to `personLateAfter` / `personEndTime` / `officeUnitTimings` (default today).
- **Cover:** office-unit staff get the handover picker (own unit only; optional; the colleague accepts before approval) although `HANDOVER_ENABLED` is off for everyone else (`unitCover` from `api/leave/handover-candidates`).
- **Cover gets the work** (`lib/officeUnits/cover.ts`): while the leave is APPROVED and running (IST dates), whoever is named on it (`handoverToUid`, or `roleHandoverToUid`) also has the absent person's library desk modules and, if they head the unit or decide its requests, those tools (`decidingOfficeUnits`, `libraryModulesOf`). Read live, nothing stored, no chain. The stand-in never manages the absent head's balances or attendance; Nor can the stand-in change who approves leave or who has library access (`changesWhoHasAccess`). `{ own: true }` skips cover where the question is about the person themselves (post routing). The Librarian hands over with "Hand Over Your Role", which also lists the unit they head.
- **Routing** (`resolveOfficeRoute`, only `COLLEGE_STAFF`): stamps `unitRoute` with `office` set (`locationId` ""), status PENDING_HOD - so the Functional Unit handling (labels, HOD refusal) applies. It wins over a Functional Unit and the routing setting; long leave / LOP still escalates to the Principal; no head, or the requester is the head -> the usual routing. Approval is final ("Other" still goes to the Principal / VP). Changing a unit's approver does not move requests already waiting.
- **Inbox** `/unit-approvals` (shared path), `api/college/office-units/approvals`; who may decide is checked live (`decidingOfficeUnits`). Links are on the Home pages (`UnitWorkLinks`); College Staff also have My Unit in the menu.
- **Attendance tools (the head only)**, My Unit > Attendance: Daily + Correct Attendance, Monthly Report (Excel), Missed Check-Ins (`lib/officeUnits/attendance.ts`, `api/college/office-units/attendance`). No import.
- **Missed check-ins** (`officeAttendanceRoute`): the unit's head decides, whatever the leave approver is; a built-in unit with nobody able to -> the Principal; a college-defined unit without a head -> the College Office.
- **Timings:** a person's shift (none = the college's), `officeUnitTimings` inside `lib/functionalUnits/attendanceSettings.ts` (a Functional Unit's come first); the college's check-in area.
- **Faculty tab** (the head only): faculty lent from departments, via a college Functional Unit (`college-functional-units.md`).
- **Head's dashboard** (`components/officeUnits/UnitHeadDashboard`, on `/library`, `/college-staff`, `/exam-cell`, `/t-and-p`; only for someone who heads a unit): banner with the date box, six numbers, Pending Actions, requests waiting, today's staff with shift / check-in / check-out, leave (on the day, next 14 days, who it waits on), the month. `GET api/college/office-units/dashboard?date=` (`lib/officeUnits/dashboard.ts`, pure `dashboardSummary.ts`) adds timings, late and leave; the rest reuses the Unit Approvals APIs. The date changes day figures only.
- **Shift screen:** each shift card in the unit settings opens its month (`ShiftDetail`; `/library/configs/shifts/[shiftId]` for the Library role, `/unit-approvals/shifts/[shiftId]?unit=` for everyone else): figures, daily arrivals chart and each person's days (`api/college/office-units/shifts`, `lib/officeUnits/shiftTrends.ts`; the unit's head, Principal / VP, College Office). Shift assignments are not kept by date, so past days use today's timetable.
- **Library desk** (`requireLibraryDesk`): Books, Loans, Reservations = Library role, Principal / VP, and every `COLLEGE_STAFF` whose `department` is Library, limited to the modules set for them in `access` (none set = all; the Unit Head keeps all; `libraryModulesOf`). Budget, staff, attendance stay with the Library role. Desk staff get only id, name, roll number from `api/college/students`.
- **Head's leave screens** (menu, COLLEGE_STAFF and LIBRARY): Leave Approvals (`/unit-approvals/leave`), Leave Register and Manage Leave Balances for the unit's staff only (`unitHeadStaff`, checked in `lib/leave/access.ts`, `reportRoster.ts`, `api/leave/profiles`). A head never edits their own balance; no revoke.
