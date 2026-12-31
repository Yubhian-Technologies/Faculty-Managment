---
paths:
  - src/lib/functionalUnits/**
  - src/components/functionalUnits/**
  - src/app/api/college/functional-units/**
  - src/app/(dashboard)/principal/functional-units/**
  - src/components/officeUnits/UnitFaculty.tsx
  - src/app/api/college/office-units/faculty/**
---

# College Functional Units (Exam Cell, Library, R&D ...)

- **Same model as the campus units** (`locations/{l}/functionalUnits`), with `collegeId` (a college unit), `seatId` / `seatLabel` (an office seat), `staffUnit` (the name its supporting staff are filed under). Every reader (leave route, attendance, roster, inbox, Working As) works unchanged.
- **Who:** the college's Principal / VP / College Admin (`isCollegeLeader`, `leadsUnitCollege` in `server.ts`): Principal / VP > Functional Units > College Units (`GET api/college/functional-units?view=collegeUnits` = units + `officeSeatOptions` + `staffUnitNames`; `POST` creates). Office seats = every seat except PRINCIPAL / VICE_PRINCIPAL / COLLEGE_ADMIN / HOD / RND_COORDINATOR (`isOfficeSeatRole`); one active unit per seat (`SEAT_TAKEN`).
- **Head:** a seat unit's head is the seat holder: `createUnit` sets it, and `assignSeat` (`lib/roles/seats.ts`) calls `syncSeatUnitHeads` after every change (an empty seat = no head; failure audited `FUNCTIONAL_UNIT_HEAD_NOT_SET`, the seat change stands). `SET_HEAD` (no request) only on a unit without a seat (409 `SEAT_HEAD`). `setHead` refuses someone in another unit.
- **Members:** own college only (`pickerColleges`). Faculty: the head requests, their HOD's release is FINAL (`afterHod(kind, collegeUnit)`); they stay in their department (classes, timetable, payroll). Supporting staff use the campus model (kind `SUPPORTING`, member id `SS_`, `functional-units.md`): DEPT staff in an academic department -> their HOD (final here), everyone else -> the Principal; added by a leader = approved at once. `ADD_STAFF_UNIT` / creating with a `staffUnit` adds everyone filed under it directly (`addStaffOfUnit`, no login = skipped and listed in `notes`). Campus units take staff too. **No students** in a college unit or its sub-units (`kindAllowed`; the pickers hide Student, and Working As hides Student Attendance when every unit headed is a college unit: `?view=exists` `headed[].college`).
- **Leave / permissions:** unchanged from the campus units: `unitStagesForStaff` lets the unit head stand at the HOD step for an office's staff, an Office Unit route (`resolveOfficeRoute`) still wins, and a released request with no HOD goes to the Principal (`releaseUnitRoutes`).
- **My Unit > Faculty** (`/unit-approvals?tab=faculty`, `components/officeUnits/UnitFaculty.tsx`, `lib/functionalUnits/officeFaculty.ts`, `api/college/office-units/faculty`): the head of an Office Unit (`decidingOfficeUnits().headed`) requests faculty from their HOD. Behind it is the college unit this login heads; on the first use one is made for them (named after the office, tied to their seat of the office's head role, NO `staffUnit`, so the office's staff keep their shifts and Office Unit leave route). A login already in another unit (member, sub-unit head, campus unit head) is refused. Requests / release / withdraw then go through `api/college/functional-units/[unitId]`; their leave and permissions are decided at `/functional-units/leave|permissions`.
- **Check-in:** a college unit with no area saved uses its college's area (`attendanceSettingsFor`); campus units still refuse.
- **Leaving:** staff set Resigned / Retired (`supporting-staff/[id]` PATCH) and a purged staff record leave their unit (`endMemberships`).
- Tests `lib/functionalUnits/{collegeUnits,rules}.test.ts`.
