---
paths:
  - "src/app/*/hod/faculty-attendance/**"
  - "src/app/*/principal/attendance-report/**"
  - "src/app/api/college/faculty-monthly-report/**"
  - "src/lib/facultyMonthlyReport/pdf*"
  - "src/lib/facultyMonthlyReport/rules*"
---

# Faculty Monthly Report (HOD, Principal / VP)

- Faculty > Faculty Attendance > **Monthly Report** tab (`/hod/faculty-attendance`, `/principal/attendance-report`, `?tab=monthly`; `AttendanceWithPermissionsTabs`; no menu entry): one row per faculty member / HOD for a month - attendance (Working Days, Present, Absent, Half Day, Late Arrivals, On Duty: `buildRosterMonthlySummary`), leave days (CL SL SCL EL SH, Other, LOP, Total excluding On Duty: `computeMonthlyLeaveSummary`), permissions (approved short `permissionRequests` dated in the month + their hours, standing Attendance Permissions active in it) and classes (SUBMITTED `studentAttendance` sessions the person posted: conducted, as substitute, adjusted / swapped, marked late, marked offline, posted by office). Department + month are loaded; Role + search narrow the screen; PDF (A4 landscape, college letterhead, group headings, totals; `lib/facultyMonthlyReport/pdf.ts`) / Excel / CSV hold exactly the rows shown plus a totals row. `GET /api/college/faculty-monthly-report` (`?meta=1` = departments; HOD = own + sub-departments, Principal / VP = any or whole college). Pure rules + column list `lib/facultyMonthlyReport/rules.ts`, loader `server.ts`. **Individual report:** a name opens that person's month day by day (attendance in / out / late, leave name, approved permissions, classes posted with period / subject / section and Substitute / Adjusted / Marked Late tags) with its own PDF - `GET /api/college/faculty-monthly-report/[uid]` (HOD: own departments), `individual.ts` / `individualServer.ts`, same days pipeline as the person's own monthly view. Not included: scheduled-vs-conducted classes, early check-outs. College Office view not added (`OFFICE_VIEW_PAGES`).
