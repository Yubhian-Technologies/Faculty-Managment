# Module 6: Student Permissions - Audit Report

**Owner:** GurunadaRao (`GurunadaRao`)  
**Backup:** Rishi (`rishikakarla`)  
**Includes:** Student permissions

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| In progress | 29/12/2026 | Claude Code (code review of API routes) for `GurunadaRao` | `feat/hod-other-leave` at `877bc05d5` |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 4 |
| API routes | 8 |
| Firestore collections used | 11 |
| Test files | 2 |
| Tests passed / failed / skipped | 18 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 77% | 28 |
| `rishikakarla` | 12% | 11 |
| `susmithareddy3112` | 4% | 4 |
| `lakshmi-prasad-1` | 3% | 3 |
| `PujyaNigama26` | 3% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/hod/student-permissions`](../../src/app/%28dashboard%29/hod/student-permissions/page.tsx) |  |  |  |  |
| [`/panel/student-permissions`](../../src/app/%28dashboard%29/panel/student-permissions/page.tsx) |  |  |  |  |
| [`/principal/student-permissions`](../../src/app/%28dashboard%29/principal/student-permissions/page.tsx) |  |  |  |  |
| [`/student/permissions`](../../src/app/%28dashboard%29/student/permissions/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/student-permissions/[id]` | GET PATCH | Yes | Yes | Yes | Who may act is checked in the library |
| `/api/college/student-permissions/config` | GET PUT | Yes | Yes | Yes |  |
| `/api/college/student-permissions/guides` | GET | Yes | No input | Yes | Faculty name and department only |
| `/api/college/student-permissions/options` | GET | Yes | Yes | Yes |  |
| `/api/college/student-permissions/register` | GET | Yes | Yes | Yes |  |
| `/api/college/student-permissions` | GET POST | Yes | Yes | Yes | Duplicate submit is re-checked after saving |
| `/api/college/student-permissions/student-lookup` | GET | Yes | Yes | College | Any faculty may pick any student, by design |
| `/api/upload/student-permission-proof` | POST | Yes | Yes | Yes | Path is the uploader's own folder |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `teachingAssignments` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/student-permissions/studentPermissions.route.test.ts` | 16 | 0 | 0 |
| `src/app/api/upload/student-permission-proof/route.test.ts` | 2 | 0 | 0 |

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
| 1 | High | `lib/studentPermissions/register.ts` | HOD student search and card ignore the year. |  | Code fix in working tree, not yet committed | Fixed |
| 2 | High | `lib/studentPermissions/register.ts` | Involving Me lists pending requests of years the HOD does not own. |  | Code fix in working tree, not yet committed | Fixed |
| 3 | High | `lib/studentPermissions/proofAfter.ts` | Uploading proof erases the proof due date. |  | Code fix in working tree, not yet committed | Fixed |
| 4 | Medium | `lib/studentPermissions/editRules.ts` | Editing Periods on a per-day request is silently ignored. |  | Code fix in working tree, not yet committed | Fixed |
| 5 | Medium | `lib/studentPermissions/register.ts` | Class incharge of a shared first-year section cannot find or open their students. |  | Code fix in working tree, not yet committed | Fixed |
| 6 | Medium | `lib/checkOutBlockers/sources.ts` | A sent-back request keeps blocking the approver's check-out. |  | Code fix in working tree, not yet committed | Fixed |
| 7 | Medium | `lib/studentPermissions/register.ts` | Permission totals count proof-rejected requests. |  | Code fix in working tree, not yet committed | Fixed |
| 8 | Medium | `app/(dashboard)/hod/student-permissions/page.tsx` | HOD cannot act on a request they raised for another department. |  | Code fix in working tree, not yet committed | Fixed |
| 9 | Low | `lib/studentPermissions/configService.ts` | Routing configuration saves can overwrite each other. |  | Code fix in working tree, not yet committed | Fixed |
| 10 | Low | `lib/studentPermissions/register.ts` | Search misses students the card would allow. |  | Code fix in working tree, not yet committed | Fixed |
| 11 | Low | `lib/studentPermissions/edit.ts` | Edit and send-back notifications give students the faculty link. |  | Code fix in working tree, not yet committed | Fixed |
| 12 | Low | `lib/studentPermissions/notifications.ts` | Students are not told when an approved permission is withdrawn. |  | Code fix in working tree, not yet committed | Fixed |
| 13 | Low | `lib/studentPermissions/create.ts` | Two simultaneous submissions can both be saved. |  | Code fix in working tree, not yet committed | Fixed |
| 14 | Low | `lib/studentPermissions/proofAfter.ts` | Decisions carry no expected version. |  | Code fix in working tree, not yet committed | Fixed |
| 15 | Low | `lib/studentPermissions/proofAfter.ts` | Proof decisions leave no history or audit entry. |  | Code fix in working tree, not yet committed | Fixed |
| 16 | Low | `lib/studentPermissions/configService.ts` | Specific Faculty can be set to any active login. |  | Code fix in working tree, not yet committed | Fixed |

## 9. Result

Ready for the pilot: Yes / No

Open items: deploy `firestore.indexes.json`; run `scripts/backfill-proof-due.mts` (dry run first); screen and data checks.
