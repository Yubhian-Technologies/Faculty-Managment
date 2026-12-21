---
paths:
  - "src/app/api/college/settings/attendance-posting/**"
  - "src/lib/attendance/attendancePosting*"
  - "src/lib/timetable/currentPeriod*"
---

# Extra attendance posting time after college hours

- `colleges/{c}/settings/attendancePosting.extraMinutes` (0-240, default 0; `lib/attendance/attendancePosting.ts`, 60 s cache, fail-safe 0), set by the **College Admin** only (Settings > "Attendance Posting After College Hours", `GET/PUT /api/college/settings/attendance-posting`, audit `ATTENDANCE_POSTING_TIME_CHANGED`). `resolvePeriodWindow` (lib/timetable/currentPeriod.ts) closes posting at max(college end time, period end) + these minutes (capped 23:59) - so Mark Attendance and the write gate follow together. On-time / late and the not-posted alerts still measure against the period's own end; offline marking stays until midnight.
