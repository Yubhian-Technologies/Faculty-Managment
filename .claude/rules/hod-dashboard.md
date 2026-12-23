---
paths:
  - "src/app/api/college/hod/dashboard/**"
  - "src/components/hod/HodDashboardHome*"
  - "src/lib/dashboard/hodDashboardServer*"
---

# HOD dashboard (`/hod`)

- `components/hod/HodDashboardHome.tsx`: banner (Right Now / next class) -> six number cards (Students, Student Attendance Today, Classes Today, Faculty Present, Below 75%, Waiting for You) -> Waiting for You (leave approvals, question papers to approve, periods without cover, student permissions, cover requests, certificates) -> Today (section x period class grid, attendance by section, faculty attendance, on leave + cover) -> This Semester (trend, shortage by subject + below-65% list, Mid papers progress, coming-up Mid exams, latest results) -> My Day. Each card loads / fails on its own; cards for pages hidden by Nav Visibility are left out.
- `GET /api/college/hod/dashboard?part=today|semester` (HOD only; `lib/dashboard/hodDashboardServer.ts`, pure `hodDashboard.ts`): sections = `canHodEditDepartment` (same as the reports), faculty = `facultyManageableDepartmentNames` + anyone teaching those sections; grid from `getFacultyPeriodsForDate` (substitutes / adjustments included) vs today's SUBMITTED sessions; today cached 60 s, semester (current semester per section from its timing, report counting rules) 10 min (`fresh=1`). Other cards reuse the pages' own APIs (student-strength, attendance/report, leave approvals, permissions, certificates, adjustment-requests, mid-bank-deadlines + progress, mid-timetables/published, today-periods).
