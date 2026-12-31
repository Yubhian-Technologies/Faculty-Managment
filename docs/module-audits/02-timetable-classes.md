# Module 2: Timetable & Classes - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Rishi (`rishikakarla`)  
**Includes:** Section and faculty timetables, lab schedule, class timings, class check-in

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 45 |
| API routes | 33 |
| Firestore collections used | 43 |
| Test files | 59 |
| Tests passed / failed / skipped | 457 / 0 / 17 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 37% | 103 |
| `rishikakarla` | 17% | 57 |
| `sivasubbu687-sys` | 17% | 42 |
| `PujyaNigama26` | 9% | 32 |
| `susmithareddy3112` | 8% | 31 |
| `lakshmi-prasad-1` | 7% | 27 |
| `sreenithyareddi` | 4% | 15 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/teaching-assignments`](../../src/app/%28dashboard%29/academics/teaching-assignments/page.tsx) |  |  |  |  |
| [`/academics/timetable-view`](../../src/app/%28dashboard%29/academics/timetable-view/page.tsx) |  |  |  |  |
| [`/class-leader/labs`](../../src/app/%28dashboard%29/class-leader/labs/page.tsx) |  |  |  |  |
| [`/class-leader/timetable`](../../src/app/%28dashboard%29/class-leader/timetable/page.tsx) |  |  |  |  |
| [`/college-office/timings/[departmentId]/[courseId]/[year]/edit`](../../src/app/%28dashboard%29/college-office/timings/%5BdepartmentId%5D/%5BcourseId%5D/%5Byear%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/timings`](../../src/app/%28dashboard%29/college-office/timings/page.tsx) |  |  |  |  |
| [`/college-office/timings/year/[year]/edit`](../../src/app/%28dashboard%29/college-office/timings/year/%5Byear%5D/edit/page.tsx) |  |  |  |  |
| [`/college-staff/assignment-requests`](../../src/app/%28dashboard%29/college-staff/assignment-requests/page.tsx) |  |  |  |  |
| [`/college-staff/faculty-timetable`](../../src/app/%28dashboard%29/college-staff/faculty-timetable/page.tsx) |  |  |  |  |
| [`/college-staff/students/batches`](../../src/app/%28dashboard%29/college-staff/students/batches/page.tsx) |  |  |  |  |
| [`/college-staff/timetable-incharge/[courseId]/[year]/[sectionId]`](../../src/app/%28dashboard%29/college-staff/timetable-incharge/%5BcourseId%5D/%5Byear%5D/%5BsectionId%5D/page.tsx) |  |  |  |  |
| [`/college-staff/timetable-incharge/[courseId]/[year]`](../../src/app/%28dashboard%29/college-staff/timetable-incharge/%5BcourseId%5D/%5Byear%5D/page.tsx) |  |  |  |  |
| [`/college-staff/timetable-incharge/[courseId]/[year]/teaching-assignments`](../../src/app/%28dashboard%29/college-staff/timetable-incharge/%5BcourseId%5D/%5Byear%5D/teaching-assignments/page.tsx) |  |  |  |  |
| [`/college-staff/timetable-incharge`](../../src/app/%28dashboard%29/college-staff/timetable-incharge/page.tsx) |  |  |  |  |
| [`/exam-cell/timetable-view`](../../src/app/%28dashboard%29/exam-cell/timetable-view/page.tsx) |  |  |  |  |
| [`/hod/assignment-requests`](../../src/app/%28dashboard%29/hod/assignment-requests/page.tsx) |  |  |  |  |
| [`/hod/batches/[id]`](../../src/app/%28dashboard%29/hod/batches/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/batches/new`](../../src/app/%28dashboard%29/hod/batches/new/page.tsx) |  |  |  |  |
| [`/hod/batches`](../../src/app/%28dashboard%29/hod/batches/page.tsx) |  |  |  |  |
| [`/hod/faculty-timetable`](../../src/app/%28dashboard%29/hod/faculty-timetable/page.tsx) |  |  |  |  |
| [`/hod/labs`](../../src/app/%28dashboard%29/hod/labs/page.tsx) |  |  |  |  |
| [`/hod/past-semesters`](../../src/app/%28dashboard%29/hod/past-semesters/page.tsx) |  |  |  |  |
| [`/hod/students/batches`](../../src/app/%28dashboard%29/hod/students/batches/page.tsx) |  |  |  |  |
| [`/hod/teaching-assignments`](../../src/app/%28dashboard%29/hod/teaching-assignments/page.tsx) |  |  |  |  |
| [`/hod/teaching`](../../src/app/%28dashboard%29/hod/teaching/page.tsx) |  |  |  |  |
| [`/hod/timetable-view`](../../src/app/%28dashboard%29/hod/timetable-view/page.tsx) |  |  |  |  |
| [`/hod/timetable/[courseId]/[year]/[sectionId]`](../../src/app/%28dashboard%29/hod/timetable/%5BcourseId%5D/%5Byear%5D/%5BsectionId%5D/page.tsx) |  |  |  |  |
| [`/hod/timetable/[courseId]/[year]`](../../src/app/%28dashboard%29/hod/timetable/%5BcourseId%5D/%5Byear%5D/page.tsx) |  |  |  |  |
| [`/hod/timetable/[courseId]/[year]/teaching-assignments`](../../src/app/%28dashboard%29/hod/timetable/%5BcourseId%5D/%5Byear%5D/teaching-assignments/page.tsx) |  |  |  |  |
| [`/hod/timetable/[courseId]`](../../src/app/%28dashboard%29/hod/timetable/%5BcourseId%5D/page.tsx) |  |  |  |  |
| [`/hod/timetable`](../../src/app/%28dashboard%29/hod/timetable/page.tsx) |  |  |  |  |
| [`/panel/assignment-requests`](../../src/app/%28dashboard%29/panel/assignment-requests/page.tsx) |  |  |  |  |
| [`/panel/labs`](../../src/app/%28dashboard%29/panel/labs/page.tsx) |  |  |  |  |
| [`/panel/past-semesters`](../../src/app/%28dashboard%29/panel/past-semesters/page.tsx) |  |  |  |  |
| [`/panel/students/batches`](../../src/app/%28dashboard%29/panel/students/batches/page.tsx) |  |  |  |  |
| [`/panel/teaching`](../../src/app/%28dashboard%29/panel/teaching/page.tsx) |  |  |  |  |
| [`/panel/timetable-incharge/[courseId]/[year]/[sectionId]`](../../src/app/%28dashboard%29/panel/timetable-incharge/%5BcourseId%5D/%5Byear%5D/%5BsectionId%5D/page.tsx) |  |  |  |  |
| [`/panel/timetable-incharge/[courseId]/[year]`](../../src/app/%28dashboard%29/panel/timetable-incharge/%5BcourseId%5D/%5Byear%5D/page.tsx) |  |  |  |  |
| [`/panel/timetable-incharge/[courseId]/[year]/teaching-assignments`](../../src/app/%28dashboard%29/panel/timetable-incharge/%5BcourseId%5D/%5Byear%5D/teaching-assignments/page.tsx) |  |  |  |  |
| [`/panel/timetable-incharge`](../../src/app/%28dashboard%29/panel/timetable-incharge/page.tsx) |  |  |  |  |
| [`/principal/labs`](../../src/app/%28dashboard%29/principal/labs/page.tsx) |  |  |  |  |
| [`/principal/timetable/[courseId]/[year]/[sectionId]`](../../src/app/%28dashboard%29/principal/timetable/%5BcourseId%5D/%5Byear%5D/%5BsectionId%5D/page.tsx) |  |  |  |  |
| [`/principal/timetable`](../../src/app/%28dashboard%29/principal/timetable/page.tsx) |  |  |  |  |
| [`/student/labs`](../../src/app/%28dashboard%29/student/labs/page.tsx) |  |  |  |  |
| [`/student/timetable`](../../src/app/%28dashboard%29/student/timetable/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/after-college-periods` | GET PUT |  |  |  |  |
| `/api/college/class-leader/timetable` | GET |  |  |  |  |
| `/api/college/course-year-timings` | GET POST PATCH |  |  |  |  |
| `/api/college/faculty-assignment-requests/[id]` | PATCH |  |  |  |  |
| `/api/college/faculty-assignment-requests` | GET POST DELETE |  |  |  |  |
| `/api/college/faculty-load` | GET |  |  |  |  |
| `/api/college/faculty-schedule` | GET |  |  |  |  |
| `/api/college/lab-roles` | GET PUT |  |  |  |  |
| `/api/college/labs/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/labs/availability` | GET |  |  |  |  |
| `/api/college/labs/people` | GET |  |  |  |  |
| `/api/college/labs` | GET POST |  |  |  |  |
| `/api/college/labs/schedule` | GET |  |  |  |  |
| `/api/college/open-elective-batches` | GET POST DELETE |  |  |  |  |
| `/api/college/section-lab-batch-settings/periods` | PUT |  |  |  |  |
| `/api/college/section-lab-batch-settings` | GET PUT |  |  |  |  |
| `/api/college/section-lab-batch-settings/sections` | GET |  |  |  |  |
| `/api/college/section-lab-batches` | GET PUT PATCH |  |  |  |  |
| `/api/college/settings/teaching-load-signatures` | GET PUT |  |  |  |  |
| `/api/college/settings/timetable-signatures` | GET PUT |  |  |  |  |
| `/api/college/student/me/timetable` | GET |  |  |  |  |
| `/api/college/teaching-assignments/[id]/replace-faculty` | POST |  |  |  |  |
| `/api/college/teaching-assignments/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/teaching-assignments` | GET POST DELETE |  |  |  |  |
| `/api/college/timetable-incharges` | GET POST DELETE |  |  |  |  |
| `/api/college/timetable-slots/[id]` | DELETE |  |  |  |  |
| `/api/college/timetable-slots/export-all` | GET |  |  |  |  |
| `/api/college/timetable-slots` | GET POST |  |  |  |  |
| `/api/college/timetable/draft` | GET POST PATCH DELETE |  |  |  |  |
| `/api/college/timetable/publish` | POST |  |  |  |  |
| `/api/college/timetable/reset` | DELETE |  |  |  |  |
| `/api/college/timetable/subject-color` | PATCH |  |  |  |  |
| `/api/college/timetable/unpin` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `auditLogs` |  |  |  |
| `ceaMarks` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `examMidSchedules` |  |  |  |
| `examSettings` |  |  |  |
| `facultyAssignmentRequests` |  |  |  |
| `facultyMembers` |  |  |  |
| `internalExamMarks` |  |  |  |
| `invigilationDuties` |  |  |  |
| `labAttendanceAllocations` |  |  |  |
| `labRoleSettings` |  |  |  |
| `labs` |  |  |  |
| `leaveRequests` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midMarksSheets` |  |  |  |
| `notifications` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `openElectiveGroups` |  |  |  |
| `readModels` |  |  |  |
| `sectionLabBatchSettings` |  |  |  |
| `sectionLabFacultyWindows` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `staffAdjustments` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjectSemesterAssignments` |  |  |  |
| `subjects` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableDrafts` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/faculty-load/facultyLoad.crt.test.ts` | 5 | 0 | 0 |
| `src/app/api/college/faculty-schedule/route.test.ts` | 11 | 0 | 0 |
| `src/app/api/college/section-lab-batch-settings/labBatchSettings.emulator.test.ts` | 0 | 0 | 7 |
| `src/app/api/college/settings/teaching-load-signatures/route.test.ts` | 1 | 0 | 0 |
| `src/app/api/college/settings/timetable-signatures/route.test.ts` | 1 | 0 | 0 |
| `src/app/api/college/student/me/timetable/route.test.ts` | 10 | 0 | 0 |
| `src/app/api/college/timetable-slots/route.catalogCache.test.ts` | 14 | 0 | 0 |
| `src/components/labs/labScheduleModel.test.ts` | 12 | 0 | 0 |
| `src/lib/departments/timetablePick.test.ts` | 17 | 0 | 0 |
| `src/lib/faculty/previousTeaching.emulator.test.ts` | 0 | 0 | 10 |
| `src/lib/faculty/previousTeaching.test.ts` | 22 | 0 | 0 |
| `src/lib/labs/occupancy.test.ts` | 15 | 0 | 0 |
| `src/lib/labs/roles.test.ts` | 14 | 0 | 0 |
| `src/lib/midTimetable/rules.test.ts` | 8 | 0 | 0 |
| `src/lib/midTimetable/sessionSplit.test.ts` | 1 | 0 | 0 |
| `src/lib/students/labPeriodBatches.test.ts` | 16 | 0 | 0 |
| `src/lib/students/sectionTimetableData.test.ts` | 3 | 0 | 0 |
| `src/lib/subjects/timetableOrder.test.ts` | 1 | 0 | 0 |
| `src/lib/teaching/assignmentSemester.test.ts` | 7 | 0 | 0 |
| `src/lib/teaching/assignmentView.test.ts` | 16 | 0 | 0 |
| `src/lib/teaching/buildTeachingLoadRows.crt.test.ts` | 3 | 0 | 0 |
| `src/lib/teaching/createAssignment.test.ts` | 13 | 0 | 0 |
| `src/lib/teaching/deleteAssignment.test.ts` | 8 | 0 | 0 |
| `src/lib/teaching/replaceFaculty.test.ts` | 9 | 0 | 0 |
| `src/lib/teaching/requestAllocations.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/afterCollege.test.ts` | 7 | 0 | 0 |
| `src/lib/timetable/catalogSubjects.test.ts` | 8 | 0 | 0 |
| `src/lib/timetable/currentPeriod.continuousPeriods.test.ts` | 18 | 0 | 0 |
| `src/lib/timetable/currentPeriod.semesterPhase.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/currentPeriod.sharedSlots.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/declaredBusy.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/deleteSlot.test.ts` | 3 | 0 | 0 |
| `src/lib/timetable/draftFacultyIds.test.ts` | 9 | 0 | 0 |
| `src/lib/timetable/facultyOverlap.test.ts` | 14 | 0 | 0 |
| `src/lib/timetable/facultySlots.test.ts` | 17 | 0 | 0 |
| `src/lib/timetable/facultySlotsWriters.inventory.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/facultySpans.test.ts` | 6 | 0 | 0 |
| `src/lib/timetable/facultyTimetablePdf.test.ts` | 3 | 0 | 0 |
| `src/lib/timetable/facultyTimetableSlots.test.ts` | 2 | 0 | 0 |
| `src/lib/timetable/gridModel.test.ts` | 13 | 0 | 0 |
| `src/lib/timetable/guards.concurrency.test.ts` | 7 | 0 | 0 |
| `src/lib/timetable/hoursMatch.test.ts` | 9 | 0 | 0 |
| `src/lib/timetable/loadContext.test.ts` | 9 | 0 | 0 |
| `src/lib/timetable/logoAsset.test.ts` | 4 | 0 | 0 |
| `src/lib/timetable/mainDepartment.test.ts` | 2 | 0 | 0 |
| `src/lib/timetable/overlay.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/periodAdjacency.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/periodTimingCheck.test.ts` | 2 | 0 | 0 |
| `src/lib/timetable/pinSlot.test.ts` | 13 | 0 | 0 |
| `src/lib/timetable/publishDraft.test.ts` | 20 | 0 | 0 |
| `src/lib/timetable/sharedYearTiming.test.ts` | 3 | 0 | 0 |
| `src/lib/timetable/signatureAuthority.test.ts` | 9 | 0 | 0 |
| `src/lib/timetable/slotQueries.test.ts` | 3 | 0 | 0 |
| `src/lib/timetable/slotScope.test.ts` | 14 | 0 | 0 |
| `src/lib/timetable/subjectAbbreviation.test.ts` | 4 | 0 | 0 |
| `src/lib/timetable/timetableExport.test.ts` | 3 | 0 | 0 |
| `src/lib/timetable/timetableHeader.test.ts` | 7 | 0 | 0 |
| `src/lib/timetable/timingRules.test.ts` | 5 | 0 | 0 |
| `src/lib/timetable/weeklyPeriodCount.test.ts` | 1 | 0 | 0 |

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
