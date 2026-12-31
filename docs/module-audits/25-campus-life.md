# Module 25: Campus Life - Audit Report

**Owner:** Uday Sanjay (`udaysanjay`)  
**Backup:** Susmitha (`susmithareddy3112`)  
**Includes:** Movie shows, ticket scanning, food orders

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 8 |
| API routes | 19 |
| Firestore collections used | 8 |
| Test files | 3 |
| Tests passed / failed / skipped | 78 / 0 / 3 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `udaysanjay` | 49% | 12 |
| `susmithareddy3112` | 45% | 3 |
| `lakshmi-prasad-1` | 3% | 1 |
| `GurunadaRao` | 3% | 1 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/student/shows/[id]`](../../src/app/%28dashboard%29/student/shows/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/student/shows`](../../src/app/%28dashboard%29/student/shows/page.tsx) |  |  |  |  |
| [`/theatre-admin/food`](../../src/app/%28dashboard%29/theatre-admin/food/page.tsx) |  |  |  |  |
| [`/theatre-admin/orders`](../../src/app/%28dashboard%29/theatre-admin/orders/page.tsx) |  |  |  |  |
| [`/theatre-admin/scan`](../../src/app/%28dashboard%29/theatre-admin/scan/page.tsx) |  |  |  |  |
| [`/theatre-admin/shows/[id]`](../../src/app/%28dashboard%29/theatre-admin/shows/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/theatre-admin/shows/new`](../../src/app/%28dashboard%29/theatre-admin/shows/new/page.tsx) |  |  |  |  |
| [`/theatre-admin/shows`](../../src/app/%28dashboard%29/theatre-admin/shows/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/student/me/shows/[id]/book` | POST |  |  |  |  |
| `/api/college/student/me/shows/[id]/hold` | POST |  |  |  |  |
| `/api/college/student/me/shows/[id]` | GET |  |  |  |  |
| `/api/college/student/me/shows/eligibility` | GET |  |  |  |  |
| `/api/college/student/me/shows` | GET |  |  |  |  |
| `/api/college/student/me/theatre-food` | GET |  |  |  |  |
| `/api/college/student/me/theatre-orders/[id]` | DELETE |  |  |  |  |
| `/api/college/student/me/theatre-orders` | GET POST |  |  |  |  |
| `/api/college/student/me/theatre-tickets/[id]` | DELETE |  |  |  |  |
| `/api/college/student/me/theatre-tickets` | GET |  |  |  |  |
| `/api/college/theatre/food-orders/[id]` | PATCH |  |  |  |  |
| `/api/college/theatre/food-orders` | GET |  |  |  |  |
| `/api/college/theatre/food/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/theatre/food` | GET POST |  |  |  |  |
| `/api/college/theatre/scan` | POST |  |  |  |  |
| `/api/college/theatre/shows/[id]` | GET PATCH |  |  |  |  |
| `/api/college/theatre/shows` | GET POST |  |  |  |  |
| `/api/college/theatre/tickets/[id]` | DELETE |  |  |  |  |
| `/api/upload/theatre-poster` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `bookings` |  |  |  |
| `colleges` |  |  |  |
| `seatHolds` |  |  |  |
| `seats` |  |  |  |
| `studentHolds` |  |  |  |
| `studentLocks` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/theatre/booking.emulator.test.ts` | 0 | 0 | 3 |
| `src/lib/theatre/rules.test.ts` | 34 | 0 | 0 |
| `src/lib/theatre/server.test.ts` | 44 | 0 | 0 |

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
