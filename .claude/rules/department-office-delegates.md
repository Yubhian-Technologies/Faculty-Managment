---
paths:
  - "src/app/api/college/department-office/**"
  - "src/components/departments/**"
  - "src/app/(dashboard)/hod/settings/department-office/**"
  - "src/app/(dashboard)/*/staff-attendance/**"
---

# Department Office delegates (several, each with their own modules) + Staff Attendance view

- A department may have up to 10 Department Office delegates (`seatRoles` "DEPARTMENT_OFFICE", appointed by the real HOD via `POST /api/college/department-office`). Each can have their own module list: `departmentOfficeAccess/{dept}.members.{uid}.hrefs`; a delegate with none follows the department's `hrefs` (null = every module). `PUT .../access` with `{ uid, hrefs }` sets one (`hrefs: null` clears it); a delegate's own `GET` returns their effective list. Removing a delegate clears their entry. The attendance-edit switch stays department-wide. Module hiding is a sidebar convenience, not a security boundary. Notifications follow it too: `notify()` / `batchNotify()` drop one whose link opens a HOD module the delegate was not given (`lib/departments/officeNotify.ts`; links that are no HOD module are always sent).
- A delegate is told apart from the real HOD by `realRole` "DEPARTMENT_OFFICE". `api/auth/session` (sign-in) and `lib/auth/liveRoles.ts` (every API guard) must derive it the same way, for the seat (`seatRoles`) as well as for a dedicated office login.
- Staff Attendance (read only): `/principal/staff-attendance` (Principal / VP, all units) and `/hod/staff-attendance` (own department + sub-departments), both `AttendanceReportView reportScope="staff"`, backed by `scope=staff` on `attendance/report` and `attendance/monthly-export`. The list itself is the Supporting Staff tab on the Faculty page.

- The limit is counted and the seat granted in one transaction, serialized per department by `departmentOfficeLocks/{dept}`.

- **Alerts follow the modules (31/12/2026):** a delegate is told about a Student Permission request (HOD stage `approversOf`, and "proof uploaded" in `proofAfter`) only when their effective module list holds `/hod/student-permissions` (`lib/departments/officeDelegateRecipients.ts`: their own `members.{uid}.hrefs`, else the department's `hrefs`, none saved = everything; the real HOD and non-delegates always). The HOD dashboard shows Faculty Attendance Status and Teachers Not Checked In (classes) only with `/hod/faculty-attendance`. Still the same loose pattern, not yet module-aware: `eventRequests/notifications.ts`, `gatePasses/directory.ts`. The API guards are unchanged (module hiding stays a convenience, as above).
