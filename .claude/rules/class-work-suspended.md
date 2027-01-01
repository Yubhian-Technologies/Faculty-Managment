---
paths:
  - "src/lib/attendance/suspendedDay*"
  - "src/app/api/college/classwork-suspended/**"
  - "src/components/attendance/ClassworkSuspendedDays.tsx"
  - "src/components/attendance/SuspendedDayNotice.tsx"
---

# Class Work Suspended days

- A tab of the Holidays module (`PrincipalHolidaysTabs`), not a menu item. Principal / VP / College Admin (`/principal/classwork-suspended`) and College Office (`/college-office/classwork-suspended`) set a date (today or later), a reason, and per person MUST or MAY (faculty and supporting staff with a login; office-managed groups and leavers are not listed). One doc per date: `colleges/{c}/classworkSuspendedDays/{YYYY-MM-DD}` {reason, people {uid: mode}, version 409}. New / changed people are notified; audit `CLASSWORK_SUSPENDED_SAVED / _REMOVED`.
- **Classes:** `loadClassCalendar` puts the dates in `suspended`, so `noClassReason` closes the date for every class ("Class work suspended: <reason>").
- **Listed people only** (others are unchanged): MUST = required even on a holiday / Sunday, any time, never Late, no early check-out rule; missed check-in / out is followed up as usual. MAY = any time; not coming shows as Holiday, a missing check-out is never followed up. No holiday-work reason is asked and it is not an Extra Day Worked.
- The check-in popups judge "late" on the cut-off from `GET attendance/campus-location`, which comes from the same `lib/attendance/checkInCutoff.ts` as check-in (suspended day, forenoon leave, standing / short / HOD permissions; never late = 23:59). Any new rule that moves or removes the cut-off goes there.
- Records written for a listed person carry `suspendedDay` and `lateAfter` "23:59" (check-in, manual mark, import).
- Not covered: dashboard present / absent counts still count MAY people who did not come as not checked in.
