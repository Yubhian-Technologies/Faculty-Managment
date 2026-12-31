# Module 17: Academics Setup - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Pujya Nigama (`PujyaNigama26`)  
**Includes:** Courses, departments, curriculum, syllabus, subject allocation, calendar, holidays, labs

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 46 |
| API routes | 66 |
| Firestore collections used | 68 |
| Test files | 83 |
| Tests passed / failed / skipped | 752 / 0 / 34 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 43% | 166 |
| `PujyaNigama26` | 17% | 63 |
| `lakshmi-prasad-1` | 12% | 56 |
| `rishikakarla` | 11% | 62 |
| `sreenithyareddi` | 7% | 41 |
| `susmithareddy3112` | 5% | 25 |
| `sivasubbu687-sys` | 4% | 21 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/categories`](../../src/app/%28dashboard%29/academics/categories/page.tsx) |  |  |  |  |
| [`/academics/course-catalog`](../../src/app/%28dashboard%29/academics/course-catalog/page.tsx) |  |  |  |  |
| [`/academics/course-structure`](../../src/app/%28dashboard%29/academics/course-structure/page.tsx) |  |  |  |  |
| [`/academics/holidays/import`](../../src/app/%28dashboard%29/academics/holidays/import/page.tsx) |  |  |  |  |
| [`/academics/holidays`](../../src/app/%28dashboard%29/academics/holidays/page.tsx) |  |  |  |  |
| [`/academics/regulation`](../../src/app/%28dashboard%29/academics/regulation/page.tsx) |  |  |  |  |
| [`/academics/subject-assignments`](../../src/app/%28dashboard%29/academics/subject-assignments/page.tsx) |  |  |  |  |
| [`/academics/subjects-matrix`](../../src/app/%28dashboard%29/academics/subjects-matrix/page.tsx) |  |  |  |  |
| [`/academics/subjects/[subjectId]`](../../src/app/%28dashboard%29/academics/subjects/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/academics/subjects`](../../src/app/%28dashboard%29/academics/subjects/page.tsx) |  |  |  |  |
| [`/academics/syllabus-approvals/[subjectId]`](../../src/app/%28dashboard%29/academics/syllabus-approvals/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/academics/syllabus-approvals`](../../src/app/%28dashboard%29/academics/syllabus-approvals/page.tsx) |  |  |  |  |
| [`/academics/syllabus`](../../src/app/%28dashboard%29/academics/syllabus/page.tsx) |  |  |  |  |
| [`/administration/colleges/[id]/departments/[deptId]`](../../src/app/%28dashboard%29/administration/colleges/%5Bid%5D/departments/%5BdeptId%5D/page.tsx) |  |  |  |  |
| [`/administration/colleges/[id]/departments`](../../src/app/%28dashboard%29/administration/colleges/%5Bid%5D/departments/page.tsx) |  |  |  |  |
| [`/college-office/holidays/import`](../../src/app/%28dashboard%29/college-office/holidays/import/page.tsx) |  |  |  |  |
| [`/college-office/holidays`](../../src/app/%28dashboard%29/college-office/holidays/page.tsx) |  |  |  |  |
| [`/hod/academic-calendar`](../../src/app/%28dashboard%29/hod/academic-calendar/page.tsx) |  |  |  |  |
| [`/hod/holidays`](../../src/app/%28dashboard%29/hod/holidays/page.tsx) |  |  |  |  |
| [`/hod/open-electives/[groupId]/[subjectId]`](../../src/app/%28dashboard%29/hod/open-electives/%5BgroupId%5D/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/hod/open-electives`](../../src/app/%28dashboard%29/hod/open-electives/page.tsx) |  |  |  |  |
| [`/hod/settings/sub-departments/[deptId]/edit`](../../src/app/%28dashboard%29/hod/settings/sub-departments/%5BdeptId%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/settings/sub-departments/[deptId]/new`](../../src/app/%28dashboard%29/hod/settings/sub-departments/%5BdeptId%5D/new/page.tsx) |  |  |  |  |
| [`/hod/settings/sub-departments`](../../src/app/%28dashboard%29/hod/settings/sub-departments/page.tsx) |  |  |  |  |
| [`/hod/setup`](../../src/app/%28dashboard%29/hod/setup/page.tsx) |  |  |  |  |
| [`/hod/subjects`](../../src/app/%28dashboard%29/hod/subjects/page.tsx) |  |  |  |  |
| [`/hod/subjects/syllabus/[subjectId]`](../../src/app/%28dashboard%29/hod/subjects/syllabus/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/departments/[deptId]`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/departments/%5BdeptId%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/departments`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/departments/page.tsx) |  |  |  |  |
| [`/panel/academic-calendar`](../../src/app/%28dashboard%29/panel/academic-calendar/page.tsx) |  |  |  |  |
| [`/panel/holidays`](../../src/app/%28dashboard%29/panel/holidays/page.tsx) |  |  |  |  |
| [`/panel/open-electives/[groupId]/[subjectId]`](../../src/app/%28dashboard%29/panel/open-electives/%5BgroupId%5D/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/panel/open-electives`](../../src/app/%28dashboard%29/panel/open-electives/page.tsx) |  |  |  |  |
| [`/panel/syllabus/[subjectId]`](../../src/app/%28dashboard%29/panel/syllabus/%5BsubjectId%5D/page.tsx) |  |  |  |  |
| [`/principal/courses`](../../src/app/%28dashboard%29/principal/courses/page.tsx) |  |  |  |  |
| [`/principal/departments/[id]/courses/[courseId]/edit`](../../src/app/%28dashboard%29/principal/departments/%5Bid%5D/courses/%5BcourseId%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/departments/[id]/edit`](../../src/app/%28dashboard%29/principal/departments/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/departments/[id]`](../../src/app/%28dashboard%29/principal/departments/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/departments/import`](../../src/app/%28dashboard%29/principal/departments/import/page.tsx) |  |  |  |  |
| [`/principal/departments/new`](../../src/app/%28dashboard%29/principal/departments/new/page.tsx) |  |  |  |  |
| [`/principal/departments`](../../src/app/%28dashboard%29/principal/departments/page.tsx) |  |  |  |  |
| [`/principal/holiday-calendar/import`](../../src/app/%28dashboard%29/principal/holiday-calendar/import/page.tsx) |  |  |  |  |
| [`/principal/holiday-calendar`](../../src/app/%28dashboard%29/principal/holiday-calendar/page.tsx) |  |  |  |  |
| [`/principal/holidays`](../../src/app/%28dashboard%29/principal/holidays/page.tsx) |  |  |  |  |
| [`/student/academic-calendar`](../../src/app/%28dashboard%29/student/academic-calendar/page.tsx) |  |  |  |  |
| [`/student/holidays`](../../src/app/%28dashboard%29/student/holidays/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/departments` | GET |  |  |  |  |
| `/api/administration/colleges/[collegeId]/departments` | GET |  |  |  |  |
| `/api/college/academic-calendar` | GET |  |  |  |  |
| `/api/college/academic-sessions` | GET POST PATCH DELETE |  |  |  |  |
| `/api/college/academic-year/current` | GET |  |  |  |  |
| `/api/college/academic-years` | GET POST DELETE |  |  |  |  |
| `/api/college/academics/overview` | GET |  |  |  |  |
| `/api/college/academics/subject-assignments` | GET |  |  |  |  |
| `/api/college/academics/subjects-matrix` | GET |  |  |  |  |
| `/api/college/academics/subjects/[subjectId]` | GET |  |  |  |  |
| `/api/college/course-academic-years` | GET POST |  |  |  |  |
| `/api/college/course-catalog/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/course-catalog` | GET POST |  |  |  |  |
| `/api/college/courses/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/courses/lookup` | GET |  |  |  |  |
| `/api/college/courses` | GET POST |  |  |  |  |
| `/api/college/departments/[id]/neighbour` | PATCH |  |  |  |  |
| `/api/college/departments/import` | POST |  |  |  |  |
| `/api/college/departments/migrate-managed-branch-subjects` | POST |  |  |  |  |
| `/api/college/departments` | GET POST DELETE PATCH |  |  |  |  |
| `/api/college/hod/subject-semester/impact` | GET |  |  |  |  |
| `/api/college/hod/subject-semester` | POST PATCH DELETE |  |  |  |  |
| `/api/college/holiday-notes` | GET PUT |  |  |  |  |
| `/api/college/holidays/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/holidays/import` | POST |  |  |  |  |
| `/api/college/holidays` | GET POST |  |  |  |  |
| `/api/college/holidays/today` | GET |  |  |  |  |
| `/api/college/holidays/upcoming` | GET |  |  |  |  |
| `/api/college/open-elective-batch-names` | GET POST DELETE |  |  |  |  |
| `/api/college/open-elective-enrollments` | GET POST |  |  |  |  |
| `/api/college/open-elective-groups` | GET POST PATCH |  |  |  |  |
| `/api/college/sem-breaks/[id]` | DELETE |  |  |  |  |
| `/api/college/sem-breaks` | GET POST |  |  |  |  |
| `/api/college/semester-archives/faculty` | GET |  |  |  |  |
| `/api/college/semester-archives` | GET |  |  |  |  |
| `/api/college/special-faculty/departments/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/special-faculty/departments` | GET POST |  |  |  |  |
| `/api/college/subject-categories` | GET POST PATCH DELETE |  |  |  |  |
| `/api/college/subject-semester-assignments/assign-by-code` | POST |  |  |  |  |
| `/api/college/subject-semester-assignments` | GET PATCH DELETE |  |  |  |  |
| `/api/college/subjects/[id]/parts` | GET PUT PATCH |  |  |  |  |
| `/api/college/subjects/[id]/rename` | POST |  |  |  |  |
| `/api/college/subjects/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/subjects/[id]/syllabus-outcomes` | GET PUT POST |  |  |  |  |
| `/api/college/subjects/[id]/syllabus` | POST DELETE |  |  |  |  |
| `/api/college/subjects/categories` | GET |  |  |  |  |
| `/api/college/subjects/import` | POST |  |  |  |  |
| `/api/college/subjects/own-branch-papers` | PUT |  |  |  |  |
| `/api/college/subjects/owned` | GET |  |  |  |  |
| `/api/college/subjects/owner-department` | POST |  |  |  |  |
| `/api/college/subjects/rename-jobs/[jobId]` | GET POST |  |  |  |  |
| `/api/college/subjects` | GET POST |  |  |  |  |
| `/api/college/summer-holidays/[id]` | DELETE |  |  |  |  |
| `/api/college/summer-holidays` | GET POST |  |  |  |  |
| `/api/college/syllabus-approvals` | GET |  |  |  |  |
| `/api/college/working-days/[id]` | DELETE |  |  |  |  |
| `/api/college/working-days` | GET POST |  |  |  |  |
| `/api/cron/semester-close` | POST |  |  |  |  |
| `/api/location/college-browse/departments` | GET |  |  |  |  |
| `/api/location/departments/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/location/departments` | GET POST |  |  |  |  |
| `/api/management/colleges/[collegeId]/courses` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/departments/[deptId]` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/departments` | GET |  |  |  |  |
| `/api/upload/regulation-document` | POST |  |  |  |  |
| `/api/upload/syllabus-document` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `academicYears` |  |  |  |
| `auditLogs` |  |  |  |
| `ceaMarks` |  |  |  |
| `colleges` |  |  |  |
| `courseAcademicYears` |  |  |  |
| `courseCatalog` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentKeys` |  |  |  |
| `departments` |  |  |  |
| `examConfigurations` |  |  |  |
| `examMarksCategories` |  |  |  |
| `faculty` |  |  |  |
| `facultyAssignmentRequests` |  |  |  |
| `facultyMembers` |  |  |  |
| `history` |  |  |  |
| `holidayNotes` |  |  |  |
| `holidays` |  |  |  |
| `internalExamMarks` |  |  |  |
| `locationDepts` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `mentoringSemesters` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midBankRules` |  |  |  |
| `midBankSectionClaims` |  |  |  |
| `midBankSubjectSplits` |  |  |  |
| `midMarksSheets` |  |  |  |
| `midPaperChoices` |  |  |  |
| `midQuestionBanks` |  |  |  |
| `midTimetables` |  |  |  |
| `notifications` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `openElectiveGroups` |  |  |  |
| `questions` |  |  |  |
| `roleSeats` |  |  |  |
| `sectionKeys` |  |  |  |
| `sections` |  |  |  |
| `semBreaks` |  |  |  |
| `semesterArchives` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `settings` |  |  |  |
| `shifts` |  |  |  |
| `specialDepartments` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsGames` |  |  |  |
| `staff` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjectCategories` |  |  |  |
| `subjectKeys` |  |  |  |
| `subjectOutcomes` |  |  |  |
| `subjectRenameJobs` |  |  |  |
| `subjectSemesterAssignments` |  |  |  |
| `subjectSyllabus` |  |  |  |
| `subjects` |  |  |  |
| `summerHolidays` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |
| `workingDays` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/courses/sharedFirstYearManager.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/departments/[id]/neighbour/route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/departments/roleWarning.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/subject-semester-assignments/route.test.ts` | 11 | 0 | 0 |
| `src/app/api/college/subjects/[id]/route.test.ts` | 9 | 0 | 0 |
| `src/app/api/college/subjects/import/route.test.ts` | 5 | 0 | 0 |
| `src/app/api/college/subjects/owner-department/route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/subjects/route.test.ts` | 17 | 0 | 0 |
| `src/components/faculty/departmentAndPlaceUi.test.ts` | 7 | 0 | 0 |
| `src/lib/academic/format.test.ts` | 17 | 0 | 0 |
| `src/lib/college/__tests__/academic-session.test.ts` | 5 | 0 | 0 |
| `src/lib/college/__tests__/academic-structure.test.ts` | 11 | 0 | 0 |
| `src/lib/college/__tests__/semester-propagation.test.ts` | 11 | 0 | 0 |
| `src/lib/college/__tests__/semester.test.ts` | 12 | 0 | 0 |
| `src/lib/college/academicCalendar.test.ts` | 23 | 0 | 0 |
| `src/lib/college/academicCalendarImport.test.ts` | 10 | 0 | 0 |
| `src/lib/college/academicSession.test.ts` | 34 | 0 | 0 |
| `src/lib/college/academicYearStart.test.ts` | 17 | 0 | 0 |
| `src/lib/college/courseYearBatch.test.ts` | 7 | 0 | 0 |
| `src/lib/college/courseYears.test.ts` | 17 | 0 | 0 |
| `src/lib/college/departmentYears.test.ts` | 14 | 0 | 0 |
| `src/lib/college/holidayCalendar.test.ts` | 6 | 0 | 0 |
| `src/lib/college/holidayImportColumns.test.ts` | 6 | 0 | 0 |
| `src/lib/college/holidayNotify.test.ts` | 3 | 0 | 0 |
| `src/lib/college/holidayScope.test.ts` | 8 | 0 | 0 |
| `src/lib/college/holidayYearTable.test.ts` | 2 | 0 | 0 |
| `src/lib/college/prepareSemester.test.ts` | 5 | 0 | 0 |
| `src/lib/college/semester.test.ts` | 10 | 0 | 0 |
| `src/lib/college/semesterArchive.test.ts` | 5 | 0 | 0 |
| `src/lib/college/semesterDates.test.ts` | 15 | 0 | 0 |
| `src/lib/college/semesterDisplay.test.ts` | 6 | 0 | 0 |
| `src/lib/college/semesterOptions.test.ts` | 11 | 0 | 0 |
| `src/lib/college/semesterPhase.test.ts` | 15 | 0 | 0 |
| `src/lib/college/semesterTags.test.ts` | 2 | 0 | 0 |
| `src/lib/departments/attachSubDepartments.emulator.test.ts` | 0 | 0 | 5 |
| `src/lib/departments/departmentKeys.test.ts` | 8 | 0 | 0 |
| `src/lib/departments/departmentPickTree.test.ts` | 8 | 0 | 0 |
| `src/lib/departments/departmentRole.test.ts` | 18 | 0 | 0 |
| `src/lib/departments/departmentTree.test.ts` | 30 | 0 | 0 |
| `src/lib/departments/facultyDepartmentOptions.test.ts` | 11 | 0 | 0 |
| `src/lib/departments/feederOnlyYears.test.ts` | 5 | 0 | 0 |
| `src/lib/departments/hodTree.vwu.test.ts` | 11 | 0 | 0 |
| `src/lib/departments/hodYear.integration.test.ts` | 0 | 0 | 22 |
| `src/lib/departments/mainDepartment.test.ts` | 5 | 0 | 0 |
| `src/lib/departments/migrateManagedBranchSubjects.test.ts` | 12 | 0 | 0 |
| `src/lib/departments/neighbourConnection.test.ts` | 9 | 0 | 0 |
| `src/lib/departments/neighbourLinks.test.ts` | 11 | 0 | 0 |
| `src/lib/departments/officeAccess.test.ts` | 5 | 0 | 0 |
| `src/lib/departments/refFields.test.ts` | 2 | 0 | 0 |
| `src/lib/departments/resolve.test.ts` | 12 | 0 | 0 |
| `src/lib/departments/scope.test.ts` | 26 | 0 | 0 |
| `src/lib/departments/stampIds.test.ts` | 4 | 0 | 0 |
| `src/lib/departments/subDepartmentCourses.test.ts` | 8 | 0 | 0 |
| `src/lib/departments/subDepartmentLabel.test.ts` | 4 | 0 | 0 |
| `src/lib/departments/subDepartmentSharedYear.test.ts` | 3 | 0 | 0 |
| `src/lib/departments/yearDependents.test.ts` | 18 | 0 | 0 |
| `src/lib/faculty/academicProfileChanges.test.ts` | 18 | 0 | 0 |
| `src/lib/faculty/academicProfileCompat.test.ts` | 7 | 0 | 0 |
| `src/lib/faculty/departmentAndPlaceFields.test.ts` | 18 | 0 | 0 |
| `src/lib/location/staffDepartments.test.ts` | 4 | 0 | 0 |
| `src/lib/pdf/academicCalendarTemplate.test.ts` | 3 | 0 | 0 |
| `src/lib/pdf/subjectRegisterTemplate.test.ts` | 11 | 0 | 0 |
| `src/lib/studentPermissions/renameDepartment.integration.test.ts` | 0 | 0 | 7 |
| `src/lib/studentPermissions/renameDepartment.test.ts` | 6 | 0 | 0 |
| `src/lib/subjects/categoryDefinitions.test.ts` | 8 | 0 | 0 |
| `src/lib/subjects/categoryLabel.test.ts` | 5 | 0 | 0 |
| `src/lib/subjects/curriculumOrder.test.ts` | 3 | 0 | 0 |
| `src/lib/subjects/health.test.ts` | 6 | 0 | 0 |
| `src/lib/subjects/hoursSync.test.ts` | 7 | 0 | 0 |
| `src/lib/subjects/importCategory.test.ts` | 3 | 0 | 0 |
| `src/lib/subjects/ownBranchPapers.test.ts` | 9 | 0 | 0 |
| `src/lib/subjects/ownerDepartment.test.ts` | 6 | 0 | 0 |
| `src/lib/subjects/parts.test.ts` | 8 | 0 | 0 |
| `src/lib/subjects/regulationYearNote.test.ts` | 4 | 0 | 0 |
| `src/lib/subjects/rename.test.ts` | 3 | 0 | 0 |
| `src/lib/subjects/report/subjectMatrixReport.test.ts` | 3 | 0 | 0 |
| `src/lib/subjects/services/SubjectAssignService.test.ts` | 17 | 0 | 0 |
| `src/lib/subjects/services/SubjectMasterService.test.ts` | 34 | 0 | 0 |
| `src/lib/subjects/services/courseOwnership.test.ts` | 6 | 0 | 0 |
| `src/lib/subjects/subjectKeys.test.ts` | 2 | 0 | 0 |
| `src/lib/subjects/subjectKeysScript.test.ts` | 5 | 0 | 0 |
| `src/lib/subjects/subjectOrder.test.ts` | 1 | 0 | 0 |
| `src/lib/subjects/syllabus.test.ts` | 9 | 0 | 0 |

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
