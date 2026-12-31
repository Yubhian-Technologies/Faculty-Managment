# Module 12: Dashboards - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** Susmitha (`susmithareddy3112`)  
**Includes:** HOD, Principal / VP, College Office, student attendance, accounts

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 39 |
| API routes | 10 |
| Firestore collections used | 44 |
| Test files | 12 |
| Tests passed / failed / skipped | 80 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 43% | 68 |
| `susmithareddy3112` | 25% | 19 |
| `GurunadaRao` | 16% | 39 |
| `lakshmi-prasad-1` | 7% | 12 |
| `PujyaNigama26` | 5% | 11 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics`](../../src/app/%28dashboard%29/academics/page.tsx) |  |  |  |  |
| [`/accounts`](../../src/app/%28dashboard%29/accounts/page.tsx) |  |  |  |  |
| [`/admin-office`](../../src/app/%28dashboard%29/admin-office/page.tsx) |  |  |  |  |
| [`/administration`](../../src/app/%28dashboard%29/administration/page.tsx) |  |  |  |  |
| [`/class-leader`](../../src/app/%28dashboard%29/class-leader/page.tsx) |  |  |  |  |
| [`/college-accounts`](../../src/app/%28dashboard%29/college-accounts/page.tsx) |  |  |  |  |
| [`/college-admin`](../../src/app/%28dashboard%29/college-admin/page.tsx) |  |  |  |  |
| [`/college-office`](../../src/app/%28dashboard%29/college-office/page.tsx) |  |  |  |  |
| [`/college-staff`](../../src/app/%28dashboard%29/college-staff/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden`](../../src/app/%28dashboard%29/deputy-chief-warden/page.tsx) |  |  |  |  |
| [`/exam-cell`](../../src/app/%28dashboard%29/exam-cell/page.tsx) |  |  |  |  |
| [`/finance`](../../src/app/%28dashboard%29/finance/page.tsx) |  |  |  |  |
| [`/functional-units`](../../src/app/%28dashboard%29/functional-units/page.tsx) |  |  |  |  |
| [`/hod`](../../src/app/%28dashboard%29/hod/page.tsx) |  |  |  |  |
| [`/hostel`](../../src/app/%28dashboard%29/hostel/page.tsx) |  |  |  |  |
| [`/hr-admin`](../../src/app/%28dashboard%29/hr-admin/page.tsx) |  |  |  |  |
| [`/hr`](../../src/app/%28dashboard%29/hr/page.tsx) |  |  |  |  |
| [`/iqac-coordinator`](../../src/app/%28dashboard%29/iqac-coordinator/page.tsx) |  |  |  |  |
| [`/library`](../../src/app/%28dashboard%29/library/page.tsx) |  |  |  |  |
| [`/location-dept-head`](../../src/app/%28dashboard%29/location-dept-head/page.tsx) |  |  |  |  |
| [`/location-staff-admin`](../../src/app/%28dashboard%29/location-staff-admin/page.tsx) |  |  |  |  |
| [`/management/dashboard`](../../src/app/%28dashboard%29/management/dashboard/page.tsx) |  |  |  |  |
| [`/management`](../../src/app/%28dashboard%29/management/page.tsx) |  |  |  |  |
| [`/panel`](../../src/app/%28dashboard%29/panel/page.tsx) |  |  |  |  |
| [`/pd`](../../src/app/%28dashboard%29/pd/page.tsx) |  |  |  |  |
| [`/placement-dept`](../../src/app/%28dashboard%29/placement-dept/page.tsx) |  |  |  |  |
| [`/principal`](../../src/app/%28dashboard%29/principal/page.tsx) |  |  |  |  |
| [`/purchase`](../../src/app/%28dashboard%29/purchase/page.tsx) |  |  |  |  |
| [`/r-and-d`](../../src/app/%28dashboard%29/r-and-d/page.tsx) |  |  |  |  |
| [`/rnd-coordinator`](../../src/app/%28dashboard%29/rnd-coordinator/page.tsx) |  |  |  |  |
| [`/scholarship`](../../src/app/%28dashboard%29/scholarship/page.tsx) |  |  |  |  |
| [`/special-faculty`](../../src/app/%28dashboard%29/special-faculty/page.tsx) |  |  |  |  |
| [`/super-admin`](../../src/app/%28dashboard%29/super-admin/page.tsx) |  |  |  |  |
| [`/t-and-p`](../../src/app/%28dashboard%29/t-and-p/page.tsx) |  |  |  |  |
| [`/theatre-admin`](../../src/app/%28dashboard%29/theatre-admin/page.tsx) |  |  |  |  |
| [`/vice-principal`](../../src/app/%28dashboard%29/vice-principal/page.tsx) |  |  |  |  |
| [`/visitor-desk`](../../src/app/%28dashboard%29/visitor-desk/page.tsx) |  |  |  |  |
| [`/warden`](../../src/app/%28dashboard%29/warden/page.tsx) |  |  |  |  |
| [`/webmaster`](../../src/app/%28dashboard%29/webmaster/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/dashboard-stats` | GET |  |  |  |  |
| `/api/college/fees/dashboard/mine` | GET |  |  |  |  |
| `/api/college/fees/dashboard` | GET |  |  |  |  |
| `/api/college/hod/dashboard` | GET |  |  |  |  |
| `/api/college/hod/team-stats` | GET |  |  |  |  |
| `/api/college/principal/dashboard` | GET |  |  |  |  |
| `/api/college/student-attendance/dashboard` | GET |  |  |  |  |
| `/api/college/student/me/dashboard` | GET |  |  |  |  |
| `/api/college/whatsapp/dashboard/[runId]` | GET |  |  |  |  |
| `/api/college/whatsapp/dashboard` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceRecords` |  |  |  |
| `attendanceSummaries` |  |  |  |
| `auditLogs` |  |  |  |
| `bookLoans` |  |  |  |
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `employeeLeaveProfiles` |  |  |  |
| `facultyMembers` |  |  |  |
| `feeAccounts` |  |  |  |
| `feeBankAccounts` |  |  |  |
| `feeConcessionRequests` |  |  |  |
| `feeGovtCredits` |  |  |  |
| `feeHeads` |  |  |  |
| `feeReceipts` |  |  |  |
| `feeSettings` |  |  |  |
| `feeStructures` |  |  |  |
| `leaveBalances` |  |  |  |
| `leaveRequests` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `midMarksSheets` |  |  |  |
| `midTimetables` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `recipients` |  |  |  |
| `sections` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `settings` |  |  |  |
| `studentAttendance` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `systemSettings` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `users` |  |  |  |
| `vacancyRequests` |  |  |  |
| `whatsappCampaigns` |  |  |  |
| `whatsappMidReportClaims` |  |  |  |
| `whatsappRunGroups` |  |  |  |
| `whatsappRuns` |  |  |  |
| `whatsappStreakAlerts` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/student/me/dashboard/readCost.test.ts` | 4 | 0 | 0 |
| `src/lib/dashboard/dashboardReads.test.ts` | 3 | 0 | 0 |
| `src/lib/dashboard/hodDashboard.test.ts` | 14 | 0 | 0 |
| `src/lib/dashboard/hodDayReport.test.ts` | 3 | 0 | 0 |
| `src/lib/dashboard/hodDayReportDept.test.ts` | 2 | 0 | 0 |
| `src/lib/dashboard/principalSummary.test.ts` | 5 | 0 | 0 |
| `src/lib/dashboard/studentDashSlots.test.ts` | 11 | 0 | 0 |
| `src/lib/dashboard/studentDashWeekSubs.test.ts` | 11 | 0 | 0 |
| `src/lib/dashboard/studentDashboard.test.ts` | 10 | 0 | 0 |
| `src/lib/fees/dashboard.test.ts` | 9 | 0 | 0 |
| `src/lib/fees/dashboardScope.test.ts` | 3 | 0 | 0 |
| `src/lib/studentAttendance/dashboard.test.ts` | 5 | 0 | 0 |

### Failing App-Wide Tests

- src/components/hod/HodDashboardHome.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)
- src/components/dashboard/DashboardParts.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)
- src/components/dashboard/ClassGrid.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)
- src/components/dashboard/KpiDetails.tsx breaks the UI rules (`src/lib/uiRules.test.ts`)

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
