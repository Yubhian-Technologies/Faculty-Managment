# Module 34: Gate Pass - Audit Report

**Owner:** Susmitha (`susmithareddy3112`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Day scholar gate pass, student gate passes

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 4 |
| API routes | 2 |
| Firestore collections used | 2 |
| Test files | 6 |
| Tests passed / failed / skipped | 87 / 0 / 10 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `lakshmi-prasad-1` | 38% | 3 |
| `GurunadaRao` | 38% | 5 |
| `susmithareddy3112` | 10% | 2 |
| `udaysanjay` | 10% | 2 |
| `rishikakarla` | 4% | 1 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/hod/gate-passes`](../../src/app/%28dashboard%29/hod/gate-passes/page.tsx) |  |  |  |  |
| [`/panel/gate-passes`](../../src/app/%28dashboard%29/panel/gate-passes/page.tsx) |  |  |  |  |
| [`/student/gate-pass/[id]`](../../src/app/%28dashboard%29/student/gate-pass/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/student/gate-pass`](../../src/app/%28dashboard%29/student/gate-pass/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/gate-passes/[id]` | GET POST |  |  |  |  |
| `/api/college/gate-passes` | GET POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `colleges` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/gatePasses/firestoreStore.emulator.test.ts` | 0 | 0 | 10 |
| `src/lib/gatePasses/memoryStore.test.ts` | 5 | 0 | 0 |
| `src/lib/gatePasses/noAttendance.test.ts` | 3 | 0 | 0 |
| `src/lib/gatePasses/pick.test.ts` | 5 | 0 | 0 |
| `src/lib/gatePasses/rules.test.ts` | 27 | 0 | 0 |
| `src/lib/gatePasses/service.test.ts` | 47 | 0 | 0 |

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
