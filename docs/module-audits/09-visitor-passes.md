# Module 9: Visitor Passes - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Passes, walk-ins, scanning, today's register

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 6 |
| API routes | 11 |
| Firestore collections used | 12 |
| Test files | 2 |
| Tests passed / failed / skipped | 27 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 87% | 3 |
| `GurunadaRao` | 13% | 1 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/visitor-desk/inside`](../../src/app/%28dashboard%29/visitor-desk/inside/page.tsx) |  |  |  |  |
| [`/visitor-desk/register`](../../src/app/%28dashboard%29/visitor-desk/register/page.tsx) |  |  |  |  |
| [`/visitor-desk/scan`](../../src/app/%28dashboard%29/visitor-desk/scan/page.tsx) |  |  |  |  |
| [`/visitor-desk/walk-in`](../../src/app/%28dashboard%29/visitor-desk/walk-in/page.tsx) |  |  |  |  |
| [`/visitor-passes`](../../src/app/%28dashboard%29/visitor-passes/page.tsx) |  |  |  |  |
| [`/visitor-pass/[code]`](../../src/app/visitor-pass/%5Bcode%5D/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/settings/whatsapp-visitor-pass/[collegeId]` | GET PUT |  |  |  |  |
| `/api/admin/settings/whatsapp-visitor-pass/[collegeId]/test` | POST |  |  |  |  |
| `/api/college/settings/visitor-pass` | GET PUT |  |  |  |  |
| `/api/college/visitor-passes/[id]/photo` | POST GET |  |  |  |  |
| `/api/college/visitor-passes/[id]` | GET POST |  |  |  |  |
| `/api/college/visitor-passes/hosts` | GET |  |  |  |  |
| `/api/college/visitor-passes` | GET POST |  |  |  |  |
| `/api/college/visitor-passes/scan` | POST |  |  |  |  |
| `/api/college/visitor-passes/walk-in` | POST |  |  |  |  |
| `/api/location/visitor-pass-settings` | GET PUT |  |  |  |  |
| `/api/public/visitor-pass/[code]` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `history` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `settings` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |
| `visitorPassCodes` |  |  |  |
| `visitorPassCounters` |  |  |  |
| `visitorPasses` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/visitorPasses/flow.test.ts` | 11 | 0 | 0 |
| `src/lib/visitorPasses/rules.test.ts` | 16 | 0 | 0 |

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
