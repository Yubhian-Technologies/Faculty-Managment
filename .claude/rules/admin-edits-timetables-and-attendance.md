---
paths:
  - "src/app/*/principal/timetable/**"
  - "src/lib/timetable/adminStamp*"
---

# College Admin / Principal edits timetables and student attendance ("Updated by <name> (Admin)")

- **Student attendance:** the office-correction routes (`student-attendance/office-correction`, `[id]`) also accept PRINCIPAL (a College Admin is normalized to it; not the VP), for every department (the HOD-only scope branch doesn't apply). Same rules as the HOD: only once the period has ended, inside the edit window, reason required. A save by them stamps the session `adminUpdated` {byUid, byName, at}; Attendance Completion shows "Updated by <name> (Admin) on <date>" (the Principal's Attendance Completion page already had "Edit Attendance").
- **Timetable:** the draft / publish / slot APIs already allowed PRINCIPAL; the Principal now has screens: Timetables > "Edit Timetable" per section (shown for role PRINCIPAL only) -> `/principal/timetable/[courseId]/[year]/[sectionId]` = `TimetableGridEditor asAdmin` (never cross-department / notify-only). Any publish / add / delete by PRINCIPAL stamps `sections/{id}.timetableAdminUpdate` (`lib/timetable/adminStamp.ts`), shown on the Principal's Timetables page and in the editor header (HOD's too).
