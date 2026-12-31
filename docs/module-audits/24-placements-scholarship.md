# Module 24: Placements & Scholarship - Audit Report

**Owner:** Siva Subbu (`sivasubbu687-sys`)  
**Backup:** Rishi (`rishikakarla`)  
**Includes:** T&P student profiles, FR / NFR students, government receipts

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 3 |
| API routes | 4 |
| Firestore collections used | 20 |
| Test files | 1 |
| Tests passed / failed / skipped | 17 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 28% | 9 |
| `GurunadaRao` | 26% | 9 |
| `sivasubbu687-sys` | 18% | 9 |
| `PujyaNigama26` | 10% | 5 |
| `lakshmi-prasad-1` | 5% | 3 |
| `udaysanjay` | 5% | 3 |
| `susmithareddy3112` | 4% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/placement-dept/student-profiles`](../../src/app/%28dashboard%29/placement-dept/student-profiles/page.tsx) |  |  |  |  |
| [`/scholarship/receipts`](../../src/app/%28dashboard%29/scholarship/receipts/page.tsx) |  |  |  |  |
| [`/t-and-p/student-profiles`](../../src/app/%28dashboard%29/t-and-p/student-profiles/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/fees/scholarship/funding` | POST |  |  |  |  |
| `/api/college/fees/scholarship/received` | GET POST |  |  |  |  |
| `/api/college/fees/scholarship/releases` | GET POST |  |  |  |  |
| `/api/college/fees/scholarship` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `feeBankAccounts` |  |  |  |
| `feeConcessionRequests` |  |  |  |
| `feeGovtCredits` |  |  |  |
| `feeHeads` |  |  |  |
| `feeReceipts` |  |  |  |
| `feeSettings` |  |  |  |
| `feeStructures` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/timetable/draftPlacement.test.ts` | 17 | 0 | 0 |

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
