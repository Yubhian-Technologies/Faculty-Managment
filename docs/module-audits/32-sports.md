# Module 32: Sports - Audit Report

**Owner:** Susmitha (`susmithareddy3112`)  
**Backup:** Uday Sanjay (`udaysanjay`)  
**Includes:** Sports, sports approvals, sports reminders

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 4 |
| API routes | 11 |
| Firestore collections used | 22 |
| Test files | 2 |
| Tests passed / failed / skipped | 9 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `susmithareddy3112` | 87% | 3 |
| `lakshmi-prasad-1` | 13% | 1 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/administration/sports`](../../src/app/%28dashboard%29/administration/sports/page.tsx) |  |  |  |  |
| [`/panel/sports-approvals`](../../src/app/%28dashboard%29/panel/sports-approvals/page.tsx) |  |  |  |  |
| [`/special-faculty/sports`](../../src/app/%28dashboard%29/special-faculty/sports/page.tsx) |  |  |  |  |
| [`/vice-principal/sports-approvals`](../../src/app/%28dashboard%29/vice-principal/sports-approvals/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/sports/approvals/[id]` | POST |  |  |  |  |
| `/api/college/sports/approvals` | GET |  |  |  |  |
| `/api/college/sports/enrollments/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/sports/enrollments` | GET POST |  |  |  |  |
| `/api/college/sports/my-games` | GET |  |  |  |  |
| `/api/college/sports/sessions/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/sports/sessions` | POST |  |  |  |  |
| `/api/college/sports/students/lookup` | GET |  |  |  |  |
| `/api/cron/sports-reminders` | POST |  |  |  |  |
| `/api/location/sports/[id]` | PATCH DELETE |  |  |  |  |
| `/api/location/sports` | GET POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `onDutyDays` |  |  |  |
| `sections` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsEnrollments` |  |  |  |
| `sportsEventParticipants` |  |  |  |
| `sportsEvents` |  |  |  |
| `sportsGames` |  |  |  |
| `sportsReminderLogs` |  |  |  |
| `sportsSessions` |  |  |  |
| `studentAttendance` |  |  |  |
| `students` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemSettings` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/sports/approvals.test.ts` | 6 | 0 | 0 |
| `src/lib/sports/reminders.test.ts` | 3 | 0 | 0 |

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
