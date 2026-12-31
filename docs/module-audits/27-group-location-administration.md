# Module 27: Group & Location Administration - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Pujya Nigama (`PujyaNigama26`)  
**Includes:** Super Admin, Management, Administration, location offices, Finance, Purchase

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 13 |
| API routes | 7 |
| Firestore collections used | 12 |
| Test files | 1 |
| Tests passed / failed / skipped | 3 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 30% | 51 |
| `rishikakarla` | 20% | 58 |
| `PujyaNigama26` | 16% | 42 |
| `udaysanjay` | 11% | 22 |
| `sivasubbu687-sys` | 9% | 20 |
| `lakshmi-prasad-1` | 6% | 23 |
| `susmithareddy3112` | 4% | 10 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/administration/colleges/[id]/edit`](../../src/app/%28dashboard%29/administration/colleges/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/administration/colleges/new`](../../src/app/%28dashboard%29/administration/colleges/new/page.tsx) |  |  |  |  |
| [`/administration/colleges`](../../src/app/%28dashboard%29/administration/colleges/page.tsx) |  |  |  |  |
| [`/administration/hostel`](../../src/app/%28dashboard%29/administration/hostel/page.tsx) |  |  |  |  |
| [`/management/locations/new`](../../src/app/%28dashboard%29/management/locations/new/page.tsx) |  |  |  |  |
| [`/management/locations`](../../src/app/%28dashboard%29/management/locations/page.tsx) |  |  |  |  |
| [`/super-admin/colleges/[id]/edit`](../../src/app/%28dashboard%29/super-admin/colleges/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/super-admin/colleges/[id]`](../../src/app/%28dashboard%29/super-admin/colleges/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/super-admin/colleges/new`](../../src/app/%28dashboard%29/super-admin/colleges/new/page.tsx) |  |  |  |  |
| [`/super-admin/colleges`](../../src/app/%28dashboard%29/super-admin/colleges/page.tsx) |  |  |  |  |
| [`/super-admin/locations/[id]/edit`](../../src/app/%28dashboard%29/super-admin/locations/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/super-admin/locations/new`](../../src/app/%28dashboard%29/super-admin/locations/new/page.tsx) |  |  |  |  |
| [`/super-admin/locations`](../../src/app/%28dashboard%29/super-admin/locations/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/accounts/overview` | GET |  |  |  |  |
| `/api/location/locations/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/location/locations` | GET POST |  |  |  |  |
| `/api/management/colleges/[collegeId]/monthly-export` | GET |  |  |  |  |
| `/api/management/colleges/[collegeId]` | GET |  |  |  |  |
| `/api/management/colleges` | GET |  |  |  |  |
| `/api/management/stats` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceRecords` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `locations` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `payrollRuns` |  |  |  |
| `reportLocations` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/location/scope.test.ts` | 3 | 0 | 0 |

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
