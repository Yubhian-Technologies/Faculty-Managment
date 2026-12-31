# Module 4: Staff Attendance - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** Susmitha (`susmithareddy3112`)  
**Includes:** Check-in and check-out, late marking, corrections, import, staff timings

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 30 |
| API routes | 38 |
| Firestore collections used | 46 |
| Test files | 88 |
| Tests passed / failed / skipped | 617 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 29% | 73 |
| `GurunadaRao` | 23% | 68 |
| `susmithareddy3112` | 15% | 30 |
| `udaysanjay` | 11% | 14 |
| `lakshmi-prasad-1` | 8% | 23 |
| `PujyaNigama26` | 4% | 17 |
| `sivasubbu687-sys` | 4% | 9 |
| `sreenithyareddi` | 3% | 11 |
| `msivaathmika-netizen` | 3% | 4 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/college-office/attendance`](../../src/app/%28dashboard%29/college-office/attendance/page.tsx) |  |  |  |  |
| [`/college-office/staff-attendance/[uid]`](../../src/app/%28dashboard%29/college-office/staff-attendance/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/college-office/staff-attendance`](../../src/app/%28dashboard%29/college-office/staff-attendance/page.tsx) |  |  |  |  |
| [`/college-office/staff-holidays`](../../src/app/%28dashboard%29/college-office/staff-holidays/page.tsx) |  |  |  |  |
| [`/college-office/staff-timings`](../../src/app/%28dashboard%29/college-office/staff-timings/page.tsx) |  |  |  |  |
| [`/college-staff/attendance`](../../src/app/%28dashboard%29/college-staff/attendance/page.tsx) |  |  |  |  |
| [`/exam-cell/attendance`](../../src/app/%28dashboard%29/exam-cell/attendance/page.tsx) |  |  |  |  |
| [`/exam-cell/staff-attendance/[uid]`](../../src/app/%28dashboard%29/exam-cell/staff-attendance/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/staff-attendance`](../../src/app/%28dashboard%29/exam-cell/staff-attendance/page.tsx) |  |  |  |  |
| [`/functional-units/attendance`](../../src/app/%28dashboard%29/functional-units/attendance/page.tsx) |  |  |  |  |
| [`/hod/attendance`](../../src/app/%28dashboard%29/hod/attendance/page.tsx) |  |  |  |  |
| [`/hod/faculty-attendance/[uid]`](../../src/app/%28dashboard%29/hod/faculty-attendance/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/hod/faculty-attendance`](../../src/app/%28dashboard%29/hod/faculty-attendance/page.tsx) |  |  |  |  |
| [`/hod/faculty-not-posted`](../../src/app/%28dashboard%29/hod/faculty-not-posted/page.tsx) |  |  |  |  |
| [`/hod/staff-attendance`](../../src/app/%28dashboard%29/hod/staff-attendance/page.tsx) |  |  |  |  |
| [`/library/attendance`](../../src/app/%28dashboard%29/library/attendance/page.tsx) |  |  |  |  |
| [`/library/staff-attendance/[uid]`](../../src/app/%28dashboard%29/library/staff-attendance/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/library/staff-attendance`](../../src/app/%28dashboard%29/library/staff-attendance/page.tsx) |  |  |  |  |
| [`/management/attendance`](../../src/app/%28dashboard%29/management/attendance/page.tsx) |  |  |  |  |
| [`/management/faculty-attendance/[collegeId]/[uid]`](../../src/app/%28dashboard%29/management/faculty-attendance/%5BcollegeId%5D/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/principal/attendance`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/principal/attendance/page.tsx) |  |  |  |  |
| [`/management/faculty/[collegeId]/vice-principal/attendance`](../../src/app/%28dashboard%29/management/faculty/%5BcollegeId%5D/vice-principal/attendance/page.tsx) |  |  |  |  |
| [`/panel/attendance`](../../src/app/%28dashboard%29/panel/attendance/page.tsx) |  |  |  |  |
| [`/principal/attendance`](../../src/app/%28dashboard%29/principal/attendance/page.tsx) |  |  |  |  |
| [`/principal/faculty-not-posted`](../../src/app/%28dashboard%29/principal/faculty-not-posted/page.tsx) |  |  |  |  |
| [`/principal/staff-attendance`](../../src/app/%28dashboard%29/principal/staff-attendance/page.tsx) |  |  |  |  |
| [`/special-faculty/attendance`](../../src/app/%28dashboard%29/special-faculty/attendance/page.tsx) |  |  |  |  |
| [`/t-and-p/attendance`](../../src/app/%28dashboard%29/t-and-p/attendance/page.tsx) |  |  |  |  |
| [`/t-and-p/staff-attendance/[uid]`](../../src/app/%28dashboard%29/t-and-p/staff-attendance/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/t-and-p/staff-attendance`](../../src/app/%28dashboard%29/t-and-p/staff-attendance/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/settings/check-out-blockers/[collegeId]` | GET PUT |  |  |  |  |
| `/api/college/attendance-not-posted-settings` | GET PATCH |  |  |  |  |
| `/api/college/attendance/campus-location` | GET |  |  |  |  |
| `/api/college/attendance/check-in-permission` | POST |  |  |  |  |
| `/api/college/attendance/check-in` | POST |  |  |  |  |
| `/api/college/attendance/check-out-override` | POST |  |  |  |  |
| `/api/college/attendance/check-out` | GET POST |  |  |  |  |
| `/api/college/attendance/face-registration/reset` | POST |  |  |  |  |
| `/api/college/attendance/face-registration` | GET POST |  |  |  |  |
| `/api/college/attendance/forgot-check-out` | GET POST |  |  |  |  |
| `/api/college/attendance/import` | POST |  |  |  |  |
| `/api/college/attendance/manual` | POST |  |  |  |  |
| `/api/college/attendance/monthly-export` | GET |  |  |  |  |
| `/api/college/attendance/passkey/options` | POST |  |  |  |  |
| `/api/college/attendance/passkey/register` | POST |  |  |  |  |
| `/api/college/attendance/passkey` | GET DELETE |  |  |  |  |
| `/api/college/attendance/permissions/[id]` | PATCH |  |  |  |  |
| `/api/college/attendance/report` | GET |  |  |  |  |
| `/api/college/attendance` | GET |  |  |  |  |
| `/api/college/attendance/today-status` | GET |  |  |  |  |
| `/api/college/functional-units/attendance/correct` | POST |  |  |  |  |
| `/api/college/functional-units/attendance/month` | GET |  |  |  |  |
| `/api/college/functional-units/forgot-check-out/[collegeId]/[id]` | POST |  |  |  |  |
| `/api/college/functional-units/forgot-check-out` | GET |  |  |  |  |
| `/api/college/lab-attendance-allocations` | GET PUT |  |  |  |  |
| `/api/college/settings/attendance-posting` | GET PUT |  |  |  |  |
| `/api/college/settings/attendance-timings` | GET PUT |  |  |  |  |
| `/api/college/settings/self-check-in` | GET PUT |  |  |  |  |
| `/api/college/special-faculty/attendance` | GET |  |  |  |  |
| `/api/college/sports/attendance` | GET POST |  |  |  |  |
| `/api/college/student/me/attendance` | GET |  |  |  |  |
| `/api/cron/attendance-not-posted` | POST |  |  |  |  |
| `/api/cron/attendance-tally` | POST |  |  |  |  |
| `/api/management/colleges/[collegeId]/department-attendance` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/faculty-attendance/[uid]` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/principal-attendance/reset` | POST |  |  |  |  |
| `/api/management/colleges/[collegeId]/principal-attendance` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]/vice-principal-attendance` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceCheckInPermissions` |  |  |  |
| `attendanceNotPostedSent` |  |  |  |
| `attendancePermissions` |  |  |  |
| `attendanceRecords` |  |  |  |
| `attendanceSummaries` |  |  |  |
| `auditLogs` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `counters` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentHistory` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `functionalUnitOf` |  |  |  |
| `functionalUnits` |  |  |  |
| `history` |  |  |  |
| `holidays` |  |  |  |
| `invigilationDuties` |  |  |  |
| `lateAttendanceCounters` |  |  |  |
| `locations` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `notifications` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `passkeyChallenges` |  |  |  |
| `passkeys` |  |  |  |
| `permissionRequests` |  |  |  |
| `roleSeats` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsAttendance` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsEnrollments` |  |  |  |
| `sportsGames` |  |  |  |
| `sportsSessions` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |
| `workingDays` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/attendance/forgotCheckOut.route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/attendance/manualLateRecount.route.test.ts` | 6 | 0 | 0 |
| `src/app/api/college/attendance/manualOfficeOnly.route.test.ts` | 4 | 0 | 0 |
| `src/app/api/college/attendance/manualSupportingStaff.route.test.ts` | 5 | 0 | 0 |
| `src/app/api/college/attendance/officeManaged.route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/attendance/permissions/permissions.route.test.ts` | 10 | 0 | 0 |
| `src/app/api/college/attendance/registrationChanges.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/attendance/report.route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/attendance/selfAttendanceProof.route.test.ts` | 10 | 0 | 0 |
| `src/app/api/college/attendance/unitCheckIn.route.test.ts` | 7 | 0 | 0 |
| `src/lib/attendance/attendancePermission.test.ts` | 13 | 0 | 0 |
| `src/lib/attendance/attendancePosting.test.ts` | 3 | 0 | 0 |
| `src/lib/attendance/attendanceProof.test.ts` | 16 | 0 | 0 |
| `src/lib/attendance/attendanceTimings.test.ts` | 4 | 0 | 0 |
| `src/lib/attendance/attendanceWindow.test.ts` | 3 | 0 | 0 |
| `src/lib/attendance/checkInRule.test.ts` | 15 | 0 | 0 |
| `src/lib/attendance/completionGrouping.test.ts` | 3 | 0 | 0 |
| `src/lib/attendance/dailyRecordTimes.test.ts` | 2 | 0 | 0 |
| `src/lib/attendance/dateKeys.test.ts` | 2 | 0 | 0 |
| `src/lib/attendance/earlyCheckOut.test.ts` | 5 | 0 | 0 |
| `src/lib/attendance/faceSamples.test.ts` | 2 | 0 | 0 |
| `src/lib/attendance/facultyDayPeriods.test.ts` | 1 | 0 | 0 |
| `src/lib/attendance/fillMissingDays.test.ts` | 7 | 0 | 0 |
| `src/lib/attendance/forgotCheckOut.test.ts` | 14 | 0 | 0 |
| `src/lib/attendance/holidayWork.test.ts` | 6 | 0 | 0 |
| `src/lib/attendance/locationFix.test.ts` | 6 | 0 | 0 |
| `src/lib/attendance/monthRecordsRead.test.ts` | 2 | 0 | 0 |
| `src/lib/attendance/notPostedSweep.test.ts` | 11 | 0 | 0 |
| `src/lib/attendance/officeCorrectionAccess.test.ts` | 7 | 0 | 0 |
| `src/lib/attendance/officeUnits.test.ts` | 5 | 0 | 0 |
| `src/lib/attendance/offlineDayCache.test.ts` | 4 | 0 | 0 |
| `src/lib/attendance/offlineSubmitQueue.test.ts` | 15 | 0 | 0 |
| `src/lib/attendance/passkeys.test.ts` | 12 | 0 | 0 |
| `src/lib/attendance/periodAttendanceStatus.test.ts` | 6 | 0 | 0 |
| `src/lib/attendance/permissionRange.test.ts` | 2 | 0 | 0 |
| `src/lib/attendance/rosterLeaveType.test.ts` | 3 | 0 | 0 |
| `src/lib/checkOutBlockers/rules.test.ts` | 9 | 0 | 0 |
| `src/lib/checkOutBlockers/server.test.ts` | 5 | 0 | 0 |
| `src/lib/functionalUnits/attendance.test.ts` | 9 | 0 | 0 |
| `src/lib/hostel/attendance.test.ts` | 2 | 0 | 0 |
| `src/lib/openElectives/groupAttendance.order.test.ts` | 1 | 0 | 0 |
| `src/lib/openElectives/groupAttendance.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/academicYearWindow.test.ts` | 13 | 0 | 0 |
| `src/lib/studentAttendance/allSections.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/bfSpread.test.ts` | 7 | 0 | 0 |
| `src/lib/studentAttendance/broughtForward.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/classDay.test.ts` | 8 | 0 | 0 |
| `src/lib/studentAttendance/classFilter.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/classOwners.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/counting.test.ts` | 9 | 0 | 0 |
| `src/lib/studentAttendance/dayTally.test.ts` | 12 | 0 | 0 |
| `src/lib/studentAttendance/draftBatch.test.ts` | 2 | 0 | 0 |
| `src/lib/studentAttendance/editWindow.test.ts` | 5 | 0 | 0 |
| `src/lib/studentAttendance/expectedPeriods.test.ts` | 24 | 0 | 0 |
| `src/lib/studentAttendance/heldDenominator.test.ts` | 16 | 0 | 0 |
| `src/lib/studentAttendance/history.test.ts` | 13 | 0 | 0 |
| `src/lib/studentAttendance/importAccess.test.ts` | 2 | 0 | 0 |
| `src/lib/studentAttendance/joiningDate.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/joiningFromRegister.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/labAllocation.test.ts` | 9 | 0 | 0 |
| `src/lib/studentAttendance/labClash.test.ts` | 20 | 0 | 0 |
| `src/lib/studentAttendance/lateMark.readCost.test.ts` | 2 | 0 | 0 |
| `src/lib/studentAttendance/lateMark.substitute.test.ts` | 1 | 0 | 0 |
| `src/lib/studentAttendance/lateMark.test.ts` | 9 | 0 | 0 |
| `src/lib/studentAttendance/notMarkedReport.test.ts` | 6 | 0 | 0 |
| `src/lib/studentAttendance/onDuty.historyExpiry.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/onDuty.presentCover.test.ts` | 8 | 0 | 0 |
| `src/lib/studentAttendance/onDuty.swap.test.ts` | 6 | 0 | 0 |
| `src/lib/studentAttendance/onDuty.test.ts` | 29 | 0 | 0 |
| `src/lib/studentAttendance/openDraft.test.ts` | 2 | 0 | 0 |
| `src/lib/studentAttendance/overviewHistory.test.ts` | 16 | 0 | 0 |
| `src/lib/studentAttendance/pastImportGrid.test.ts` | 8 | 0 | 0 |
| `src/lib/studentAttendance/pastImportTemplate.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/percentage.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/periodRegister.test.ts` | 7 | 0 | 0 |
| `src/lib/studentAttendance/registerMids.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/reportFilters.test.ts` | 6 | 0 | 0 |
| `src/lib/studentAttendance/reportSubjects.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/sectionReportExport.test.ts` | 13 | 0 | 0 |
| `src/lib/studentAttendance/studentReportExport.test.ts` | 5 | 0 | 0 |
| `src/lib/studentAttendance/studentReportRange.test.ts` | 18 | 0 | 0 |
| `src/lib/studentAttendance/subjectCategory.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/subjectFilters.test.ts` | 7 | 0 | 0 |
| `src/lib/studentAttendance/subjectRank.test.ts` | 1 | 0 | 0 |
| `src/lib/studentAttendance/subjectRegisterBook.test.ts` | 11 | 0 | 0 |
| `src/lib/studentAttendance/subjectRegisterServer.test.ts` | 9 | 0 | 0 |
| `src/lib/studentAttendance/topicsCovered.test.ts` | 4 | 0 | 0 |
| `src/lib/studentAttendance/unitsCovered.test.ts` | 4 | 0 | 0 |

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
