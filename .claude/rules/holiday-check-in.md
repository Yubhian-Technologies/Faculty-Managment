---
paths:
  - "src/lib/attendance/holidayWork.ts"
  - "src/app/api/college/attendance/check-in/**"
  - "src/components/attendance/SelfAttendancePage.tsx"
---

# Holiday check-in (optional; an Extra Day Worked, reports only)

- **What:** on a day off - a declared holiday (college-wide or branch-only), a semester break entry, or a Sunday no Working Day override names the person's role for - self check-in is no longer refused. It is **optional**: nobody is required to come, nobody is marked Absent / Late / reminded for not coming. A person who does come gives a reason (3-300 characters) and the day is an **Extra Day Worked**.
- **Server** (`POST attendance/check-in`): `dayOffFor` (`lib/attendance/holidayWork.ts`: `isSunday` + `isWorkingDayForRole` + `getHolidayNameForDate` with the person's department) -> without `holidayWorkReason` the route answers 400 `HOLIDAY_WORK_REASON_REQUIRED` BEFORE the face / phone proof (a phone signature is never used up). With it the record gets `holidayWork { reason, kind: HOLIDAY | SUNDAY, name }`, status PRESENT, no late judgement (no cut-off on a day off, no CL late penalty). Approved whole-day leave and Office-Managed people are still refused. Audit `HOLIDAY_WORK_CHECKED_IN`. `attendance/today-status` adds `dayOffName`.
- **Screen:** `SelfAttendancePage` shows, on a day off with no check-in yet, the reason box + Check In; the reason is passed to `MarkAttendanceDialog` / `PasskeyAttendanceDialog` as `holidayReason` and sent as `holidayWorkReason`. Check-out has no holiday gate and works unchanged. The day shows an "Extra Day Worked" badge in My Attendance.
- **Counting:** an Extra Day counts only with check-in AND check-out (`countsAsExtraDay`). A holiday-work day with no check-out is never closed as Absent (`closeMissedCheckouts`) nor asked for a reason at the next check-in (`missedDaysOf` in `checkInReasons.ts`) - callers that build partial record objects must pass `holidayWork` through.
- **Reports:** the daily roster (`attendance/report`, management department view) shows the remark "Extra Day Worked - <holiday>: <reason>" (`extraDayRemark`); a record always wins over the HOLIDAY / WEEKEND fill. **No** leave balance, payroll or approval effect (report only, by decision). Not built yet: a monthly "Extra Days Worked" count / export column.
- Tests `lib/attendance/holidayWork.test.ts`, `forgotCheckOut.test.ts`.
- **Never Late:** a holiday check-in stores `lateAfter: HOLIDAY_WORK_LATE_AFTER` ("23:59", `holidayWork.ts`), so every screen / report that judges Late from the record (`isLateCheckIn`) shows it on time; the Attendance Permissions re-judge (`attendancePermissionServer.ts`) skips `holidayWork` records. Records saved before 27/12/2026: `node scripts/fix-holiday-work-late.mjs [--apply]`.
