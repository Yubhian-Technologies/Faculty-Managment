---
paths:
  - "src/lib/programmes/**"
  - "src/components/programmes/**"
  - "src/app/api/college/programme-*/**"
---

# Honors and Minor classes (phase 1: attendance only)

- **Subject:** curriculum category `HONORS` / `MINOR` (`programmeKindOf`), assigned to a semester with Assign by Code. Normal Subject Allocation refuses it. A class = one subject + offering department + term (`programmeClassId`); its record (faculty, weekly periods) is `programmeClasses/{classId}__{ay}__s{sem}`.
- **Who:** each student's OWN HOD / Timetable Incharge adds them (`enrollAuthority`); Honors = own department's subjects, Minor = any department's. The offering department sets faculty and periods. Not both Honors and Minor in one academic year.
- **Elective machinery reused:** enrolments in `openElectiveEnrollments` (+`programme`; skip those where electives are meant, see `examFees/subjects.ts`); section assignments + slots carry `electiveGroupId = prog_...`, `electiveBatch "1"`, `programme`. `syncProgrammeClass` builds them from the class record after every change.
- **Clash:** a period is refused when an opted student (or the faculty member) has another class then, or a section's period timings differ (`clash.ts`); `pinSlot` / `createAssignment` keep regular classes out of those cells.
- **Attendance:** marked on the ordinary Mark Attendance screen, like any class (not the elective card): `today-periods` lists one row per class and period, POST `student-attendance` opens it, PATCH `[id]` submits it, the offline queue included (`lib/programmes/marking.ts`). Saved in `programmeAttendance`, NEVER in `studentAttendance`; no DRAFT is written (readers count every document as held). Every new reader of slots or section assignments must skip `isProgramme` (percentages, reminders, marks lists, feedback, exam fees already do).
- **Late posting:** the regular Missed Classes card, same Late Marking rules, never by a substitute. The reason travels with the submit (no draft holds it). The offering department's HOD is told.
- **Correction:** Attendance Completion (HOD / Principal) > "Honors / Minor Attendance Correction" (`programme-attendance/correction`, `lib/programmes/correction.ts`): the offering department's HOD or the Principal, period ended, edit window, reason, audit; a period nobody posted can be posted here.
- **After-college periods** (`lib/timetable/afterCollege.ts`): one college-wide list (max 4), set by College Office / Principal on College Timings, saved in `settings/afterCollegePeriods` and copied as `afterPeriods` onto every `courseYearTimings` doc. Numbered above every day's periods; a number is kept once given. Only lookups by period number read them (`periodsOfTiming`), so day grids and period counts are unchanged; a timetable view shows their column only when it holds such a class (`buildTimetableColumns` `show`). Early check-out: an after-college class not yet over keeps its faculty's check-out early. Leave substitutes for a Honors / Minor period are offered as Same Department / All Departments only; Adjust a Class adds the requester's department to the section teachers.
- **Not built yet:** re-sync when a student changes section (saving the class, or adding / removing a student, re-syncs); an Honors / Minor tag on timetables; missed-period reminders.
- Test: `lib/programmes/programmes.emulator.test.ts`.
