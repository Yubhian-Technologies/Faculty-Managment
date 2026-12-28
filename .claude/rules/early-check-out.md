---
paths:
  - "src/app/*/leave/adjustments/**"
  - "src/app/api/college/attendance/check-out/**"
  - "src/lib/attendance/earlyCheckOut*"
  - "src/lib/attendance/earlyCheckOutServer*"
---

# Early check-out (before the college's End Time)

- **Permission needed (every college):** before the closing time, check-out needs a standing Attendance Permission or an **APPROVED** permission request running from now to the closing time (`approvedExit`); a typed reason alone no longer does (409 `PERMISSION_NEEDED`). Only a holiday worked by choice still takes just a reason. Classes left must still be adjusted or covered as below.

- Attendance Timings has an optional **End Time** (`AttendanceTimings.endTime`, `collegeEndTime` 60 s cache; not set = no rule, unchanged). An approved afternoon (AN) leave closes that person's day at 13:00 (`effectiveEndTime`).
- `GET /api/college/attendance/check-out` returns `earlyCheckOutState` (`lib/attendance/earlyCheckOutServer.ts`, pure `earlyCheckOut.ts`): early or not, and for PANEL_MEMBER / HOD / Principal / VP today's periods not yet ended (`getFacultyPeriodsForDate`, so accepted adjustments / substitutes already counted), each marked covered by a PENDING class adjustment the person asked (`legs[].slotId`), a pending / approved permission running from when they leave (or the class start) to the class end (`permissionCovers`), or an approved half-day leave. POST re-checks BEFORE the face / phone proof: 409 `CLASSES_LEFT` while any class is uncovered, 409 `EARLY_REASON_NEEDED` without `earlyReason`; saves `attendanceRecords.earlyCheckOut` {reason, closingTime, permissionIds, adjustmentIds, periods}.
- UI: `EarlyCheckOutButton` (the four self-attendance pages) shows the classes left with "Adjust Class" (`/leave/adjustments?adjust=<slotId>` opens the form on that period) and "Apply Permission" (`PermissionRequestDialog preset` now -> closing time), then the reason; reports show an "Early Out" badge + reason (CSV too). Tests `lib/attendance/earlyCheckOut.test.ts`.
