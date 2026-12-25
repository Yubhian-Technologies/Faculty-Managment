---
paths:
  - "src/lib/faculty/monthlyUpload*"
  - "src/lib/faculty/facultyGroupsSwitch.ts"
  - "src/app/api/college/faculty-monthly-attendance/**"
  - "src/app/(dashboard)/college-office/faculty-monthly-attendance/**"
---

# Staff groups switch and the College Office's monthly attendance

- **Switch:** `colleges/{c}/settings/facultyGroups.enabled`, **off by default** (60 s cache, `lib/faculty/facultyGroupsSwitch.ts`), set on Super Admin > Colleges > <college> > Features (audit `FACULTY_GROUPS_SWITCHED`). Only when on do Faculty - College / Admin lose check-in, leave requests and academic work (`isNonTeachingFaculty(rec, groupsOn)`, `isOfficeManaged`). Office-Only Faculty limits always apply. Pass `groupsOn` at every new call site.
- **Upload:** Monthly Attendance > Attendance > group > Monthly (`GET/POST api/college/faculty-monthly-attendance`, College Office / Principal / VP; works with the switch off). One row per person, one column per date; blank = Present; `A`, `HD`, `CL|SL|EL|OD` (`/2` = half day), `H` = not a working day. Preview (`apply: false`) then apply.
- **Replace, never add twice:** attendance records and leave requests carry `officeUpload: "YYYY-MM"`; a re-upload cancels the old requests (balance given back) and rewrites the days. Unchanged leave is left alone. A day the person had checked in keeps that record unless the sheet says they were not present (kept in `replaced`, restored later). Leave approved in the app always stands. `officeAttendanceUploads/{month}` is the one-at-a-time lock and the last upload.
- **Day Wise** (same page, was "Mark a Day"): a tick list (`GET ?date=`, `dayView`; `POST {date, marks}`, `onlyDate`) - changes that date only; other office entries of the month stay. A later month upload replaces ticked days.
- **Who is on it:** Faculty - College / Admin and Supporting Staff - Admin (listed by Mobile No when they have no Employee ID). `staffRoster` reads only the candidates' login docs. Page title "Monthly Attendance" (`/college-office/faculty-monthly-attendance`, also in the College Office menu under Staff, with Faculty), with filters (`filters.tsx`); Mark a Day saves only the people shown.
- **One flow** (`page.tsx`): Attendance | Leave, then the group (`STAFF_VIEWS`: Faculty - College, Faculty - Admin, Supporting Staff (Admin)), then Day Wise (`MarkDay`) | Monthly (`MonthImport` + `Summary`); all three take `mode` and `view` - never copy a part per group or mode. An upload leaves out rows of another group.
- **Date grid** (`MonthGrid`, top of Monthly): staff as rows, From / To dates (up to 31 days) as columns; a dropdown per cell (attendance P / A / HD; leave CL / SL / EL, blank cancels). `GET ?from=&to=` (`rangeView`, which `dayView` also uses). Saves only the changed cells, `POST {marks:[{employeeId,date,code}]}` once per month touched (`onlyMarked`).
- **Leave mode:** Day Wise saves only the people changed. The month sheet has the same columns; only filled cells are saved, one date per POST (`leaveEntries.ts`: leave codes, or P to cancel; blank = no change), so it never replaces the month's attendance.
- **Summary tab** (`GET ?summary=YYYY-MM | YYYY`, `lib/faculty/staffSummary.ts`): recorded days, present, absent, half days, leave, Loss of Pay (leave + absent + 0.5 per half day), balances, Excel. Nothing entered = "Not Updated", never Absent.
- **Office-managed days with no entry stay blank** elsewhere too: `resolveFaceRegisteredAt` returns null for them, so `fillMissingDays` adds no Absent.
- Tests `lib/faculty/monthlyUpload.test.ts`.
