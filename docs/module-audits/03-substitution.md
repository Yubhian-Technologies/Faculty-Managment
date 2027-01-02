# Module 3: Substitution - Audit Report

**Owner:** Pujya Nigama (`PujyaNigama26`)  
**Backup:** Sree Nithya (`sreenithyareddi`)  
**Includes:** Adjust or swap a class, leave substitutes, work adjustments, free faculty

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 2 |
| API routes | 15 |
| Firestore collections used | 32 |
| Test files | 10 |
| Tests passed / failed / skipped | 48 / 0 / 2 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 27% | 27 |
| `PujyaNigama26` | 26% | 21 |
| `rishikakarla` | 26% | 28 |
| `sreenithyareddi` | 6% | 9 |
| `sivasubbu687-sys` | 5% | 6 |
| `lakshmi-prasad-1` | 4% | 4 |
| `susmithareddy3112` | 3% | 6 |
| `msivaathmika-netizen` | 3% | 4 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/leave/adjustments`](../../src/app/%28dashboard%29/leave/adjustments/page.tsx) |  |  |  |  |
| [`/student/class-representative/adjustments`](../../src/app/%28dashboard%29/student/class-representative/adjustments/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/class-adjustments/[id]` | POST |  |  |  |  |
| `/api/college/class-adjustments/bulk/cancel` | POST |  |  |  |  |
| `/api/college/class-adjustments/bulk` | POST |  |  |  |  |
| `/api/college/class-adjustments/options-range` | GET |  |  |  |  |
| `/api/college/class-adjustments/options` | GET |  |  |  |  |
| `/api/college/class-adjustments` | GET POST |  |  |  |  |
| `/api/college/faculty-leisure` | GET |  |  |  |  |
| `/api/college/teaching-now` | GET |  |  |  |  |
| `/api/leave/adjustment-requests` | GET |  |  |  |  |
| `/api/leave/applications/[id]/adjustment-response` | POST |  |  |  |  |
| `/api/leave/handover-candidates` | GET |  |  |  |  |
| `/api/leave/period-coverage` | GET |  |  |  |  |
| `/api/leave/replacements/[id]` | POST |  |  |  |  |
| `/api/leave/replacements` | GET |  |  |  |  |
| `/api/leave/role-handover-options` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `auditLogs` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `employeeLeaveProfiles` |  |  |  |
| `examMidSchedules` |  |  |  |
| `facultyMembers` |  |  |  |
| `holidays` |  |  |  |
| `invigilationDuties` |  |  |  |
| `leaveBalances` |  |  |  |
| `leaveRequests` |  |  |  |
| `longLeaveReplacements` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midTimetables` |  |  |  |
| `notifications` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `staffAdjustments` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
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
| `src/app/api/leave/adjustment-requests/adjustmentRequests.test.ts` | 1 | 0 | 0 |
| `src/lib/classAdjustments/bulk.test.ts` | 8 | 0 | 0 |
| `src/lib/classAdjustments/bulkPlan.test.ts` | 11 | 0 | 0 |
| `src/lib/classAdjustments/classAdjustments.test.ts` | 6 | 0 | 0 |
| `src/lib/classAdjustments/coFaculty.test.ts` | 4 | 0 | 0 |
| `src/lib/classAdjustments/electiveCreate.test.ts` | 3 | 0 | 0 |
| `src/lib/classAdjustments/electiveHandover.test.ts` | 5 | 0 | 0 |
| `src/lib/classAdjustments/giverLab.test.ts` | 3 | 0 | 0 |
| `src/lib/classAdjustments/paging.emulator.test.ts` | 0 | 0 | 2 |
| `src/lib/leave/adjustmentRequests.test.ts` | 7 | 0 | 0 |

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
