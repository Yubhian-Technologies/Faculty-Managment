---
paths:
  - "src/app/api/cron/attendance-tally/**"
  - "src/lib/studentAttendance/dayTally*"
---

# Student attendance tally (cheap student views)

- `colleges/{c}/studentAttendanceTally/{studentId}_{YYYY-MM}` (`lib/studentAttendance/dayTally.ts`): held / attended per section / day / subject, updated in the SAME save as every counted change (submit, office correction, On Duty, past import + rollback) when `ATTENDANCE_TALLY` is `shadow` or `on`. `computeStudentAttendanceHistory` (Student > Attendance, the student home, mentoring) reads it for a from/to range at/after `settings/attendanceTally.readyFrom` when `on` (a few doc reads instead of the whole department's semester sessions); `shadow` serves the live scan and logs `[tally-mismatch]`.
- Switch-on order (scripts/attendance-tally.mjs): `plan` -> `ATTENDANCE_TALLY=shadow` in Vercel + redeploy -> `backfill --from=<first session> --apply` (through `POST /api/cron/attendance-tally`, 5 days a call; sets `readyFrom` only at the end) -> `check` (0 differences) -> `ATTENDANCE_TALLY=on`. Never `on` before the backfill: both colleges had a stale `readyFrom` 2020-01-01 with no tally docs (12/2026). A script that deletes / rewrites sessions outside these routes must rebuild those days (`?date=`).
