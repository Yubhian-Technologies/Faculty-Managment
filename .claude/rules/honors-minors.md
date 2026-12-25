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
- **Attendance:** marked on the elective card (`open-elective-attendance`), saved in `programmeAttendance`, NEVER in `studentAttendance`. Every new reader of slots or section assignments must skip `isProgramme` (percentages, reminders, marks lists, feedback, exam fees already do).
- **Late posting:** Mark Attendance > "Missed Honors and Minor Classes" (`programme-attendance/late`, `lib/programmes/missed.ts`), same `lateMarkDays` / `checkLatePeriod` rules as regular classes, reason required, never by a substitute; posted through `open-elective-attendance` with `lateMark`; a submitted period is refused. The offering department's HOD is told. Regular Missed Classes skips programme periods.
- **Correction:** Attendance Completion (HOD / Principal) > "Honors / Minor Attendance Correction" (`programme-attendance/correction`, `lib/programmes/correction.ts`): the offering department's HOD or the Principal, period ended, edit window, reason, audit; a period nobody posted can be posted here.
- **Not built yet:** re-sync when a student changes section (saving the class, or adding / removing a student, re-syncs); an Honors / Minor tag on timetables; missed-period reminders.
- Test: `lib/programmes/programmes.emulator.test.ts`.
