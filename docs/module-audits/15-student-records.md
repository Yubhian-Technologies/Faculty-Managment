# Module 15: Student Records - Audit Report

**Owner:** Prasad (`lakshmi-prasad-1`)  
**Backup:** Rishi (`rishikakarla`)  
**Includes:** Students, import and export, photos, sections, detained, certificates, profile PDF

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 39 |
| API routes | 63 |
| Firestore collections used | 46 |
| Test files | 99 |
| Tests passed / failed / skipped | 1048 / 0 / 95 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `lakshmi-prasad-1` | 38% | 56 |
| `rishikakarla` | 21% | 57 |
| `GurunadaRao` | 14% | 49 |
| `sreenithyareddi` | 10% | 31 |
| `PujyaNigama26` | 9% | 28 |
| `susmithareddy3112` | 4% | 15 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/certificates`](../../src/app/%28dashboard%29/certificates/page.tsx) |  |  |  |  |
| [`/college-office/certificates`](../../src/app/%28dashboard%29/college-office/certificates/page.tsx) |  |  |  |  |
| [`/college-office/detained-students`](../../src/app/%28dashboard%29/college-office/detained-students/page.tsx) |  |  |  |  |
| [`/college-office/graduates`](../../src/app/%28dashboard%29/college-office/graduates/page.tsx) |  |  |  |  |
| [`/college-office/semester-changeover`](../../src/app/%28dashboard%29/college-office/semester-changeover/page.tsx) |  |  |  |  |
| [`/college-office/semester-promotion`](../../src/app/%28dashboard%29/college-office/semester-promotion/page.tsx) |  |  |  |  |
| [`/college-office/staff-certificates`](../../src/app/%28dashboard%29/college-office/staff-certificates/page.tsx) |  |  |  |  |
| [`/college-office/students/[studentId]`](../../src/app/%28dashboard%29/college-office/students/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/college-office/students/import`](../../src/app/%28dashboard%29/college-office/students/import/page.tsx) |  |  |  |  |
| [`/college-office/students`](../../src/app/%28dashboard%29/college-office/students/page.tsx) |  |  |  |  |
| [`/exam-cell/certificate-requests`](../../src/app/%28dashboard%29/exam-cell/certificate-requests/page.tsx) |  |  |  |  |
| [`/functional-units/students`](../../src/app/%28dashboard%29/functional-units/students/page.tsx) |  |  |  |  |
| [`/hod/certificate-requests`](../../src/app/%28dashboard%29/hod/certificate-requests/page.tsx) |  |  |  |  |
| [`/hod/detained-students`](../../src/app/%28dashboard%29/hod/detained-students/page.tsx) |  |  |  |  |
| [`/hod/sections/[id]/edit`](../../src/app/%28dashboard%29/hod/sections/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/sections/[id]`](../../src/app/%28dashboard%29/hod/sections/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/sections/new`](../../src/app/%28dashboard%29/hod/sections/new/page.tsx) |  |  |  |  |
| [`/hod/sections`](../../src/app/%28dashboard%29/hod/sections/page.tsx) |  |  |  |  |
| [`/hod/semester-promotion`](../../src/app/%28dashboard%29/hod/semester-promotion/page.tsx) |  |  |  |  |
| [`/hod/settings/class-representatives`](../../src/app/%28dashboard%29/hod/settings/class-representatives/page.tsx) |  |  |  |  |
| [`/hod/students/[studentId]`](../../src/app/%28dashboard%29/hod/students/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/hod/students`](../../src/app/%28dashboard%29/hod/students/page.tsx) |  |  |  |  |
| [`/hostel/certificate-requests`](../../src/app/%28dashboard%29/hostel/certificate-requests/page.tsx) |  |  |  |  |
| [`/library/certificate-requests`](../../src/app/%28dashboard%29/library/certificate-requests/page.tsx) |  |  |  |  |
| [`/panel/certificates`](../../src/app/%28dashboard%29/panel/certificates/page.tsx) |  |  |  |  |
| [`/panel/section`](../../src/app/%28dashboard%29/panel/section/page.tsx) |  |  |  |  |
| [`/panel/students/class-representatives`](../../src/app/%28dashboard%29/panel/students/class-representatives/page.tsx) |  |  |  |  |
| [`/panel/students`](../../src/app/%28dashboard%29/panel/students/page.tsx) |  |  |  |  |
| [`/pd/certificate-requests`](../../src/app/%28dashboard%29/pd/certificate-requests/page.tsx) |  |  |  |  |
| [`/placement-dept/certificate-requests`](../../src/app/%28dashboard%29/placement-dept/certificate-requests/page.tsx) |  |  |  |  |
| [`/principal/detained-students`](../../src/app/%28dashboard%29/principal/detained-students/page.tsx) |  |  |  |  |
| [`/principal/graduates`](../../src/app/%28dashboard%29/principal/graduates/page.tsx) |  |  |  |  |
| [`/principal/sections/[id]`](../../src/app/%28dashboard%29/principal/sections/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/sections`](../../src/app/%28dashboard%29/principal/sections/page.tsx) |  |  |  |  |
| [`/principal/semester-changeover`](../../src/app/%28dashboard%29/principal/semester-changeover/page.tsx) |  |  |  |  |
| [`/principal/semester-promotion`](../../src/app/%28dashboard%29/principal/semester-promotion/page.tsx) |  |  |  |  |
| [`/principal/students/[studentId]`](../../src/app/%28dashboard%29/principal/students/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/principal/students`](../../src/app/%28dashboard%29/principal/students/page.tsx) |  |  |  |  |
| [`/student/certificates`](../../src/app/%28dashboard%29/student/certificates/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/certificate-config/install` | POST |  |  |  |  |
| `/api/college/certificate-config` | GET |  |  |  |  |
| `/api/college/certificate-config/settings` | PUT |  |  |  |  |
| `/api/college/certificate-config/templates/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/certificate-config/templates` | POST |  |  |  |  |
| `/api/college/certificate-config/types/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/certificate-config/types` | POST |  |  |  |  |
| `/api/college/certificate-requests/[id]/exam-cell` | PATCH |  |  |  |  |
| `/api/college/certificate-requests/[id]/issue` | POST PATCH |  |  |  |  |
| `/api/college/certificate-requests/[id]/preview` | POST |  |  |  |  |
| `/api/college/certificate-requests/[id]/result` | GET |  |  |  |  |
| `/api/college/certificate-requests/[id]` | GET PATCH |  |  |  |  |
| `/api/college/certificate-requests/[id]/student` | GET |  |  |  |  |
| `/api/college/certificate-requests/batch` | GET POST |  |  |  |  |
| `/api/college/certificate-requests/bulk-clear` | POST |  |  |  |  |
| `/api/college/certificate-requests/overview` | GET |  |  |  |  |
| `/api/college/certificate-requests` | GET POST |  |  |  |  |
| `/api/college/certificates/[id]/document` | GET |  |  |  |  |
| `/api/college/certificates/[id]/revoke` | POST |  |  |  |  |
| `/api/college/certificates/file` | GET |  |  |  |  |
| `/api/college/certificates` | GET |  |  |  |  |
| `/api/college/hod/students-overview` | GET |  |  |  |  |
| `/api/college/section-class-representatives` | PATCH |  |  |  |  |
| `/api/college/sections/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/sections/lookup` | GET |  |  |  |  |
| `/api/college/sections` | GET POST |  |  |  |  |
| `/api/college/semester-changeover/calendar` | GET POST DELETE |  |  |  |  |
| `/api/college/semester-changeover/dates` | GET POST |  |  |  |  |
| `/api/college/student-strength` | GET |  |  |  |  |
| `/api/college/student-strength/students` | GET |  |  |  |  |
| `/api/college/students/[id]/create-login` | POST |  |  |  |  |
| `/api/college/students/[id]/lifecycle` | POST |  |  |  |  |
| `/api/college/students/[id]/profile` | GET |  |  |  |  |
| `/api/college/students/[id]/reset-login-password` | POST |  |  |  |  |
| `/api/college/students/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/students/bulk-create-login` | POST |  |  |  |  |
| `/api/college/students/bulk-delete` | POST |  |  |  |  |
| `/api/college/students/bulk-move` | POST |  |  |  |  |
| `/api/college/students/bulk-update/apply` | POST |  |  |  |  |
| `/api/college/students/bulk-update/preview` | POST |  |  |  |  |
| `/api/college/students/distribute` | POST |  |  |  |  |
| `/api/college/students/final-list-sync` | POST |  |  |  |  |
| `/api/college/students/hosteller-list` | GET POST |  |  |  |  |
| `/api/college/students/hosteller-sync` | POST |  |  |  |  |
| `/api/college/students/import-excel` | POST |  |  |  |  |
| `/api/college/students/lifecycle/bulk` | POST |  |  |  |  |
| `/api/college/students/lifecycle/register` | GET |  |  |  |  |
| `/api/college/students/map-roll-numbers/apply` | POST |  |  |  |  |
| `/api/college/students/map-roll-numbers/preview` | POST |  |  |  |  |
| `/api/college/students/photos/match` | POST |  |  |  |  |
| `/api/college/students/photos/upload` | POST |  |  |  |  |
| `/api/college/students/profile-search` | GET |  |  |  |  |
| `/api/college/students/promote` | POST |  |  |  |  |
| `/api/college/students/renumber` | POST |  |  |  |  |
| `/api/college/students` | GET POST |  |  |  |  |
| `/api/college/students/semester-promotion` | GET POST |  |  |  |  |
| `/api/location/college-browse/students` | GET |  |  |  |  |
| `/api/upload/certificate-attachment` | POST |  |  |  |  |
| `/api/upload/certificate-document` | POST |  |  |  |  |
| `/api/upload/certificate-signature` | POST |  |  |  |  |
| `/api/upload/certificate` | POST |  |  |  |  |
| `/api/upload/certificates` | POST |  |  |  |  |
| `/api/upload/student-document` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicCalendars` |  |  |  |
| `academicSessions` |  |  |  |
| `academicYears` |  |  |  |
| `approvalRequests` |  |  |  |
| `auditLogs` |  |  |  |
| `certificateCounters` |  |  |  |
| `certificateRequests` |  |  |  |
| `certificateSettings` |  |  |  |
| `certificateSubmissionGuards` |  |  |  |
| `certificateTemplates` |  |  |  |
| `certificateTypes` |  |  |  |
| `certificateVerifications` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseCatalog` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentHistory` |  |  |  |
| `departments` |  |  |  |
| `distributionLocks` |  |  |  |
| `facultyMembers` |  |  |  |
| `files` |  |  |  |
| `internalExamMarks` |  |  |  |
| `invigilationDuties` |  |  |  |
| `issuedCertificates` |  |  |  |
| `lifecycleEvents` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `onDutyDays` |  |  |  |
| `rows` |  |  |  |
| `sectionKeys` |  |  |  |
| `sections` |  |  |  |
| `studentAttendance` |  |  |  |
| `studentBulkUpdates` |  |  |  |
| `studentFees` |  |  |  |
| `studentProfileVerifications` |  |  |  |
| `students` |  |  |  |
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
| `src/app/api/college/certificate-config/setupRoles.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/student-strength/route.test.ts` | 15 | 0 | 0 |
| `src/app/api/college/students/bulk-move/route.test.ts` | 13 | 0 | 0 |
| `src/app/api/college/students/bulkCreateLogin.route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/students/mapRollNumbers.route.test.ts` | 12 | 0 | 0 |
| `src/app/api/college/students/officeDetailsEdit.route.test.ts` | 32 | 0 | 0 |
| `src/app/api/college/students/officeRollEdit.route.test.ts` | 15 | 0 | 0 |
| `src/app/api/college/students/rollNumberRules.test.ts` | 28 | 0 | 0 |
| `src/app/api/college/students/sectionRosterById.route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/students/semester-promotion/semesterPromotion.route.test.ts` | 3 | 0 | 0 |
| `src/app/api/college/students/studentLifecycle.route.test.ts` | 32 | 0 | 0 |
| `src/app/api/college/students/studentLogins.route.test.ts` | 16 | 0 | 0 |
| `src/components/students/StudentDepartmentCell.test.ts` | 5 | 0 | 0 |
| `src/components/students/studentFormLocks.test.ts` | 4 | 0 | 0 |
| `src/components/students/yearOptionsScope.test.ts` | 15 | 0 | 0 |
| `src/lib/college/departmentSectionScope.test.ts` | 17 | 0 | 0 |
| `src/lib/college/sectionParity.test.ts` | 8 | 0 | 0 |
| `src/lib/departments/departmentSections.test.ts` | 11 | 0 | 0 |
| `src/lib/departments/managedSections.test.ts` | 5 | 0 | 0 |
| `src/lib/departments/noOwnSectionsFlow.test.ts` | 9 | 0 | 0 |
| `src/lib/departments/sectionAssignmentScope.test.ts` | 7 | 0 | 0 |
| `src/lib/departments/sectionCodeRename.test.ts` | 5 | 0 | 0 |
| `src/lib/departments/sectionDepartmentPick.test.ts` | 15 | 0 | 0 |
| `src/lib/departments/sectionEditOwnership.test.ts` | 11 | 0 | 0 |
| `src/lib/departments/sectionYearVisibility.test.ts` | 16 | 0 | 0 |
| `src/lib/faculty/teachesSection.test.ts` | 5 | 0 | 0 |
| `src/lib/openElectives/sectionFilter.test.ts` | 3 | 0 | 0 |
| `src/lib/sections/classRepresentatives.test.ts` | 5 | 0 | 0 |
| `src/lib/sections/sectionDeletion.test.ts` | 11 | 0 | 0 |
| `src/lib/sections/sectionKeys.test.ts` | 4 | 0 | 0 |
| `src/lib/sections/sectionTitle.test.ts` | 2 | 0 | 0 |
| `src/lib/students/admissionDisplay.test.ts` | 5 | 0 | 0 |
| `src/lib/students/bulkUpdate.emulator.test.ts` | 0 | 0 | 15 |
| `src/lib/students/bulkUpdate.test.ts` | 44 | 0 | 0 |
| `src/lib/students/classChanges.test.ts` | 8 | 0 | 0 |
| `src/lib/students/departmentHierarchy.emulator.test.ts` | 0 | 0 | 20 |
| `src/lib/students/departmentRollup.test.ts` | 9 | 0 | 0 |
| `src/lib/students/detainedSweep.test.ts` | 2 | 0 | 0 |
| `src/lib/students/distributionPlan.test.ts` | 14 | 0 | 0 |
| `src/lib/students/editSaveSupport.test.ts` | 21 | 0 | 0 |
| `src/lib/students/evenSplit.test.ts` | 24 | 0 | 0 |
| `src/lib/students/exportQuery.test.ts` | 3 | 0 | 0 |
| `src/lib/students/finalListSync.test.ts` | 7 | 0 | 0 |
| `src/lib/students/hodListReturn.test.ts` | 8 | 0 | 0 |
| `src/lib/students/hodPersonas.test.ts` | 10 | 0 | 0 |
| `src/lib/students/hodStudentsOverviewServer.test.ts` | 9 | 0 | 0 |
| `src/lib/students/hostellerList.test.ts` | 6 | 0 | 0 |
| `src/lib/students/hostellerSync.test.ts` | 3 | 0 | 0 |
| `src/lib/students/importExisting.test.ts` | 8 | 0 | 0 |
| `src/lib/students/importHeaders.test.ts` | 12 | 0 | 0 |
| `src/lib/students/labBatchMode.test.ts` | 12 | 0 | 0 |
| `src/lib/students/labFacultyWindow.test.ts` | 6 | 0 | 0 |
| `src/lib/students/lifecycle.test.ts` | 17 | 0 | 0 |
| `src/lib/students/lifecycleRegister.test.ts` | 3 | 0 | 0 |
| `src/lib/students/lifecycleRemove.test.ts` | 7 | 0 | 0 |
| `src/lib/students/listOrder.test.ts` | 22 | 0 | 0 |
| `src/lib/students/listProjection.test.ts` | 10 | 0 | 0 |
| `src/lib/students/loginErrors.test.ts` | 2 | 0 | 0 |
| `src/lib/students/loginIdentity.test.ts` | 12 | 0 | 0 |
| `src/lib/students/ownDocuments.test.ts` | 7 | 0 | 0 |
| `src/lib/students/ownProfile.test.ts` | 7 | 0 | 0 |
| `src/lib/students/pageByIds.test.ts` | 2 | 0 | 0 |
| `src/lib/students/paginatedList.test.ts` | 17 | 0 | 0 |
| `src/lib/students/parentDetails.test.ts` | 5 | 0 | 0 |
| `src/lib/students/parentsWorkingOutside.test.ts` | 17 | 0 | 0 |
| `src/lib/students/photoUpload.test.ts` | 2 | 0 | 0 |
| `src/lib/students/principalView.test.ts` | 4 | 0 | 0 |
| `src/lib/students/promotionRules.test.ts` | 10 | 0 | 0 |
| `src/lib/students/provisionLogin.test.ts` | 28 | 0 | 0 |
| `src/lib/students/regdNoRename.realData.test.ts` | 3 | 0 | 9 |
| `src/lib/students/resolveLogin.test.ts` | 7 | 0 | 0 |
| `src/lib/students/rollIdentity.test.ts` | 14 | 0 | 0 |
| `src/lib/students/rollMapping.test.ts` | 19 | 0 | 0 |
| `src/lib/students/rollNumberUniqueness.test.ts` | 11 | 0 | 0 |
| `src/lib/students/sectionCore.test.ts` | 29 | 0 | 0 |
| `src/lib/students/sectionCountStore.test.ts` | 5 | 0 | 0 |
| `src/lib/students/sectionCounts.test.ts` | 6 | 0 | 0 |
| `src/lib/students/sectionFilter.test.ts` | 19 | 0 | 0 |
| `src/lib/students/sectionMove.test.ts` | 13 | 0 | 0 |
| `src/lib/students/sectionRoster.alumni.test.ts` | 2 | 0 | 0 |
| `src/lib/students/sectionRoster.former.test.ts` | 4 | 0 | 0 |
| `src/lib/students/sectionRosterCache.test.ts` | 1 | 0 | 0 |
| `src/lib/students/sectionRosterShared.test.ts` | 10 | 0 | 0 |
| `src/lib/students/sectionToday.test.ts` | 14 | 0 | 0 |
| `src/lib/students/sectionWeekStore.test.ts` | 9 | 0 | 0 |
| `src/lib/students/selfEdit.emulator.test.ts` | 0 | 0 | 22 |
| `src/lib/students/selfEdit.test.ts` | 17 | 0 | 0 |
| `src/lib/students/semesterPromotion.test.ts` | 8 | 0 | 0 |
| `src/lib/students/strength/courseYears.test.ts` | 16 | 0 | 0 |
| `src/lib/students/strength/drilldown.test.ts` | 3 | 0 | 0 |
| `src/lib/students/strength/exporters.test.ts` | 19 | 0 | 0 |
| `src/lib/students/strength/hodScope.test.ts` | 7 | 0 | 0 |
| `src/lib/students/strength/rowsStore.test.ts` | 6 | 0 | 0 |
| `src/lib/students/strength/sectionPivot.test.ts` | 8 | 0 | 0 |
| `src/lib/students/strength/strength.live.test.ts` | 0 | 0 | 1 |
| `src/lib/students/strength/strength.test.ts` | 38 | 0 | 0 |
| `src/lib/students/studentMobile.emulator.test.ts` | 0 | 0 | 28 |
| `src/lib/students/studentMobile.test.ts` | 7 | 0 | 0 |
| `src/lib/students/studentsReads.test.ts` | 33 | 0 | 0 |

### Failing App-Wide Tests

- src/components/students/hod/SectionsTable.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)
- src/components/students/hod/StudentsOverview.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)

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
