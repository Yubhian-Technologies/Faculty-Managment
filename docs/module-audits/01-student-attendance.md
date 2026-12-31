# Module 1: Student Attendance - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** Susmitha (`susmithareddy3112`)  
**Includes:** Mark, register, edits, day report, offline marking, import, topics covered

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 35 |
| API routes | 27 |
| Firestore collections used | 41 |
| Test files | 16 |
| Tests passed / failed / skipped | 78 / 0 / 10 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 30% | 67 |
| `GurunadaRao` | 27% | 60 |
| `susmithareddy3112` | 17% | 23 |
| `lakshmi-prasad-1` | 10% | 18 |
| `PujyaNigama26` | 6% | 17 |
| `sivasubbu687-sys` | 6% | 10 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/college-office/attendance-import`](../../src/app/%28dashboard%29/college-office/attendance-import/page.tsx) |  |  |  |  |
| [`/college-office/attendance-reports`](../../src/app/%28dashboard%29/college-office/attendance-reports/page.tsx) |  |  |  |  |
| [`/college-office/day-report`](../../src/app/%28dashboard%29/college-office/day-report/page.tsx) |  |  |  |  |
| [`/college-office/student-attendance-import`](../../src/app/%28dashboard%29/college-office/student-attendance-import/page.tsx) |  |  |  |  |
| [`/college-office/students/[studentId]/attendance`](../../src/app/%28dashboard%29/college-office/students/%5BstudentId%5D/attendance/page.tsx) |  |  |  |  |
| [`/college-staff/mark-attendance`](../../src/app/%28dashboard%29/college-staff/mark-attendance/page.tsx) |  |  |  |  |
| [`/exam-cell/attendance-import`](../../src/app/%28dashboard%29/exam-cell/attendance-import/page.tsx) |  |  |  |  |
| [`/exam-cell/attendance-report`](../../src/app/%28dashboard%29/exam-cell/attendance-report/page.tsx) |  |  |  |  |
| [`/hod/absent-report`](../../src/app/%28dashboard%29/hod/absent-report/page.tsx) |  |  |  |  |
| [`/hod/attendance-completion`](../../src/app/%28dashboard%29/hod/attendance-completion/page.tsx) |  |  |  |  |
| [`/hod/attendance-history`](../../src/app/%28dashboard%29/hod/attendance-history/page.tsx) |  |  |  |  |
| [`/hod/attendance-import`](../../src/app/%28dashboard%29/hod/attendance-import/page.tsx) |  |  |  |  |
| [`/hod/attendance-reports`](../../src/app/%28dashboard%29/hod/attendance-reports/page.tsx) |  |  |  |  |
| [`/hod/day-report`](../../src/app/%28dashboard%29/hod/day-report/page.tsx) |  |  |  |  |
| [`/hod/shortage-report`](../../src/app/%28dashboard%29/hod/shortage-report/page.tsx) |  |  |  |  |
| [`/hod/student-attendance-import`](../../src/app/%28dashboard%29/hod/student-attendance-import/page.tsx) |  |  |  |  |
| [`/hod/students/[studentId]/attendance`](../../src/app/%28dashboard%29/hod/students/%5BstudentId%5D/attendance/page.tsx) |  |  |  |  |
| [`/library/attendance-import`](../../src/app/%28dashboard%29/library/attendance-import/page.tsx) |  |  |  |  |
| [`/panel/mark-attendance`](../../src/app/%28dashboard%29/panel/mark-attendance/page.tsx) |  |  |  |  |
| [`/panel/students/[studentId]/attendance`](../../src/app/%28dashboard%29/panel/students/%5BstudentId%5D/attendance/page.tsx) |  |  |  |  |
| [`/panel/topics-covered`](../../src/app/%28dashboard%29/panel/topics-covered/page.tsx) |  |  |  |  |
| [`/principal/absent-report`](../../src/app/%28dashboard%29/principal/absent-report/page.tsx) |  |  |  |  |
| [`/principal/attendance-completion`](../../src/app/%28dashboard%29/principal/attendance-completion/page.tsx) |  |  |  |  |
| [`/principal/attendance-history/[...slug]`](../../src/app/%28dashboard%29/principal/attendance-history/%5B...slug%5D/page.tsx) |  |  |  |  |
| [`/principal/attendance-history`](../../src/app/%28dashboard%29/principal/attendance-history/page.tsx) |  |  |  |  |
| [`/principal/attendance-import`](../../src/app/%28dashboard%29/principal/attendance-import/page.tsx) |  |  |  |  |
| [`/principal/attendance-report/[uid]`](../../src/app/%28dashboard%29/principal/attendance-report/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/principal/attendance-report`](../../src/app/%28dashboard%29/principal/attendance-report/page.tsx) |  |  |  |  |
| [`/principal/attendance-reports/[...slug]`](../../src/app/%28dashboard%29/principal/attendance-reports/%5B...slug%5D/page.tsx) |  |  |  |  |
| [`/principal/attendance-reports`](../../src/app/%28dashboard%29/principal/attendance-reports/page.tsx) |  |  |  |  |
| [`/principal/day-report`](../../src/app/%28dashboard%29/principal/day-report/page.tsx) |  |  |  |  |
| [`/principal/shortage-report`](../../src/app/%28dashboard%29/principal/shortage-report/page.tsx) |  |  |  |  |
| [`/principal/students/[studentId]/attendance`](../../src/app/%28dashboard%29/principal/students/%5BstudentId%5D/attendance/page.tsx) |  |  |  |  |
| [`/student/attendance`](../../src/app/%28dashboard%29/student/attendance/page.tsx) |  |  |  |  |
| [`/t-and-p/attendance-import`](../../src/app/%28dashboard%29/t-and-p/attendance-import/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/attendance-percentage-report` | GET |  |  |  |  |
| `/api/college/class-work-records/register` | GET |  |  |  |  |
| `/api/college/class-work-records` | GET |  |  |  |  |
| `/api/college/class-work-records/sections` | GET |  |  |  |  |
| `/api/college/day-report` | GET |  |  |  |  |
| `/api/college/faculty-attendance-completion` | GET |  |  |  |  |
| `/api/college/hod/day-report/history` | GET |  |  |  |  |
| `/api/college/hod/day-report` | GET |  |  |  |  |
| `/api/college/open-elective-attendance` | GET POST |  |  |  |  |
| `/api/college/principal/day-report/history` | GET |  |  |  |  |
| `/api/college/principal/day-report` | GET |  |  |  |  |
| `/api/college/section-attendance-report` | GET |  |  |  |  |
| `/api/college/section-day-register` | GET |  |  |  |  |
| `/api/college/student-attendance-history` | GET |  |  |  |  |
| `/api/college/student-attendance/[id]` | PATCH |  |  |  |  |
| `/api/college/student-attendance/late-mark` | GET |  |  |  |  |
| `/api/college/student-attendance/not-marked` | GET |  |  |  |  |
| `/api/college/student-attendance/office-correction/[id]` | PATCH |  |  |  |  |
| `/api/college/student-attendance/office-correction` | POST |  |  |  |  |
| `/api/college/student-attendance/on-duty-detail` | GET |  |  |  |  |
| `/api/college/student-attendance/past-import/joining-dates` | POST |  |  |  |  |
| `/api/college/student-attendance/past-import/rollback` | POST |  |  |  |  |
| `/api/college/student-attendance/past-import` | POST |  |  |  |  |
| `/api/college/student-attendance` | POST |  |  |  |  |
| `/api/college/student-attendance/today-periods` | GET |  |  |  |  |
| `/api/college/student-attendance/units` | GET |  |  |  |  |
| `/api/college/topics-covered` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `attendanceBroughtForward` |  |  |  |
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentHistory` |  |  |  |
| `departmentOfficeAccess` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `holidays` |  |  |  |
| `internalExamMarks` |  |  |  |
| `invigilationDuties` |  |  |  |
| `issuedCertificates` |  |  |  |
| `leaveRequests` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midExamPlans` |  |  |  |
| `midTimetables` |  |  |  |
| `onDutyDays` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `openElectiveGroups` |  |  |  |
| `permissionRequests` |  |  |  |
| `sections` |  |  |  |
| `semBreaks` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `settings` |  |  |  |
| `staffAdjustments` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjectSyllabus` |  |  |  |
| `subjects` |  |  |  |
| `summerHolidays` |  |  |  |
| `supportingStaff` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/(dashboard)/panel/mark-attendance/groupTodayPeriods.test.ts` | 5 | 0 | 0 |
| `src/app/api/college/class-work-records/previousSemester.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/class-work-records/route.batchPercent.test.ts` | 1 | 0 | 0 |
| `src/app/api/college/faculty-attendance-completion/substitute.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/section-attendance-report/semester.test.ts` | 1 | 0 | 0 |
| `src/app/api/college/student-attendance/office-correction/officeCorrection.patch.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/student-attendance/pastImport.emulator.test.ts` | 0 | 0 | 10 |
| `src/app/api/college/student-attendance/studentAttendance.checkIn.test.ts` | 9 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.crt.test.ts` | 10 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.lateMark.test.ts` | 6 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.offline.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.patch.test.ts` | 10 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.post.test.ts` | 6 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.substituteCover.test.ts` | 12 | 0 | 0 |
| `src/app/api/college/student-attendance/studentAttendance.substituteLab.test.ts` | 2 | 0 | 0 |
| `src/lib/studentAttendance/shortage.test.ts` | 4 | 0 | 0 |

### Failing App-Wide Tests

- The template in StudentAttendanceImport.tsx is not registered (`src/lib/import/importTemplates.inventory.test.ts`)

## 7. Checks

- [ ] Every menu page opens, on desktop and phone.
- [ ] Add, edit, delete and approve work.
- [ ] Each role sees only what it should; another college's and another department's data is refused.
- [ ] Resigned or retired faculty cannot change anything.
- [ ] Two people acting on the same record at once does not lose a change.
- [ ] Pressing Submit twice does not create two records.
- [ ] Dates are DD/MM/YYYY and use IST.
- [ ] Exports, imports and PDFs match the screen.
- [ ] Notifications reach the right people.
- [ ] Lists load without reading a whole collection when a filtered query would do.

## 8. Findings

Severity: **High** = wrong data, lost data, or access that should be refused. **Medium** = a task cannot be completed. **Low** = wording or layout.

| # | Severity | Screen / route | What happens | Steps to repeat | Fix / PR | Status |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |

## 9. Result

Ready for the pilot: Yes / No

Open items:
