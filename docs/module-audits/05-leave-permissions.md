# Module 5: Leave & Permissions - Audit Report

**Owner:** Pujya Nigama (`PujyaNigama26`)  
**Backup:** Prasad (`lakshmi-prasad-1`)  
**Includes:** Apply, approve, balances, leave register, permission requests, leave policy

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 91 |
| API routes | 35 |
| Firestore collections used | 43 |
| Test files | 43 |
| Tests passed / failed / skipped | 274 / 0 / 3 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `PujyaNigama26` | 31% | 45 |
| `rishikakarla` | 21% | 52 |
| `GurunadaRao` | 14% | 34 |
| `lakshmi-prasad-1` | 12% | 18 |
| `sivasubbu687-sys` | 9% | 21 |
| `sreenithyareddi` | 6% | 14 |
| `susmithareddy3112` | 5% | 15 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/leave/apply`](../../src/app/%28dashboard%29/academics/leave/apply/page.tsx) |  |  |  |  |
| [`/academics/leave/history/[type]`](../../src/app/%28dashboard%29/academics/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/academics/leave`](../../src/app/%28dashboard%29/academics/leave/page.tsx) |  |  |  |  |
| [`/accounts/leave/apply`](../../src/app/%28dashboard%29/accounts/leave/apply/page.tsx) |  |  |  |  |
| [`/accounts/leave/history/[type]`](../../src/app/%28dashboard%29/accounts/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/accounts/leave`](../../src/app/%28dashboard%29/accounts/leave/page.tsx) |  |  |  |  |
| [`/college-accounts/leave/apply`](../../src/app/%28dashboard%29/college-accounts/leave/apply/page.tsx) |  |  |  |  |
| [`/college-accounts/leave/history/[type]`](../../src/app/%28dashboard%29/college-accounts/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/college-accounts/leave`](../../src/app/%28dashboard%29/college-accounts/leave/page.tsx) |  |  |  |  |
| [`/college-office/leave-history/[deptId]/[uid]/history/[type]`](../../src/app/%28dashboard%29/college-office/leave-history/%5BdeptId%5D/%5Buid%5D/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/college-office/leave-history/[deptId]/[uid]`](../../src/app/%28dashboard%29/college-office/leave-history/%5BdeptId%5D/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/college-office/leave-history/[deptId]`](../../src/app/%28dashboard%29/college-office/leave-history/%5BdeptId%5D/page.tsx) |  |  |  |  |
| [`/college-office/leave-history/import`](../../src/app/%28dashboard%29/college-office/leave-history/import/page.tsx) |  |  |  |  |
| [`/college-office/leave-history`](../../src/app/%28dashboard%29/college-office/leave-history/page.tsx) |  |  |  |  |
| [`/college-office/leave/apply`](../../src/app/%28dashboard%29/college-office/leave/apply/page.tsx) |  |  |  |  |
| [`/college-office/leave/history/[type]`](../../src/app/%28dashboard%29/college-office/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/college-office/leave`](../../src/app/%28dashboard%29/college-office/leave/page.tsx) |  |  |  |  |
| [`/college-office/leave/profiles/[uid]/edit`](../../src/app/%28dashboard%29/college-office/leave/profiles/%5Buid%5D/edit/page.tsx) |  |  |  |  |
| [`/college-office/leave/profiles`](../../src/app/%28dashboard%29/college-office/leave/profiles/page.tsx) |  |  |  |  |
| [`/college-staff/leave/apply`](../../src/app/%28dashboard%29/college-staff/leave/apply/page.tsx) |  |  |  |  |
| [`/college-staff/leave/history/[type]`](../../src/app/%28dashboard%29/college-staff/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/college-staff/leave`](../../src/app/%28dashboard%29/college-staff/leave/page.tsx) |  |  |  |  |
| [`/exam-cell/leave/apply`](../../src/app/%28dashboard%29/exam-cell/leave/apply/page.tsx) |  |  |  |  |
| [`/exam-cell/leave/history/[type]`](../../src/app/%28dashboard%29/exam-cell/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/leave`](../../src/app/%28dashboard%29/exam-cell/leave/page.tsx) |  |  |  |  |
| [`/finance/leave/apply`](../../src/app/%28dashboard%29/finance/leave/apply/page.tsx) |  |  |  |  |
| [`/finance/leave/history/[type]`](../../src/app/%28dashboard%29/finance/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/finance/leave`](../../src/app/%28dashboard%29/finance/leave/page.tsx) |  |  |  |  |
| [`/functional-units/leave`](../../src/app/%28dashboard%29/functional-units/leave/page.tsx) |  |  |  |  |
| [`/hod/leave-approvals`](../../src/app/%28dashboard%29/hod/leave-approvals/page.tsx) |  |  |  |  |
| [`/hod/leave-history/[uid]/history/[type]`](../../src/app/%28dashboard%29/hod/leave-history/%5Buid%5D/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/hod/leave-history/[uid]`](../../src/app/%28dashboard%29/hod/leave-history/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/hod/leave-history`](../../src/app/%28dashboard%29/hod/leave-history/page.tsx) |  |  |  |  |
| [`/hod/leave/apply`](../../src/app/%28dashboard%29/hod/leave/apply/page.tsx) |  |  |  |  |
| [`/hod/leave/history/[type]`](../../src/app/%28dashboard%29/hod/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/hod/leave`](../../src/app/%28dashboard%29/hod/leave/page.tsx) |  |  |  |  |
| [`/hod/leave/profiles/[uid]/edit`](../../src/app/%28dashboard%29/hod/leave/profiles/%5Buid%5D/edit/page.tsx) |  |  |  |  |
| [`/hod/leave/profiles`](../../src/app/%28dashboard%29/hod/leave/profiles/page.tsx) |  |  |  |  |
| [`/hostel/leave/apply`](../../src/app/%28dashboard%29/hostel/leave/apply/page.tsx) |  |  |  |  |
| [`/hostel/leave/history/[type]`](../../src/app/%28dashboard%29/hostel/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/hostel/leave`](../../src/app/%28dashboard%29/hostel/leave/page.tsx) |  |  |  |  |
| [`/hr/leave/apply`](../../src/app/%28dashboard%29/hr/leave/apply/page.tsx) |  |  |  |  |
| [`/hr/leave/history/[type]`](../../src/app/%28dashboard%29/hr/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/hr/leave`](../../src/app/%28dashboard%29/hr/leave/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/leave/apply`](../../src/app/%28dashboard%29/iqac-coordinator/leave/apply/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/leave/history/[type]`](../../src/app/%28dashboard%29/iqac-coordinator/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/iqac-coordinator/leave`](../../src/app/%28dashboard%29/iqac-coordinator/leave/page.tsx) |  |  |  |  |
| [`/leave/certificate/[id]`](../../src/app/%28dashboard%29/leave/certificate/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/leave/od-proof/[id]`](../../src/app/%28dashboard%29/leave/od-proof/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/leave/revise/[id]`](../../src/app/%28dashboard%29/leave/revise/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/library/leave/apply`](../../src/app/%28dashboard%29/library/leave/apply/page.tsx) |  |  |  |  |
| [`/library/leave/history/[type]`](../../src/app/%28dashboard%29/library/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/library/leave`](../../src/app/%28dashboard%29/library/leave/page.tsx) |  |  |  |  |
| [`/location-dept-head/leave`](../../src/app/%28dashboard%29/location-dept-head/leave/page.tsx) |  |  |  |  |
| [`/location-staff-admin/leave`](../../src/app/%28dashboard%29/location-staff-admin/leave/page.tsx) |  |  |  |  |
| [`/management/leave-approvals`](../../src/app/%28dashboard%29/management/leave-approvals/page.tsx) |  |  |  |  |
| [`/panel/leave/apply`](../../src/app/%28dashboard%29/panel/leave/apply/page.tsx) |  |  |  |  |
| [`/panel/leave/history/[type]`](../../src/app/%28dashboard%29/panel/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/panel/leave`](../../src/app/%28dashboard%29/panel/leave/page.tsx) |  |  |  |  |
| [`/pd/leave/apply`](../../src/app/%28dashboard%29/pd/leave/apply/page.tsx) |  |  |  |  |
| [`/pd/leave/history/[type]`](../../src/app/%28dashboard%29/pd/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/pd/leave`](../../src/app/%28dashboard%29/pd/leave/page.tsx) |  |  |  |  |
| [`/placement-dept/leave/apply`](../../src/app/%28dashboard%29/placement-dept/leave/apply/page.tsx) |  |  |  |  |
| [`/placement-dept/leave/history/[type]`](../../src/app/%28dashboard%29/placement-dept/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/placement-dept/leave`](../../src/app/%28dashboard%29/placement-dept/leave/page.tsx) |  |  |  |  |
| [`/principal/leave-approvals`](../../src/app/%28dashboard%29/principal/leave-approvals/page.tsx) |  |  |  |  |
| [`/principal/leave-history/[deptId]/[uid]/history/[type]`](../../src/app/%28dashboard%29/principal/leave-history/%5BdeptId%5D/%5Buid%5D/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/principal/leave-history/[deptId]/[uid]`](../../src/app/%28dashboard%29/principal/leave-history/%5BdeptId%5D/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/principal/leave-history/[deptId]`](../../src/app/%28dashboard%29/principal/leave-history/%5BdeptId%5D/page.tsx) |  |  |  |  |
| [`/principal/leave-history`](../../src/app/%28dashboard%29/principal/leave-history/page.tsx) |  |  |  |  |
| [`/principal/leave/apply`](../../src/app/%28dashboard%29/principal/leave/apply/page.tsx) |  |  |  |  |
| [`/principal/leave/history/[type]`](../../src/app/%28dashboard%29/principal/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/principal/leave`](../../src/app/%28dashboard%29/principal/leave/page.tsx) |  |  |  |  |
| [`/principal/negotiate/[id]`](../../src/app/%28dashboard%29/principal/negotiate/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/purchase/leave/apply`](../../src/app/%28dashboard%29/purchase/leave/apply/page.tsx) |  |  |  |  |
| [`/purchase/leave/history/[type]`](../../src/app/%28dashboard%29/purchase/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/purchase/leave`](../../src/app/%28dashboard%29/purchase/leave/page.tsx) |  |  |  |  |
| [`/r-and-d/leave/apply`](../../src/app/%28dashboard%29/r-and-d/leave/apply/page.tsx) |  |  |  |  |
| [`/r-and-d/leave/history/[type]`](../../src/app/%28dashboard%29/r-and-d/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/r-and-d/leave`](../../src/app/%28dashboard%29/r-and-d/leave/page.tsx) |  |  |  |  |
| [`/special-faculty/leave`](../../src/app/%28dashboard%29/special-faculty/leave/page.tsx) |  |  |  |  |
| [`/super-admin/leave-policy`](../../src/app/%28dashboard%29/super-admin/leave-policy/page.tsx) |  |  |  |  |
| [`/t-and-p/leave/apply`](../../src/app/%28dashboard%29/t-and-p/leave/apply/page.tsx) |  |  |  |  |
| [`/t-and-p/leave/history/[type]`](../../src/app/%28dashboard%29/t-and-p/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/t-and-p/leave`](../../src/app/%28dashboard%29/t-and-p/leave/page.tsx) |  |  |  |  |
| [`/theatre-admin/leave/apply`](../../src/app/%28dashboard%29/theatre-admin/leave/apply/page.tsx) |  |  |  |  |
| [`/theatre-admin/leave/history/[type]`](../../src/app/%28dashboard%29/theatre-admin/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/theatre-admin/leave`](../../src/app/%28dashboard%29/theatre-admin/leave/page.tsx) |  |  |  |  |
| [`/webmaster/leave/apply`](../../src/app/%28dashboard%29/webmaster/leave/apply/page.tsx) |  |  |  |  |
| [`/webmaster/leave/history/[type]`](../../src/app/%28dashboard%29/webmaster/leave/history/%5Btype%5D/page.tsx) |  |  |  |  |
| [`/webmaster/leave`](../../src/app/%28dashboard%29/webmaster/leave/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/settings/leave-policy` | GET PUT |  |  |  |  |
| `/api/college/attendance/permissions` | GET POST |  |  |  |  |
| `/api/college/functional-units/leave/[collegeId]/[id]` | POST |  |  |  |  |
| `/api/college/functional-units/leave` | GET |  |  |  |  |
| `/api/college/functional-units/permissions` | GET |  |  |  |  |
| `/api/college/leave-history-report/absent-today` | GET |  |  |  |  |
| `/api/college/leave-history-report/active-now` | GET |  |  |  |  |
| `/api/college/leave-history-report/import-yearly` | POST |  |  |  |  |
| `/api/college/leave-history-report/import` | POST |  |  |  |  |
| `/api/college/leave-history-report` | GET |  |  |  |  |
| `/api/college/leave-history-report/yearly` | GET |  |  |  |  |
| `/api/cron/od-proof-reminders` | POST |  |  |  |  |
| `/api/cron/permission-escalation` | POST |  |  |  |  |
| `/api/leave/applications/[id]/report` | GET |  |  |  |  |
| `/api/leave/applications/[id]` | GET PATCH |  |  |  |  |
| `/api/leave/applications` | GET POST |  |  |  |  |
| `/api/leave/attendance-calendar` | GET |  |  |  |  |
| `/api/leave/balances` | GET |  |  |  |  |
| `/api/leave/long-leave/[requestId]` | GET PUT |  |  |  |  |
| `/api/leave/long-leave` | GET |  |  |  |  |
| `/api/leave/other-categories` | GET |  |  |  |  |
| `/api/leave/other-grants/[id]` | DELETE |  |  |  |  |
| `/api/leave/other-grants` | GET POST |  |  |  |  |
| `/api/leave/permissions/[id]` | PATCH |  |  |  |  |
| `/api/leave/permissions/cl-deductions` | GET |  |  |  |  |
| `/api/leave/permissions/mine` | GET |  |  |  |  |
| `/api/leave/permissions` | GET POST |  |  |  |  |
| `/api/leave/profile` | GET PUT |  |  |  |  |
| `/api/leave/profiles` | GET |  |  |  |  |
| `/api/location/leave/[id]` | PATCH |  |  |  |  |
| `/api/location/leave` | GET POST |  |  |  |  |
| `/api/management/leave-approvals/[id]` | PATCH |  |  |  |  |
| `/api/management/leave-approvals` | GET |  |  |  |  |
| `/api/upload/leave-apply-proof` | POST |  |  |  |  |
| `/api/upload/leave-proof` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendancePermissionLocks` |  |  |  |
| `attendancePermissions` |  |  |  |
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `employeeLeaveProfiles` |  |  |  |
| `facultyMembers` |  |  |  |
| `functionalUnitOf` |  |  |  |
| `history` |  |  |  |
| `holidays` |  |  |  |
| `invigilationDuties` |  |  |  |
| `leaveBalances` |  |  |  |
| `leaveRequests` |  |  |  |
| `leaveSubmissionGuards` |  |  |  |
| `locations` |  |  |  |
| `longLeaveReplacements` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `notifications` |  |  |  |
| `otherLeaveCategories` |  |  |  |
| `otherLeaveGrants` |  |  |  |
| `permissionRequestKeys` |  |  |  |
| `permissionRequests` |  |  |  |
| `roleSeats` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `staff` |  |  |  |
| `staffAdjustments` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `summerHolidays` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemSettings` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |
| `workingDays` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/leave-history-report/active-now/route.test.ts` | 4 | 0 | 0 |
| `src/app/api/location/leave/[id]/decideOnce.route.test.ts` | 2 | 0 | 0 |
| `src/lib/functionalUnits/leave.test.ts` | 10 | 0 | 0 |
| `src/lib/leave/applicationRules.test.ts` | 6 | 0 | 0 |
| `src/lib/leave/approvalRouting.test.ts` | 10 | 0 | 0 |
| `src/lib/leave/approvalWaiting.test.ts` | 2 | 0 | 0 |
| `src/lib/leave/availability.test.ts` | 12 | 0 | 0 |
| `src/lib/leave/balanceEngine.concurrency.test.ts` | 7 | 0 | 0 |
| `src/lib/leave/balanceEngine.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/dailyOpsConcurrency.test.ts` | 4 | 0 | 0 |
| `src/lib/leave/decideFinalStage.test.ts` | 7 | 0 | 0 |
| `src/lib/leave/decisionTx.test.ts` | 8 | 0 | 0 |
| `src/lib/leave/editability.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/expiry.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/groupLeavePolicy.test.ts` | 7 | 0 | 0 |
| `src/lib/leave/lateAttendancePenalty.test.ts` | 6 | 0 | 0 |
| `src/lib/leave/leaveDayParts.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/leaveDrift.test.ts` | 11 | 0 | 0 |
| `src/lib/leave/longLeaveReplacement.test.ts` | 4 | 0 | 0 |
| `src/lib/leave/midScopeLeave.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/odProof.test.ts` | 22 | 0 | 0 |
| `src/lib/leave/otherGrantRules.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/overlap.test.ts` | 8 | 0 | 0 |
| `src/lib/leave/permissionRequests.test.ts` | 6 | 0 | 0 |
| `src/lib/leave/reportRoster.arranged.test.ts` | 2 | 0 | 0 |
| `src/lib/leave/reportRoster.hod.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/rerouteWaiting.test.ts` | 3 | 0 | 0 |
| `src/lib/leave/resolveLeaveTypes.test.ts` | 9 | 0 | 0 |
| `src/lib/leave/revocation.test.ts` | 5 | 0 | 0 |
| `src/lib/leave/staffCategoryRouting.test.ts` | 6 | 0 | 0 |
| `src/lib/leave/submissionGuard.test.ts` | 12 | 0 | 0 |
| `src/lib/leave/substituteElectiveBatch.test.ts` | 1 | 0 | 0 |
| `src/lib/leave/substituteParallelSections.test.ts` | 6 | 0 | 0 |
| `src/lib/leave/substitutePickerBellSchedules.test.ts` | 4 | 0 | 0 |
| `src/lib/leave/substitutePickerCrt.test.ts` | 3 | 0 | 0 |
| `src/lib/leave/substitutePickerLab.test.ts` | 3 | 0 | 0 |
| `src/lib/leave/substituteTeaching.test.ts` | 12 | 0 | 0 |
| `src/lib/leave/substitutionInForce.test.ts` | 9 | 0 | 0 |
| `src/lib/leave/substitutionPool.test.ts` | 15 | 0 | 0 |
| `src/lib/leave/substitutionReads.integration.test.ts` | 0 | 0 | 3 |
| `src/lib/leave/substitutionSections.test.ts` | 3 | 0 | 0 |
| `src/lib/leave/substitutionSharedPlacement.test.ts` | 3 | 0 | 0 |
| `src/lib/leave/yearlyImport.test.ts` | 7 | 0 | 0 |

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
