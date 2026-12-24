---
paths:
  - "src/lib/faculty/monthlyUpload*"
  - "src/lib/faculty/facultyGroupsSwitch.ts"
  - "src/app/api/college/faculty-monthly-attendance/**"
  - "src/app/(dashboard)/college-office/faculty-monthly-attendance/**"
---

# Faculty groups switch and the monthly upload

- **Switch:** `colleges/{c}/settings/facultyGroups.enabled`, **off by default** (60 s cache, `lib/faculty/facultyGroupsSwitch.ts`), set on Super Admin > Colleges > <college> > Features (audit `FACULTY_GROUPS_SWITCHED`). Only when on do Faculty - College / Admin lose check-in, leave requests and academic work (`isNonTeachingFaculty(rec, groupsOn)`, `isOfficeManaged`). Office-Only Faculty limits always apply. Pass `groupsOn` at every new call site.
- **Upload:** College Office > Faculty > Mark Attendance > Upload a Month (`GET/POST api/college/faculty-monthly-attendance`, College Office / Principal / VP; works with the switch off). One row per person, one column per date; blank = Present; `A`, `HD`, `CL|SL|EL|OD` (`/2` = half day), `H` = not a working day. Preview (`apply: false`) then apply.
- **Replace, never add twice:** attendance records and leave requests carry `officeUpload: "YYYY-MM"`; a re-upload cancels the old requests (balance given back) and rewrites the days. Unchanged leave is left alone. A day the person had checked in keeps that record unless the sheet says they were not present (kept in `replaced`, restored later). Leave approved in the app always stands. `officeAttendanceUploads/{month}` is the one-at-a-time lock and the last upload.
- **Mark a Day** (same page): a tick list (`GET ?date=`, `dayView`; `POST {date, marks}`, `onlyDate`) - changes that date only; other office entries of the month stay. A later month upload replaces ticked days.
- Faculty only. Supporting Staff - Admin is to be handled separately (not built). Tests `lib/faculty/monthlyUpload.test.ts`.
