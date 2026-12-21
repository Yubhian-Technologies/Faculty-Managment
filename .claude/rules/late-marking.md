---
paths:
  - "src/app/api/college/student-attendance/late-mark/**"
  - "src/lib/studentAttendance/lateMark*"
---

# Late Marking (faculty post a missed class later, with a reason)

- `attendancePosting.lateMarkDays` (0-7, default 3, 0 = off; set by Principal / VP on the posting card, audit `LATE_MARKING_DAYS_CHANGED`; 60 s cache). Pure rules `lib/studentAttendance/lateMark.ts`, server `lateMarkServer.ts`.
- `GET /api/college/student-attendance/late-mark` = the caller's periods (today after its posting closed + the last N days, timetable of THAT day via `getFacultyPeriodsForDate` - adjustments / substitutes included) with no SUBMITTED session, each with `blocked` when refused (older than N, on approved leave for it, a pending / approved permission covering the whole class, or a substitute holding the period - also from a pending or EXPIRED leave's accepted pick). Mark Attendance > "Missed Classes" (`MissedClassesCard`) -> reason -> POST `student-attendance` with `lateMark: {reason}` (only used when the usual window is shut; `checkLatePeriod` is the gate) -> session `lateMark {reason, openedAt, notCheckedIn?}` (a DRAFT left earlier is finished, marks kept) -> PATCH submit re-checks via the stored `lateMark`, stamps `submittedAt`, and `notifyLateMark` tells the HOD of the CLASS's (section's) department (a managed shared year -> the managing department's HOD; the marker themselves skipped -> Principal). No approval; same roster / DOJ / on-duty / lab-clash rules. Attendance Completion shows "Marked Late on ..." + reason + "Not checked in that day". Tests `lateMark.test.ts`, `studentAttendance.lateMark.test.ts`.
