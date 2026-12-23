---
paths:
  - "src/app/api/college/settings/attendance-timings/**"
  - "src/lib/attendance/attendanceTimings*"
---

# Attendance timings (faculty / staff self check-in, per college)

- `colleges/{c}/settings/attendanceTimings` = { startTime "HH:MM", graceMinutes 0-120 } (`lib/attendance/attendanceTimings.ts`; not set = 09:00 + 5 = the old 09:05). Set by Principal / VP (Settings > Attendance Timings) and College Office (Semester Timings page), `GET/PUT /api/college/settings/attendance-timings`, audit `ATTENDANCE_TIMINGS_CHANGED`.
- Late = check-in AFTER start + grace (`lateAfterOf`): reason required, counts for "3 late = 0.5 CL". Each record stores the cut-off in force (`AttendanceRecord.lateAfter`, stamped by check-in, manual entry, import; read 60 s cached via `collegeLateAfter`), and every view calls `isLateCheckIn(checkIn, permittedCheckInTime, lateAfter)` - older records without it read 09:05, so a later change never rewrites history. Location staff keep their own Shifts.
