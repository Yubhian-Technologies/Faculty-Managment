---
paths:
  - "src/app/api/leave/permissions/**"
  - "src/lib/leave/permission*"
  - "src/components/leave/MyPermissionRequests.tsx"
---

# Faculty permission requests (short-duration, `permissionRequests`)

Not the standing Attendance Permissions (`attendance-permissions.md`) and not student permissions.

- **Idempotent submit** (`permissionCreate.ts`): natural key = person + date + from + to (the reason is not part of it). One transaction on `permissionRequestKeys/{key}` (plus a same-day query for requests saved before the keys); a repeat of one that is pending or approved returns it with 200 `alreadyExists`; rejected / cancelled may be raised again. Overlapping but different times are separate requests. Old repeats: `scripts/dedupe-permission-requests.mjs` (dry run by default; cancels, never deletes; audit `PERMISSION_DUPLICATE_CANCELLED`).
- Attendance Permissions use the same idea with `attendancePermissionLocks/{uid}`.
- **Reads:** `GET /api/leave/permissions/mine?view=current|history&status=&from=&to=&cursor=` (20 a page, filtered in the query; index `permissionRequests (uid, status, date desc)`). `GET .../cl-deductions` (index `leaveRequests (uid, isLateAttendancePenalty, fromDate desc)`). Both indexes must be deployed by hand or these two routes fail.
- **Screens:** `MyPermissionRequests` (Current / History / CL Deductions) on the self-attendance pages; `PermissionStatusCard` on the faculty dashboard. Refreshes every 60 s while open. Status wording is `permissionView.describePermission`.
- **CL deductions** come from late check-ins (3 = 0.5 CL), not from a permission request, so they carry no permission reference. They are `APPROVED` leave records and never enter Leave Approvals (pending only).
- Tests `lib/leave/permissionRequests.test.ts`.
- **Lateness** (`lib/attendance/shortPermissionLate.ts`): an APPROVED permission's To is the check-in deadline (only a forenoon one: From before 13:00, or by the cut-off) and becomes the day's cut-off (stored as `lateAfter`), at check-in, manual mark, import and the check-in screen; approved after check-in, the day is re-judged (`lateExcused`, late count reversed). Afternoon permissions change nothing.
