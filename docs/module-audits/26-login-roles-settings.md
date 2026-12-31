# Module 26: Login, Roles & Settings - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Sign-in, accounts, role assignments, credential requests, settings, audit logs

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 33 |
| API routes | 47 |
| Firestore collections used | 29 |
| Test files | 29 |
| Tests passed / failed / skipped | 194 / 0 / 12 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 26% | 68 |
| `GurunadaRao` | 25% | 52 |
| `PujyaNigama26` | 17% | 36 |
| `lakshmi-prasad-1` | 10% | 22 |
| `sreenithyareddi` | 7% | 16 |
| `sivasubbu687-sys` | 7% | 15 |
| `susmithareddy3112` | 4% | 12 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/login`](../../src/app/%28auth%29/login/page.tsx) |  |  |  |  |
| [`/administration/settings`](../../src/app/%28dashboard%29/administration/settings/page.tsx) |  |  |  |  |
| [`/administration/users/[uid]/edit`](../../src/app/%28dashboard%29/administration/users/%5Buid%5D/edit/page.tsx) |  |  |  |  |
| [`/administration/users/new`](../../src/app/%28dashboard%29/administration/users/new/page.tsx) |  |  |  |  |
| [`/administration/users`](../../src/app/%28dashboard%29/administration/users/page.tsx) |  |  |  |  |
| [`/college-office/email-requests/new`](../../src/app/%28dashboard%29/college-office/email-requests/new/page.tsx) |  |  |  |  |
| [`/college-office/email-requests`](../../src/app/%28dashboard%29/college-office/email-requests/page.tsx) |  |  |  |  |
| [`/exam-cell/settings`](../../src/app/%28dashboard%29/exam-cell/settings/page.tsx) |  |  |  |  |
| [`/functional-units/settings`](../../src/app/%28dashboard%29/functional-units/settings/page.tsx) |  |  |  |  |
| [`/hod/settings`](../../src/app/%28dashboard%29/hod/settings/page.tsx) |  |  |  |  |
| [`/management/role-assignments`](../../src/app/%28dashboard%29/management/role-assignments/page.tsx) |  |  |  |  |
| [`/management/users/new`](../../src/app/%28dashboard%29/management/users/new/page.tsx) |  |  |  |  |
| [`/management/users`](../../src/app/%28dashboard%29/management/users/page.tsx) |  |  |  |  |
| [`/pages/[pageId]`](../../src/app/%28dashboard%29/pages/%5BpageId%5D/page.tsx) |  |  |  |  |
| [`/principal/audit-logs`](../../src/app/%28dashboard%29/principal/audit-logs/page.tsx) |  |  |  |  |
| [`/principal/role-assignments`](../../src/app/%28dashboard%29/principal/role-assignments/page.tsx) |  |  |  |  |
| [`/principal/settings`](../../src/app/%28dashboard%29/principal/settings/page.tsx) |  |  |  |  |
| [`/super-admin/audit-logs`](../../src/app/%28dashboard%29/super-admin/audit-logs/page.tsx) |  |  |  |  |
| [`/super-admin/customize`](../../src/app/%28dashboard%29/super-admin/customize/page.tsx) |  |  |  |  |
| [`/super-admin/customize/pages/[id]`](../../src/app/%28dashboard%29/super-admin/customize/pages/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/super-admin/role-assignments`](../../src/app/%28dashboard%29/super-admin/role-assignments/page.tsx) |  |  |  |  |
| [`/super-admin/settings`](../../src/app/%28dashboard%29/super-admin/settings/page.tsx) |  |  |  |  |
| [`/super-admin/users/[uid]/[module]/edit`](../../src/app/%28dashboard%29/super-admin/users/%5Buid%5D/%5Bmodule%5D/edit/page.tsx) |  |  |  |  |
| [`/super-admin/users/[uid]/[module]`](../../src/app/%28dashboard%29/super-admin/users/%5Buid%5D/%5Bmodule%5D/page.tsx) |  |  |  |  |
| [`/super-admin/users/[uid]/edit`](../../src/app/%28dashboard%29/super-admin/users/%5Buid%5D/edit/page.tsx) |  |  |  |  |
| [`/super-admin/users/[uid]`](../../src/app/%28dashboard%29/super-admin/users/%5Buid%5D/page.tsx) |  |  |  |  |
| [`/super-admin/users/new`](../../src/app/%28dashboard%29/super-admin/users/new/page.tsx) |  |  |  |  |
| [`/super-admin/users`](../../src/app/%28dashboard%29/super-admin/users/page.tsx) |  |  |  |  |
| [`/webmaster/credential-requests`](../../src/app/%28dashboard%29/webmaster/credential-requests/page.tsx) |  |  |  |  |
| [`/webmaster/history`](../../src/app/%28dashboard%29/webmaster/history/page.tsx) |  |  |  |  |
| [`/webmaster/requests`](../../src/app/%28dashboard%29/webmaster/requests/page.tsx) |  |  |  |  |
| [`/webmaster/users`](../../src/app/%28dashboard%29/webmaster/users/page.tsx) |  |  |  |  |
| [`/admin/status`](../../src/app/admin/status/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/audit-logs` | GET |  |  |  |  |
| `/api/admin/colleges/features` | GET PUT |  |  |  |  |
| `/api/admin/colleges` | GET POST DELETE PATCH |  |  |  |  |
| `/api/admin/custom-nav/pages/[id]` | GET PUT DELETE |  |  |  |  |
| `/api/admin/custom-nav/pages` | POST |  |  |  |  |
| `/api/admin/custom-nav` | GET PUT |  |  |  |  |
| `/api/admin/locations/[id]` | PATCH DELETE |  |  |  |  |
| `/api/admin/locations` | GET POST |  |  |  |  |
| `/api/admin/settings/nav-visibility` | GET PUT |  |  |  |  |
| `/api/admin/users/[uid]/photo` | PATCH |  |  |  |  |
| `/api/admin/users/[uid]` | GET PATCH DELETE |  |  |  |  |
| `/api/admin/users/me/photo` | PATCH |  |  |  |  |
| `/api/admin/users/me` | GET PATCH |  |  |  |  |
| `/api/admin/users` | GET POST |  |  |  |  |
| `/api/administration/principals` | GET |  |  |  |  |
| `/api/auth/employee-login` | POST |  |  |  |  |
| `/api/auth/forgot-password` | POST |  |  |  |  |
| `/api/auth/resolve-student-login` | POST |  |  |  |  |
| `/api/auth/session-check` | GET |  |  |  |  |
| `/api/auth/session` | POST DELETE |  |  |  |  |
| `/api/college/audit-logs` | GET |  |  |  |  |
| `/api/college/custom-nav/pages/[id]` | GET |  |  |  |  |
| `/api/college/custom-nav` | GET |  |  |  |  |
| `/api/college/email-requests/[id]` | GET PATCH |  |  |  |  |
| `/api/college/email-requests/check-availability` | GET |  |  |  |  |
| `/api/college/email-requests` | GET POST |  |  |  |  |
| `/api/college/parse-excel` | POST |  |  |  |  |
| `/api/college/settings/display-name` | GET PUT |  |  |  |  |
| `/api/college/settings/general` | GET PUT |  |  |  |  |
| `/api/college/settings/late-deduction` | GET PUT |  |  |  |  |
| `/api/college/settings/nav-visibility` | GET |  |  |  |  |
| `/api/college/users/[uid]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/users/me/photo` | PATCH |  |  |  |  |
| `/api/college/users/me` | PATCH |  |  |  |  |
| `/api/college/users` | GET POST |  |  |  |  |
| `/api/college/webmaster/reset-password` | POST |  |  |  |  |
| `/api/location/users/[uid]` | PATCH DELETE |  |  |  |  |
| `/api/location/users/me/photo` | PATCH |  |  |  |  |
| `/api/location/users/me` | GET PATCH |  |  |  |  |
| `/api/location/users` | GET POST |  |  |  |  |
| `/api/pdf/generate` | POST |  |  |  |  |
| `/api/pdf/image-proxy` | GET |  |  |  |  |
| `/api/status/data` | GET |  |  |  |  |
| `/api/status/snapshot` | GET |  |  |  |  |
| `/api/status/unlock` | POST |  |  |  |  |
| `/api/upload/college-logo` | POST |  |  |  |  |
| `/api/upload/document-image` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `customPages` |  |  |  |
| `departments` |  |  |  |
| `emailRequests` |  |  |  |
| `facultyAccountRequests` |  |  |  |
| `facultyMembers` |  |  |  |
| `history` |  |  |  |
| `leaveRequests` |  |  |  |
| `locationDepts` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `otherLeaveGrants` |  |  |  |
| `permissionRequests` |  |  |  |
| `roleSeats` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `studentUsernames` |  |  |  |
| `students` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemAuditLogs` |  |  |  |
| `systemJobs` |  |  |  |
| `systemSettings` |  |  |  |
| `systemStatus` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/admin/colleges/features/route.test.ts` | 8 | 0 | 0 |
| `src/app/api/auth/resolve-student-login/route.test.ts` | 7 | 0 | 0 |
| `src/app/api/auth/session/route.test.ts` | 1 | 0 | 0 |
| `src/app/api/college/settings/display-name/route.displayNameCache.test.ts` | 11 | 0 | 0 |
| `src/app/api/college/settings/display-name/route.test.ts` | 1 | 0 | 0 |
| `src/app/api/pdf/image-proxy/route.test.ts` | 4 | 0 | 0 |
| `src/app/api/upload/college-logo/route.test.ts` | 3 | 0 | 0 |
| `src/lib/auth/adminActor.test.ts` | 2 | 0 | 0 |
| `src/lib/auth/collegeAdminPaths.test.ts` | 7 | 0 | 0 |
| `src/lib/auth/collegeAdminRoles.test.ts` | 10 | 0 | 0 |
| `src/lib/auth/exitedPickers.emulator.test.ts` | 0 | 0 | 5 |
| `src/lib/auth/liveRoles.failClosed.test.ts` | 3 | 0 | 0 |
| `src/lib/auth/officeView.test.ts` | 4 | 0 | 0 |
| `src/lib/auth/readOnlyAccess.test.ts` | 12 | 0 | 0 |
| `src/lib/auth/sessionToken.test.ts` | 3 | 0 | 0 |
| `src/lib/auth/verifySession.test.ts` | 13 | 0 | 0 |
| `src/lib/customNav/applyLayout.test.ts` | 12 | 0 | 0 |
| `src/lib/customNav/builderModel.test.ts` | 11 | 0 | 0 |
| `src/lib/customNav/roles.test.ts` | 4 | 0 | 0 |
| `src/lib/customNav/validate.test.ts` | 6 | 0 | 0 |
| `src/lib/firebase/withAuthUser.test.ts` | 10 | 0 | 0 |
| `src/lib/firestore/employeeIdKeys.test.ts` | 5 | 0 | 0 |
| `src/lib/firestore/employeeIds.test.ts` | 13 | 0 | 0 |
| `src/lib/roles/collegeAdminPowers.test.ts` | 2 | 0 | 0 |
| `src/lib/roles/leadershipPosts.test.ts` | 3 | 0 | 0 |
| `src/lib/roles/seatEligibility.emulator.test.ts` | 0 | 0 | 7 |
| `src/lib/roles/seatEligibility.test.ts` | 4 | 0 | 0 |
| `src/lib/roles/seatRoles.test.ts` | 30 | 0 | 0 |
| `src/store/authStore.readOnly.test.ts` | 5 | 0 | 0 |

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
