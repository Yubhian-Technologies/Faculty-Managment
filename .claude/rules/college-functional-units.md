---
paths:
  - src/lib/functionalUnits/**
  - src/components/functionalUnits/**
  - src/app/api/college/functional-units/**
  - src/app/(dashboard)/principal/functional-units/**
---

# College Functional Units (Exam Cell, Library, R&D ...)

- **Same model as the campus units** (`locations/{l}/functionalUnits`), with `collegeId` (a college unit), `seatId` / `seatLabel` (an office seat), `staffUnit` (the name its supporting staff are filed under). Every reader (leave route, attendance, roster, inbox, Working As) works unchanged.
- **Who:** the college's Principal / VP / College Admin (`isCollegeLeader`, `leadsUnitCollege` in `server.ts`): Principal / VP > Functional Units > College Units (`GET api/college/functional-units?view=collegeUnits` = units + `officeSeatOptions` + `staffUnitNames`; `POST` creates). Office seats = every seat except PRINCIPAL / VICE_PRINCIPAL / COLLEGE_ADMIN / HOD / RND_COORDINATOR (`isOfficeSeatRole`); one active unit per seat (`SEAT_TAKEN`).
- **Head:** a seat unit's head is the seat holder: `createUnit` sets it, and `assignSeat` (`lib/roles/seats.ts`) calls `syncSeatUnitHeads` after every change (an empty seat = no head; failure audited `FUNCTIONAL_UNIT_HEAD_NOT_SET`, the seat change stands). `SET_HEAD` (no request) only on a unit without a seat (409 `SEAT_HEAD`). `setHead` refuses someone in another unit.
- **Members:** own college only (`pickerColleges`). Faculty: the head requests, their HOD's release is FINAL (`afterHod(kind, collegeUnit)`); they stay in their department (classes, timetable, payroll). Supporting staff = kind `STAFF` (key = login uid, member id `T_`): DEPT group -> their HOD, COLLEGE / ADMIN -> the Principal (`firstStage`); added by a leader = approved at once. `ADD_STAFF_UNIT` / creating with a `staffUnit` adds everyone filed under it directly (`addStaffOfUnit`, no login = skipped and listed in `notes`). Campus units take staff too.
- **Leave / permissions:** `unitFirst` (`leaveRoute.ts`) looks up the unit route BEFORE the HOD question, so an office's staff (department with no HOD) reach the unit head; used by `resolveLeaveTarget`, the permission POST and `rerouteWaiting`. A released request (`releaseUnitRoutes`) whose department has no HOD goes to the Principal.
- **Check-in:** a college unit with no area saved uses its college's area (`attendanceSettingsFor`); campus units still refuse.
- **Leaving:** staff set Resigned / Retired (`supporting-staff/[id]` PATCH) and a purged staff record leave their unit (`endMemberships`).
- **Not yet:** a supporting staff login (COLLEGE_STAFF) as a unit head's workspace user (`UNIT_STAFF_ROLES` has no COLLEGE_STAFF).
- Tests `lib/functionalUnits/{collegeUnits,rules}.test.ts`.
