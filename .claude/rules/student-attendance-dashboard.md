---
paths:
  - "src/app/api/college/student-attendance/dashboard/**"
  - "src/components/attendance/StudentAttendanceDashboard*"
  - "src/lib/studentAttendance/dashboardServer*"
---

# Student Attendance dashboard (HOD, Principal / VP)

- First tab ("Dashboard") of HOD / Principal > Student Attendance (`components/attendance/StudentAttendanceDashboard.tsx`). `GET /api/college/student-attendance/dashboard?range=semester|month|30d|custom&from&to&department&year&sectionId` (HOD = `scopedSections` of hodDashboardServer, same sections as the HOD dashboard; Principal / VP = college). Server `lib/studentAttendance/dashboardServer.ts` (5 min cache keyed by viewer + params; reads each section's SUBMITTED sessions from 2 weeks before the range + roster), pure `dashboard.ts` (tests): per student held / attended (DOJ, on duty out), last 14 days vs before ("dropped 10+"), whole days absent in a row (3+), section rows (classes posted, today, below 75, last 7 days vs week before), daily trend + weekday averages, subjects lowest first, today's periods. "Today So Far" / "Not Posted Today" reuse the HOD / Principal dashboard `part=today` (same query keys). The Attendance Statistics lists and the Shortage List are shown class by class in Regd. No order (`student-list-order.md`), never by %. Sections with no classes in the range are counted, not listed. Whole college semester ~20-40 s from a laptop (cached after).
