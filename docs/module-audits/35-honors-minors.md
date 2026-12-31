# Module 35: Honors & Minors - Audit Report

**Owner:** Susmitha (`susmithareddy3112`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Honors and minor classes, enrollments, batches, attendance

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 0 |
| API routes | 4 |
| Firestore collections used | 20 |
| Test files | 6 |
| Tests passed / failed / skipped | 17 / 0 / 10 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 57% | 4 |
| `susmithareddy3112` | 38% | 5 |
| `lakshmi-prasad-1` | 5% | 1 |

## 3. Screens

No screens of its own.

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/programme-attendance/correction` | GET POST |  |  |  |  |
| `/api/college/programme-attendance` | GET |  |  |  |  |
| `/api/college/programme-classes` | POST |  |  |  |  |
| `/api/college/programme-enrollments` | GET POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `onDutyDays` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `programmeClasses` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `subjectSemesterAssignments` |  |  |  |
| `subjects` |  |  |  |
| `supportingStaff` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/programmes/batches.test.ts` | 5 | 0 | 0 |
| `src/lib/programmes/clash.test.ts` | 4 | 0 | 0 |
| `src/lib/programmes/programmes.emulator.test.ts` | 0 | 0 | 8 |
| `src/lib/programmes/rules.test.ts` | 3 | 0 | 0 |
| `src/lib/programmes/summary.test.ts` | 5 | 0 | 0 |
| `src/lib/studentAttendance/onDuty.programme.integration.test.ts` | 0 | 0 | 2 |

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
