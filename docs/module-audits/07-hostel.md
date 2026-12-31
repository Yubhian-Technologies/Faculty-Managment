# Module 7: Hostel - Audit Report

**Owner:** Uday Sanjay (`udaysanjay`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Hostel students, attendance, wardens, representatives, assets, incidents

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 40 |
| API routes | 51 |
| Firestore collections used | 10 |
| Test files | 8 |
| Tests passed / failed / skipped | 44 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `udaysanjay` | 66% | 9 |
| `GurunadaRao` | 16% | 7 |
| `rishikakarla` | 12% | 5 |
| `lakshmi-prasad-1` | 4% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/administration/hostel/allotments`](../../src/app/%28dashboard%29/administration/hostel/allotments/page.tsx) |  |  |  |  |
| [`/administration/hostel/assets`](../../src/app/%28dashboard%29/administration/hostel/assets/page.tsx) |  |  |  |  |
| [`/administration/hostel/caretakers`](../../src/app/%28dashboard%29/administration/hostel/caretakers/page.tsx) |  |  |  |  |
| [`/administration/hostel/incidents`](../../src/app/%28dashboard%29/administration/hostel/incidents/page.tsx) |  |  |  |  |
| [`/administration/hostel/students/[collegeId]/[studentId]`](../../src/app/%28dashboard%29/administration/hostel/students/%5BcollegeId%5D/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/administration/hostel/transit`](../../src/app/%28dashboard%29/administration/hostel/transit/page.tsx) |  |  |  |  |
| [`/administration/hostel/wardens/new`](../../src/app/%28dashboard%29/administration/hostel/wardens/new/page.tsx) |  |  |  |  |
| [`/administration/hostel/wardens`](../../src/app/%28dashboard%29/administration/hostel/wardens/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/allotments`](../../src/app/%28dashboard%29/deputy-chief-warden/allotments/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/assets`](../../src/app/%28dashboard%29/deputy-chief-warden/assets/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/caretakers`](../../src/app/%28dashboard%29/deputy-chief-warden/caretakers/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/incidents`](../../src/app/%28dashboard%29/deputy-chief-warden/incidents/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/issues`](../../src/app/%28dashboard%29/deputy-chief-warden/issues/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/notices`](../../src/app/%28dashboard%29/deputy-chief-warden/notices/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/representatives`](../../src/app/%28dashboard%29/deputy-chief-warden/representatives/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/rooms`](../../src/app/%28dashboard%29/deputy-chief-warden/rooms/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/students/[collegeId]/[studentId]`](../../src/app/%28dashboard%29/deputy-chief-warden/students/%5BcollegeId%5D/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/transit`](../../src/app/%28dashboard%29/deputy-chief-warden/transit/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/wardens/new`](../../src/app/%28dashboard%29/deputy-chief-warden/wardens/new/page.tsx) |  |  |  |  |
| [`/deputy-chief-warden/wardens`](../../src/app/%28dashboard%29/deputy-chief-warden/wardens/page.tsx) |  |  |  |  |
| [`/hostel/incidents`](../../src/app/%28dashboard%29/hostel/incidents/page.tsx) |  |  |  |  |
| [`/hostel/students`](../../src/app/%28dashboard%29/hostel/students/page.tsx) |  |  |  |  |
| [`/principal/hostel-students`](../../src/app/%28dashboard%29/principal/hostel-students/page.tsx) |  |  |  |  |
| [`/student/hostel-attendance`](../../src/app/%28dashboard%29/student/hostel-attendance/page.tsx) |  |  |  |  |
| [`/student/hostel-issues`](../../src/app/%28dashboard%29/student/hostel-issues/page.tsx) |  |  |  |  |
| [`/student/hostel-notices`](../../src/app/%28dashboard%29/student/hostel-notices/page.tsx) |  |  |  |  |
| [`/student/hostel-rep`](../../src/app/%28dashboard%29/student/hostel-rep/page.tsx) |  |  |  |  |
| [`/student/hostel-rules`](../../src/app/%28dashboard%29/student/hostel-rules/page.tsx) |  |  |  |  |
| [`/student/hostel`](../../src/app/%28dashboard%29/student/hostel/page.tsx) |  |  |  |  |
| [`/warden/allotments`](../../src/app/%28dashboard%29/warden/allotments/page.tsx) |  |  |  |  |
| [`/warden/assets`](../../src/app/%28dashboard%29/warden/assets/page.tsx) |  |  |  |  |
| [`/warden/caretakers/new`](../../src/app/%28dashboard%29/warden/caretakers/new/page.tsx) |  |  |  |  |
| [`/warden/caretakers`](../../src/app/%28dashboard%29/warden/caretakers/page.tsx) |  |  |  |  |
| [`/warden/incidents`](../../src/app/%28dashboard%29/warden/incidents/page.tsx) |  |  |  |  |
| [`/warden/issues`](../../src/app/%28dashboard%29/warden/issues/page.tsx) |  |  |  |  |
| [`/warden/notices`](../../src/app/%28dashboard%29/warden/notices/page.tsx) |  |  |  |  |
| [`/warden/representatives`](../../src/app/%28dashboard%29/warden/representatives/page.tsx) |  |  |  |  |
| [`/warden/rooms`](../../src/app/%28dashboard%29/warden/rooms/page.tsx) |  |  |  |  |
| [`/warden/students/[collegeId]/[studentId]`](../../src/app/%28dashboard%29/warden/students/%5BcollegeId%5D/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/warden/transit`](../../src/app/%28dashboard%29/warden/transit/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/hostel-incidents/[id]` | PATCH |  |  |  |  |
| `/api/college/hostel-incidents` | GET |  |  |  |  |
| `/api/college/hostel-students` | GET |  |  |  |  |
| `/api/college/student/me/hostel-attendance/passkey/options` | POST |  |  |  |  |
| `/api/college/student/me/hostel-attendance/passkey/register` | POST |  |  |  |  |
| `/api/college/student/me/hostel-attendance` | GET POST |  |  |  |  |
| `/api/college/student/me/hostel-issues` | GET POST |  |  |  |  |
| `/api/college/student/me/hostel-portal` | GET |  |  |  |  |
| `/api/college/student/me/hostel-rep` | GET |  |  |  |  |
| `/api/hostel/academic-years/[id]` | DELETE |  |  |  |  |
| `/api/hostel/academic-years` | GET POST |  |  |  |  |
| `/api/hostel/allotments/import` | POST |  |  |  |  |
| `/api/hostel/allotments` | GET POST |  |  |  |  |
| `/api/hostel/ao/attendance` | GET |  |  |  |  |
| `/api/hostel/ao` | GET |  |  |  |  |
| `/api/hostel/assets/[id]` | PATCH |  |  |  |  |
| `/api/hostel/assets/requests/[id]` | PATCH |  |  |  |  |
| `/api/hostel/assets/requests` | POST |  |  |  |  |
| `/api/hostel/assets` | GET POST |  |  |  |  |
| `/api/hostel/attendance/reset-passkey` | POST |  |  |  |  |
| `/api/hostel/attendance` | GET POST |  |  |  |  |
| `/api/hostel/blocks/[id]` | PATCH |  |  |  |  |
| `/api/hostel/blocks` | GET POST |  |  |  |  |
| `/api/hostel/caretakers/[id]` | PATCH |  |  |  |  |
| `/api/hostel/caretakers/leaves/[id]` | PATCH |  |  |  |  |
| `/api/hostel/caretakers/leaves` | GET POST |  |  |  |  |
| `/api/hostel/caretakers` | GET POST |  |  |  |  |
| `/api/hostel/colleges` | GET |  |  |  |  |
| `/api/hostel/enabled` | GET |  |  |  |  |
| `/api/hostel/incidents/[id]` | PATCH |  |  |  |  |
| `/api/hostel/incidents` | GET POST |  |  |  |  |
| `/api/hostel/issues/[id]` | PATCH |  |  |  |  |
| `/api/hostel/issues` | GET |  |  |  |  |
| `/api/hostel/notices/[id]` | PATCH DELETE |  |  |  |  |
| `/api/hostel/notices` | GET POST |  |  |  |  |
| `/api/hostel/overview` | GET |  |  |  |  |
| `/api/hostel/parse-excel` | POST |  |  |  |  |
| `/api/hostel/rep-meetings/[id]` | PATCH DELETE |  |  |  |  |
| `/api/hostel/rep-meetings` | GET POST |  |  |  |  |
| `/api/hostel/reps` | GET POST DELETE |  |  |  |  |
| `/api/hostel/rooms/[id]` | PATCH |  |  |  |  |
| `/api/hostel/rooms/import` | POST |  |  |  |  |
| `/api/hostel/rooms` | GET POST PATCH DELETE |  |  |  |  |
| `/api/hostel/rules/[id]` | PATCH DELETE |  |  |  |  |
| `/api/hostel/rules` | GET POST |  |  |  |  |
| `/api/hostel/students/[collegeId]/[studentId]` | GET |  |  |  |  |
| `/api/hostel/students` | GET |  |  |  |  |
| `/api/hostel/temp-allocations/[id]` | PATCH DELETE |  |  |  |  |
| `/api/hostel/temp-allocations` | GET POST |  |  |  |  |
| `/api/hostel/wardens/[uid]` | PATCH |  |  |  |  |
| `/api/hostel/wardens` | GET POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `passkeyChallenges` |  |  |  |
| `passkeys` |  |  |  |
| `settings` |  |  |  |
| `students` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/hostel/assets.test.ts` | 2 | 0 | 0 |
| `src/lib/hostel/bulkImport.test.ts` | 3 | 0 | 0 |
| `src/lib/hostel/caretakers.test.ts` | 3 | 0 | 0 |
| `src/lib/hostel/enabled.test.ts` | 3 | 0 | 0 |
| `src/lib/hostel/incidents.test.ts` | 4 | 0 | 0 |
| `src/lib/hostel/portalFeatures.test.ts` | 6 | 0 | 0 |
| `src/lib/hostel/rules.test.ts` | 9 | 0 | 0 |
| `src/lib/hostel/server.test.ts` | 14 | 0 | 0 |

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
