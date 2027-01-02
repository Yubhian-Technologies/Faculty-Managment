---
paths:
  - "src/lib/faculty/monthlyUpload*"
  - "src/lib/faculty/facultyGroupsSwitch.ts"
  - "src/app/api/college/faculty-monthly-attendance/**"
  - "src/app/(dashboard)/college-office/faculty-monthly-attendance/**"
---

# Staff groups switch and the College Office's monthly attendance

- **Switch:** `colleges/{c}/settings/facultyGroups.enabled`, **off by default** (60 s cache, `lib/faculty/facultyGroupsSwitch.ts`), set on Super Admin > Colleges > <college> > Features (audit `FACULTY_GROUPS_SWITCHED`). Only when on do Faculty - College / Admin lose check-in, leave requests and academic work (`isNonTeachingFaculty(rec, groupsOn)`, `isOfficeManaged`). Office-Only Faculty limits always apply. Pass `groupsOn` at every new call site.
- **Upload:** Monthly Attendance > group > Upload Excel (`GET/POST api/college/faculty-monthly-attendance`, College Office / Principal / VP; works with the switch off). One row per person, one column per date; blank = Present; `A`, `HD`, `CL|SL|SCL|EL|OD` (`/2` = half day), `H` = not a working day. Preview (`apply: false`) then apply.
- **Replace, never add twice:** attendance records and leave requests carry `officeUpload: "YYYY-MM"`; a re-upload cancels the old requests (balance given back) and rewrites the days. Unchanged leave is left alone. A day the person had checked in keeps that record unless the sheet says they were not present (kept in `replaced`, restored later). Leave approved in the app always stands. `officeAttendanceUploads/{month}` is the one-at-a-time lock and the last upload.
- **Who is on it:** Faculty - College / Admin and Supporting Staff - Admin (listed by Mobile No when they have no Employee ID). `staffRoster` reads only the candidates' login docs. Page title "Monthly Attendance" (`/college-office/faculty-monthly-attendance`, also in the College Office menu under Staff, with Faculty), with filters (`filters.tsx`); Save writes the default P only for the people shown.
- **One flow** (`page.tsx`, 29/12/2026): group (`STAFF_VIEWS`) then Mark Attendance | Upload Excel | Summary - no separate Attendance / Leave modes or Day Wise list (Day Wise = From = To). Never copy a part per group.
- **Grid** (`MonthGrid`): staff as rows, From / To (up to 31 days) as columns. A working day with nothing recorded shows P (dashed) and Save writes it as Present for the people shown; recorded days are sent only when changed. Codes P, CL, SL, SCL, OD, EL, then half-day leaves, A and HD. `GET ?from=&to=` (`rangeView`), `POST {marks:[{employeeId,date,code}]}` once per month touched (`onlyMarked`; a checked-in record stands under P). Refused people keep their unsaved choices.
- **Summary tab** (`GET ?summary=YYYY-MM | YYYY`, `lib/faculty/staffSummary.ts`): recorded days, present, absent, half days, leave, Loss of Pay (leave + absent + 0.5 per half day), balances, Excel. Nothing entered = "Not Updated", never Absent.
- **Office-managed days with no entry stay blank** elsewhere too: `resolveFaceRegisteredAt` returns null for them, so `fillMissingDays` adds no Absent.
- Tests `lib/faculty/monthlyUpload.test.ts`.
