---
paths:
  - "src/lib/dashboard/dashboardDate*"
  - "src/hooks/useDashboardDate*"
  - "src/components/dashboard/DashboardDateBar*"
  - "src/components/dashboard/FacultyPastDayCard*"
  - "src/components/dashboard/FacultyHome*"
  - "src/components/college/PrincipalDashboardHome*"
  - "src/components/hod/HodDashboardHome*"
  - "src/components/college-office/OfficeDashboardHome*"
  - "src/app/api/college/student-attendance/my-day/**"
  - "src/app/api/college/principal/dashboard/**"
  - "src/app/api/college/hod/dashboard/**"
---

# Dashboard date box (Principal / VP, College Office, HOD, Faculty)

- **What:** a date box at the top of the four dashboards (`DashboardDateBar`, `useDashboardDate`): today by default, a past day back to ~400 days (`DASHBOARD_DAYS_BACK`), Previous / Next Day, Today. Kept in the URL `?date=YYYY-MM-DD` (left out for today; `pastDashboardDay` in `lib/dashboard/dashboardDate.ts` turns anything else - today, a later day, a bad value - into today). The hook reads `useSearchParams`, so each dashboard component wraps its body in `Suspense` itself.
- **Only day figures follow the date.** Semester / month figures, Student Strength, fees, and EVERY action stay on today: Waiting for You / Needs Your Attention / Pending Actions (their "Periods Not Posted", "Faculty Not Checked In", "Periods Without Cover" counts read the live day - `liveDay` / `liveRoster` / `facultyLive`, and their links open the pages instead of that day's cards), approvals, Teachers Not Checked In (moved up beside the actions on a past day), the viewer's own day (My Academic Overview: hidden on a past day on the Principal dashboard; the HOD's own attendance always today), check-in / out and Mark Attendance. A past day shows "Day Shown <date>" in the banner, titles drop "Today", and a line says approvals and actions are today's.
- **Server:** `part=today&date=` on `principal/dashboard` (Principal / VP / College Office, with the Course / Year / Branch filter) and `hod/dashboard` -> `loadDashDay` (the Day Report's loader: a past day is complete, every period not posted is OVERDUE; kept 10 minutes per viewer). Faculty attendance of the day: `attendance/report?date=` (as before). Faculty: `GET student-attendance/my-day?date=` (PANEL_MEMBER / COLLEGE_STAFF, read only) - that day's classes (`getFacultyPeriodsForDate`, substitutes / adjustments / holidays; a class a leave substitute held is left out unless posted under this subject), each posted or not (a shared lab posted by the co-faculty = "Posted by <name>"), plus elective batches and Honors / Minor classes; `FacultyPastDayCard` replaces Today's Classes and adds the person's attendance that day (the month's records, `effectiveStatus`).
- Not on other roles' dashboards yet (Students, Exam Cell, Accounts ...).
- Tests `lib/dashboard/dashboardDate.test.ts`, `api/college/principal/dashboard/dashboardDate.route.test.ts`, `api/college/student-attendance/myDay.route.test.ts`.
