# Module 13: Meetings - Audit Report

**Owner:** Sivaathmika (`msivaathmika-netizen`), Dharani (`Dharani-Naripeddi`), Sree Nithya (`sreenithyareddi`)  
**Backup:** -  
**Includes:** Meeting requests, coordinator, minutes, action review

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 10 |
| API routes | 17 |
| Firestore collections used | 7 |
| Test files | 2 |
| Tests passed / failed / skipped | 78 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 43% | 6 |
| `susmithareddy3112` | 18% | 1 |
| `PujyaNigama26` | 12% | 4 |
| `udaysanjay` | 11% | 1 |
| `msivaathmika-netizen` | 6% | 2 |
| `sreenithyareddi` | 3% | 1 |
| `lakshmi-prasad-1` | 3% | 1 |
| `rishikakarla` | 3% | 1 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/hod/meeting-actions`](../../src/app/%28dashboard%29/hod/meeting-actions/page.tsx) |  |  |  |  |
| [`/hod/meetings/[id]`](../../src/app/%28dashboard%29/hod/meetings/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/meetings`](../../src/app/%28dashboard%29/hod/meetings/page.tsx) |  |  |  |  |
| [`/management/meetings/[id]`](../../src/app/%28dashboard%29/management/meetings/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/management/meetings`](../../src/app/%28dashboard%29/management/meetings/page.tsx) |  |  |  |  |
| [`/panel/meeting-actions`](../../src/app/%28dashboard%29/panel/meeting-actions/page.tsx) |  |  |  |  |
| [`/panel/meetings/[id]`](../../src/app/%28dashboard%29/panel/meetings/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/panel/meetings`](../../src/app/%28dashboard%29/panel/meetings/page.tsx) |  |  |  |  |
| [`/principal/meetings/[id]`](../../src/app/%28dashboard%29/principal/meetings/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/meetings`](../../src/app/%28dashboard%29/principal/meetings/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/meeting-actions/[id]/review` | POST |  |  |  |  |
| `/api/college/meeting-actions/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/meeting-actions/[id]/submit` | POST |  |  |  |  |
| `/api/college/meeting-actions` | GET |  |  |  |  |
| `/api/college/meetings/[id]/actions` | POST |  |  |  |  |
| `/api/college/meetings/[id]/cancel` | POST |  |  |  |  |
| `/api/college/meetings/[id]/close` | POST |  |  |  |  |
| `/api/college/meetings/[id]/decision` | POST |  |  |  |  |
| `/api/college/meetings/[id]/plan` | PUT |  |  |  |  |
| `/api/college/meetings/[id]/proposal` | POST |  |  |  |  |
| `/api/college/meetings/[id]/record` | PUT |  |  |  |  |
| `/api/college/meetings/[id]` | GET |  |  |  |  |
| `/api/college/meetings/config` | GET PUT |  |  |  |  |
| `/api/college/meetings/people` | GET |  |  |  |  |
| `/api/college/meetings` | GET POST |  |  |  |  |
| `/api/management/meetings/[id]` | GET |  |  |  |  |
| `/api/management/meetings` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `colleges` |  |  |  |
| `facultyMembers` |  |  |  |
| `meetingActions` |  |  |  |
| `meetings` |  |  |  |
| `record` |  |  |  |
| `settings` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/meetings/rules.test.ts` | 32 | 0 | 0 |
| `src/lib/meetings/server.test.ts` | 46 | 0 | 0 |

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
