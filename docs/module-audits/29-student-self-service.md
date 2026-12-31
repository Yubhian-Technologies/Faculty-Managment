# Module 29: Student Self-Service - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Susmitha (`susmithareddy3112`)  
**Includes:** Student dashboard, assignments, learning resources, report issues, peer learning

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 5 |
| API routes | 7 |
| Firestore collections used | 23 |
| Test files | 5 |
| Tests passed / failed / skipped | 51 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 40% | 65 |
| `rishikakarla` | 25% | 55 |
| `susmithareddy3112` | 9% | 17 |
| `lakshmi-prasad-1` | 6% | 17 |
| `udaysanjay` | 6% | 13 |
| `PujyaNigama26` | 6% | 22 |
| `sreenithyareddi` | 3% | 10 |
| `sivasubbu687-sys` | 3% | 11 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/student/assignments`](../../src/app/%28dashboard%29/student/assignments/page.tsx) |  |  |  |  |
| [`/student/class-representative`](../../src/app/%28dashboard%29/student/class-representative/page.tsx) |  |  |  |  |
| [`/student/learning-resources`](../../src/app/%28dashboard%29/student/learning-resources/page.tsx) |  |  |  |  |
| [`/student`](../../src/app/%28dashboard%29/student/page.tsx) |  |  |  |  |
| [`/student/peer-learning`](../../src/app/%28dashboard%29/student/peer-learning/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/class-representative/overview` | GET |  |  |  |  |
| `/api/college/student/me/class-changes` | GET |  |  |  |  |
| `/api/college/student/me/identity` | GET |  |  |  |  |
| `/api/college/student/me/password` | GET POST |  |  |  |  |
| `/api/college/student/me/photo` | PATCH |  |  |  |  |
| `/api/college/student/me` | GET |  |  |  |  |
| `/api/college/student/me/today` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `attendanceBroughtForward` |  |  |  |
| `auditLogs` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentHistory` |  |  |  |
| `departments` |  |  |  |
| `examMidSchedules` |  |  |  |
| `facultyMembers` |  |  |  |
| `leaveRequests` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `sectionLabBatchSettings` |  |  |  |
| `sections` |  |  |  |
| `staffAdjustments` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/student/me/password/route.test.ts` | 7 | 0 | 0 |
| `src/app/api/college/student/me/readCost.test.ts` | 6 | 0 | 0 |
| `src/app/api/college/student/me/today/route.fallback.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/student/me/today/route.hybrid.test.ts` | 25 | 0 | 0 |
| `src/app/api/college/student/me/today/route.test.ts` | 11 | 0 | 0 |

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
