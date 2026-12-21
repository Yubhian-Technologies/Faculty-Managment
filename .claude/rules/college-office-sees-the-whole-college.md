---
paths:
  - "src/app/*/college-office/staff-attendance/**"
  - "src/app/*/college-office/students/**"
  - "src/lib/auth/officeView*"
---

# College Office sees the whole college (view only)

- **Pages:** the Principal's own pages at their `/principal/...` URLs, listed in `OFFICE_VIEW_PAGES` (`src/lib/auth/officeView.ts`; `isOfficeViewPath`, used by `src/proxy.ts`):
  - Dashboard, Day Report, Student Attendance (Dashboard / Students / Faculty Not Posted)
  - Faculty (register, department, profile, modules), Faculty Attendance (+ monthly view), Profile Completion
  - Courses & Departments, Timetables, Academic Calendar, Mentoring, Student Permissions (All Requests tab only)
  - Mid Timetable, Internal Marks, Results Analysis, Circulars, Audit Logs
  - **Never:** approvals (Leave Approvals / Register, Budget, Hiring, Indents), Role Assignments, Settings, or any `/edit`, `/credentials`, `/new`, `/import` sub-page.
- **Menu:** the College Office's "College" section in navConfig (`hideForRealRoles: COLLEGE_ADMIN`, which has them with full rights).
- **View only:** `useCollegeViewOnly()` (`isCollegeViewOnly`) = holds COLLEGE_OFFICE but no Principal / VP / College Admin role. It hides every edit / approve control:
  - Dashboard: no Pending Actions, approvals or My Day
  - faculty pages: Set Login / Edit / Delete / Import / Add / Remove HOD / photo / face reset
  - Faculty Attendance: no Mark / Permission / Import (`AttendanceReportView` / `PersonMonthlyAttendanceView` `collegeWide`)
  - Courses & Departments: `DepartmentsPanel`, `CourseCatalogSettingsCard readOnly`
  - holiday page, Internal Marks Edit, Circulars form / settings / publish, student-permission actions (`RequestList`)
- **APIs:** GET guards only (writes unchanged):
  - `principal/dashboard`, `day-report` (+ history)
  - `hod/students-overview` (college-wide, `COLLEGE_WIDE`), `student-attendance-history`, `student-attendance/dashboard`
  - `faculty-attendance-completion`, `faculty/profile-completion`, `teaching-assignments` (+ VIEW_OTHERS)
  - mentoring `overview` / `college-students` (+ options / mentors / [id])
  - `internal-exam-marks`, `subject-semester-assignments`, `exam-configurations` READ_ROLES, `exam-results/analytics`, `audit-logs`
  - `timetable-slots/export-all`, `faculty-leisure`, `teaching-now`
  - `mid-bank-deadlines` + `[id]/progress` GET, `MID_TIMETABLE_ALL_VIEWERS`
  - `publications` (`canQueryAnyUid`), `leave/other-categories`
  - student permissions GET + `[id]` GET (`COLLEGE_VIEW_ROLES` / `viewsCollege`: oversight = every department; POST / PATCH still refuse it)
- **Faculty attendance reads** `attendance/report`, `attendance` (month) and `monthly-export` (`view=college`) give the College Office the whole college ONLY with `scope=college`, sent by the Principal pages, dashboard and Day Report. Without it, its own unit's staff as before (`/college-office/staff-attendance`).
- **Students:** the College Office's own Students page shows the same `StudentsOverview` + quick panel (`/college-office/students/[id]/attendance`).
