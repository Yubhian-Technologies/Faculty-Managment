# Module 8: Library - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Prasad (`lakshmi-prasad-1`)  
**Includes:** Book catalog, loans, reservations

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 11 |
| API routes | 8 |
| Firestore collections used | 10 |
| Test files | 1 |
| Tests passed / failed / skipped | 3 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 53% | 5 |
| `rishikakarla` | 11% | 4 |
| `PujyaNigama26` | 10% | 4 |
| `lakshmi-prasad-1` | 9% | 4 |
| `udaysanjay` | 7% | 3 |
| `sivasubbu687-sys` | 7% | 3 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/library/books/import`](../../src/app/%28dashboard%29/library/books/import/page.tsx) |  |  |  |  |
| [`/library/books`](../../src/app/%28dashboard%29/library/books/page.tsx) |  |  |  |  |
| [`/library/loans`](../../src/app/%28dashboard%29/library/loans/page.tsx) |  |  |  |  |
| [`/library/reservations`](../../src/app/%28dashboard%29/library/reservations/page.tsx) |  |  |  |  |
| [`/library/staff/[id]/[module]/edit`](../../src/app/%28dashboard%29/library/staff/%5Bid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/library/staff/[id]/[module]`](../../src/app/%28dashboard%29/library/staff/%5Bid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/library/staff/[id]/edit`](../../src/app/%28dashboard%29/library/staff/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/library/staff/[id]`](../../src/app/%28dashboard%29/library/staff/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/library/staff/new`](../../src/app/%28dashboard%29/library/staff/new/page.tsx) |  |  |  |  |
| [`/library/staff`](../../src/app/%28dashboard%29/library/staff/page.tsx) |  |  |  |  |
| [`/student/library`](../../src/app/%28dashboard%29/student/library/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/library/books/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/library/books/import` | POST |  |  |  |  |
| `/api/college/library/books` | GET POST |  |  |  |  |
| `/api/college/library/loans/[id]/renew` | PATCH |  |  |  |  |
| `/api/college/library/loans/[id]/return` | PATCH |  |  |  |  |
| `/api/college/library/loans` | GET POST |  |  |  |  |
| `/api/college/library/reservations` | GET POST |  |  |  |  |
| `/api/college/student/me/library` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `bookLoans` |  |  |  |
| `bookReservations` |  |  |  |
| `books` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `notifications` |  |  |  |
| `settings` |  |  |  |
| `students` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/library/fine.test.ts` | 3 | 0 | 0 |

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
