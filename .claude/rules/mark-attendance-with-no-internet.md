---
paths:
  - "public/sw.js"
  - "src/lib/attendance/offlineDayCache*"
  - "src/lib/attendance/offlinePage*"
  - "src/lib/attendance/offlineSubmitQueue*"
  - "src/lib/studentAttendance/offlineMark*"
---

# Mark Attendance with no internet (faculty)

- **Saved day:** whenever Mark Attendance loads WITH internet, `today-periods?withRosters=1` returns each not-yet-opened period's student list (roster + today's on-duty), and the page keeps the day on the device (`lib/attendance/offlineDayCache.ts`, today + this login only). With no internet the page shows the saved day (banner), a period opens by the phone's clock from its start, is marked from the saved list (`offlineSessionFor`), and Submit goes to the queue.
- **Queue** (`lib/attendance/offlineSubmitQueue.ts`): items carry `markedAt` (phone time at Submit) and `isNew` (opened offline - the sync POSTs the period first, then PATCHes submit, both with `offline: { markedAt }`). A refused item is KEPT with `lastError` (listed on the page, Discard button; opening the period online shows its marks so it can be completed) - only a 409 is removed. Synced on `online`, page load and Sync Now.
- **Server:** `offline: { markedAt }` on POST `student-attendance` / PATCH `[id]` (submit only) stretches `checkFacultyPeriodWindow(..., { untilEndOfDay: true })` - from the period's start to the end of THAT day (other dates are still refused) - and stamps `markedOffline: { markedAt, syncedAt }` on the session (`lib/studentAttendance/offlineMark.ts`). The HOD's Faculty Attendance Completion shows "Marked offline HH:MM" (phone time). - **Opens with no internet:** `public/sw.js` (registered in production by `providers.tsx`) serves ONLY the Mark Attendance page (network first, kept copy offline, a plain notice if never kept) and `/_next/static/*` (kept copies); every API call and other page goes to the network as before. The page saves its own HTML + built files whenever it's open online (`keepPageForOffline`, `lib/attendance/offlinePage.ts`), since menu navigation never reaches the service worker as a page load. `useAuth` keeps the stored same-uid user when the network is down instead of signing out. Saved days are kept per date (last 8, `attendance_offline_days_v2`); a day never saved falls back to the latest same-weekday copy (re-keyed to today, its attendance dropped; banner says which date). `withRosters=1` returns rosters for every period so the fallback works for classes opened that day too.
