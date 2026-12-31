# Module 33: Bug Reports - Audit Report

**Owner:** Dharani (`Dharani-Naripeddi`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Raise a report with a screenshot, Super Admin review

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 0 |
| API routes | 3 |
| Firestore collections used | 9 |
| Test files | 1 |
| Tests passed / failed / skipped | 6 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `Dharani-Naripeddi` | 100% | 3 |

## 3. Screens

No screens of its own.

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/bug-reports/[id]` | GET PATCH |  |  |  |  |
| `/api/bug-reports` | GET POST |  |  |  |  |
| `/api/upload/bug-report` | POST |  |  |  |  |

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
| `students` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/bugReports/rules.test.ts` | 6 | 0 | 0 |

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
