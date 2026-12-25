---
paths:
  - "src/lib/studentAttendance/joiningDate*"
---

# Student attendance counts from the Date of Joining (DOJ)

- `lib/studentAttendance/joiningDate.ts`: `effectiveJoiningDate` = the roster's `dateOfJoining` ONLY (Date of Admission is not used - it was unreliable, why the rule was once off); `countsFromJoining(date, doj)` = date >= doj; no DOJ = every day. Every report, the student's own view, mentoring, history (range clamped) and the timetable denominator already pass it, so classes conducted AND attended count from the DOJ.
- Collected the same way: a period's list (live POST, today-periods rosters, office correction of an earlier day) leaves out a student whose DOJ is after that date (`joinedBy`); the bulk import (past-import) drops marks dated before a student's DOJ and reports them (`beforeJoining`, shown on the import page).
