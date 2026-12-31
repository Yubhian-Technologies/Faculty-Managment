# API Production Readiness and Database Cost Report

Date: 26/12/2026. Branch: `feat/budget-incharge-and-wip`, including uncommitted changes.

## Summary

**Verdict: not ready to sign off.** Two money / balance routes can apply the same approval twice, the unit test run has 7 failures, and read costs have been measured only on a holiday and a Saturday morning (section 0).

| Item | Result |
|---|---|
| Routes / handlers traced | 908 routes, 1,327 handlers (583 GET, 744 writing) |
| Caller found in app code | 901 routes (872 exact, 29 by pattern), 7 with none |
| P0 (fix before relying on the data) | 2 handlers |
| P1 (fix soon: cost, scale, consistency) | 7 handlers |
| P2 | 1 handler |
| Flagged for review by the scan | 363 handlers |
| No flag | 954 handlers |
| Type check | Source files: no errors (only stale files under `.next/dev`) |
| Unit tests | 6,844 passed, 7 failed, 477 skipped |
| Route guard test | 6 of 6 passed |

Per-handler results: `api-route-readiness-2026-12-26.csv` (same folder).

**Do these first**

1. Fix the two double-apply approvals (section 2).
2. Cache the `late-mark` answer, the largest reader (section 0).
3. Reduce dashboard, publications and timetable reads (section 0).
4. Subscribe to the sign-in token once in `useAuth`.
5. Set `SESSION_SECRET` in production.

## How this was checked

- **Automated:** a script used the TypeScript type checker to follow every route handler into the functions it uses, and recorded queries, loops, caches, writes and transactions.
- **By reading code:** the findings in sections 2 and 3.
- **Not done:** no route was called, no load test was run, the emulator tests did not run (they are among the 477 skipped), and no production data, log or metric was read.

"NO FLAG" means the scan found nothing. It does not mean the handler was reviewed or tested. "REVIEW" is a candidate, not a proven defect. The scan can over-count, because it includes every branch a handler might take.

## 0. Measured from production logs (26/12/2026)

This section replaces the unmeasured ranking in sections 1 and 1A where they differ.

**Source:** `[firestore-reads]` lines and Vercel request counts. **Limits:** the last 24 h cover a holiday (25/12) and a Saturday morning, so this is not a typical working day. The counter can miss an instance's last minute. It has not been compared with Cloud Monitoring.

- 24 h: **7.27 million reads** counted.
- 26/12, 07:30-10:30 IST: **3.90 million reads**.

| Route (07:30-10:30) | Reads | Share | Requests | Reads per request |
|---|---|---|---|---|
| `student-attendance/late-mark` | 491,461 | 12.6% | 2,151 | 228 |
| `student/me/dashboard` | 318,841 | 8.2% | 9,983 | 32 |
| `principal/dashboard` | 298,944 | 7.7% | 124 | 2,411 |
| `publications` | 262,373 | 6.7% | 1,590 | 165 |
| `teaching-assignments` | 240,136 | 6.2% | 1,736 | 138 |
| `attendance/report` | 188,658 | 4.8% | 136 | 1,387 |
| `mid-question-banks` | 186,562 | 4.8% | 1,549 | 120 |
| `student-attendance/today-periods` | 146,421 | 3.8% | 2,584 | 57 |
| `attendance` | 134,152 | 3.4% | 2,909 | 46 |
| `hod/dashboard` | 116,871 | 3.0% | 89 | 1,313 |

By collection over 24 h: `timetableSlots` 18.5%, `users` 8.9%, `studentAttendance` 7.9%, `students` 7.7%, `publications` 6.8%, `leaveRequests` 6.7%.

**Corrections to earlier sections**
- Student Strength is **not** a leading cost in this sample. It was wrong to call it likely the largest.
- The attendance tally item is not the largest cost either. Its production setting is still unconfirmed.

**Found in the logs**
- `POST /api/auth/session`: **45,398 calls in 3 h**. `useAuth()` (`src/hooks/useAuth.ts`) starts its own token listener in every component that calls it, and each listener posts a session. It is only 1.8% of reads, but a large share of function calls. Fix: subscribe once, in one provider.
- Production logs warn that `SESSION_SECRET` is not set, so session cookies are signed with the Firebase Admin private key. Set a separate secret. Setting it signs everyone out once.

**Fix order by measured reads**
1. `late-mark`: it recomputes each past day (timetable, adjustments, leave, sessions) on each call. Cache the answer per faculty for a few minutes and expire it on submit.
2. Principal and HOD dashboards: share the insight cache and narrow its queries.
3. `publications`: the college-wide view reads the whole collection. Page it or cache it.
4. `teaching-assignments`, `mid-question-banks`, `attendance/report`: reduce repeated timetable, assignment and history reads.
5. `useAuth` listener.

## 1. Why reads are high

The team's notes record a rise from about 3 million to about 17 million reads a day, peaking in school hours and driven by users rather than scheduled jobs. The order below is my judgement from the code. **None of it is measured**, so no saving figures are given.

| # | Cause | Where | Fix |
|---|---|---|---|
| 1 | With the attendance tally off (the default), student attendance views read the semester's sessions of whole departments. The cache is per server instance. | `src/lib/studentAttendance/history.ts`, `dayTally.ts` | Set `ATTENDANCE_TALLY=on`. The tally was backfilled by 22/12/2026. The production setting is not visible from the repository. |
| 2 | The login check costs 4 reads per user per server instance every 20 s. The `users` document is read twice, and students are checked for leave role handovers. | `src/lib/auth/liveRoles.ts`, `src/lib/roles/collegeAdminPowers.ts` | Pass the already read user document on. Skip handover and admin checks for students. Gives 2 reads for students, 3 for faculty. |
| 3 | Principal dashboard insights read every approved leave ever, every Mid marks sheet and a week of sessions. The 10-minute cache is per instance and per filter. | `src/lib/dashboard/principalDashboardServer.ts` `computeInsights` | Add `toDate >=` to the leave query. Use the shared cache (`sharedCached`). |
| 4 | When a course year has no timing of its own, every call reads all courses and all departments, uncached. The function is referenced about 50 times. | `src/lib/college/semester.ts` `loadEffectiveTiming` | Use `cachedCollectionDocs`. |
| 5 | `departments` is read whole at many sites (the scan found over 100), `courses` and `sections` at about 20 each. Only some use a cache. | across `src/lib` and `src/app/api` | One shared, tag-expired reader for these three collections. |
| 6 | The fee dashboard reads all fee payments of all years. | `src/lib/fees/dashboardServer.ts` | Filter by academic year. Keep stored totals. |
| 7 | One unit-staff attendance report branch reads a department's whole attendance history. A fallback reads the whole `attendanceRecords` collection. Both grow every working day. | `src/app/api/college/attendance/report/route.ts` lines 204-207 | Filter by `dateKey`. Run the date-key backfill for every college. |
| 8 | Seat booking: each instance rereads all booked seats and holds every 2 s while students poll every 4 s. A 500-seat show could reach about 15,000 reads a minute per instance. It matters only during sales. | `src/lib/theatre/server.ts` `seatMapData` | Keep one seat-map document per show. |

Already handled and not worth reworking: notification listeners are paused, and section counts, Student Strength rows, faculty slot lists and the substitution pool are shared between instances.

## 1A. Screens that reread the same records

Found by reading the code. Read counts are not measured.

| Screen | What is reread | Why | Fix |
|---|---|---|---|
| Students > Student Strength (HOD, Principal / VP, College Office) | **Every student**, plus all departments, courses and sections | The page calls `student-strength?fresh=1` on each open, and again on returning to the tab after 30 s. `fresh` skips the stored copy. Switching tabs and back reopens it. An HOD also reads every student, then filters. The team's note puts one scan at about 5,000 documents. | Use the stored copy on open and on focus. Keep `fresh=1` for a manual refresh only. `components/students/StudentStrengthDashboard.tsx:48` |
| Any screen that loads Sections | All courses and all departments, **once per course year** that has no timing of its own | `GET /api/college/sections` calls `loadEffectiveTiming` for each course year in parallel, and each call reads both collections again. It also reads departments at other points in the same request. | Load courses and departments once and pass them in. `app/api/college/sections/route.ts:304` |
| Day Report (HOD, Principal) | Departments, faculty, sections and courses, several times in one request | Each helper loads its own copy. | Load once per request and pass to the helpers. |
| Students list, overview and search | The whole matching roster | Kept 30 s (list) to 5 minutes (college-wide overview), so it is read again after that. | Lengthen with expiry on student changes, as section counts already do. |

Student Strength reads heavily each time, but the production sample in section 0 shows it is opened too rarely to be a leading cost.

`page-repeated-reads-2026-12-26.csv` lists, for each page, the collections read by two or more of its APIs. It includes calls made only by tabs and dialogs, so it shows what a page **can** reread, not what loads on opening.

## 2. Data consistency

| Priority | Route | Problem | Fix |
|---|---|---|---|
| P0 | `PATCH /api/location/leave/[id]` | No check of the current status. A second approval (retry, two tabs, two approvers) takes another day from the balance. The balance update is a separate read then write. It also always deducts 1, whatever the leave length. | One transaction: require a pending status, then update request and balance together. Confirm the 1-day rule. |
| P0 | `PATCH /api/college/finance-expense-requests/[id]` | No check of the current status. Approving again adds the amount to `utilizedAmount` again. Two approvals at once can also overspend the budget. | One transaction with a status precondition. |
| P1 | `PATCH /api/college/finance-budget-requests/[id]` | An approved request can later be rejected, or approved again. | Status precondition in a transaction. |
| P1 | `DELETE /api/college/faculty/[id]` | Faculty record, user profile and system user are deleted one after another. A failure part way leaves a login behind. | One batch, then the Auth account. |
| P2 | `PATCH /api/leave/permissions/[id]` | Status is checked, but check and write are separate, so two decisions can both pass. | Transaction or `lastUpdateTime` precondition. |

The scan also lists 172 writing handlers with two or more separate direct writes and no transaction or batch (79 when audit and notification writes are left out), and 148 with a write inside a loop. Many are harmless. Review the money, leave, payroll and account ones first.

Fee receipt numbers come from one counter document per college (`src/lib/fees/server.ts`). This is consistent, but it can slow down under many payments at once.

## 3. Readiness checks

| Check | Result |
|---|---|
| Access guard | The route guard test passes. The scan's unguarded list is the public, login and status routes. |
| Query bounds | 71 GET handlers can read a whole collection that grows. 560 of 583 GETs use `limit` somewhere, often only for lookups. 19 use cursor paging. |
| Loops | 223 GET handlers have a read inside a loop. This is mostly a speed and timeout risk. |
| Server cache | 475 of 583 GETs use no server cache. Not all need one. Most caches are per instance, so each new instance reads again. |
| Error messages | At least 26 handlers return an error's own message to the browser. Check that each is a message written for users. |
| Rate limits | The limiter is in memory and per instance. `GET /api/public/faculty-public`, `fee-pay` and `careers` have none and are open to anyone. |
| Indexes | 142 composite indexes. 4 are collection-group indexes on `studentAttendance`, and no such query was found in code. Remove only after checking the console. |

**Test failures**

- `facultySlotsWriters.inventory.test.ts`: `src/app/api/leave/applications/[id]/report/route.ts` uses `timetableSlots` and is not classified. If it writes slots, it must call `expireFacultySlots`, otherwise timetables can show old data.
- `uiRules.test.ts`: 6 component files break DESIGN.md rules (dashboard and HOD students screens).
- A first run also failed `readCost.test.ts` and `importTemplates.inventory.test.ts`. Both passed on the second run, which suggests timeouts.

**Routes with no caller found** (confirm before removing, since a URL can be built at run time): `/api/admin/settings/whatsapp`, `/api/admin/settings/whatsapp/sports`, `/api/administration/colleges/[collegeId]/departments`, `/api/administration/colleges/[collegeId]/departments/[deptId]/faculty`, `/api/email/send`, `/api/location/functional-units/[unitId]`, `/api/location/functional-units/people`.

## 4. The earlier audit (17/12/2026)

`DATABASE_PERFORMANCE_AUDIT.md` is partly out of date. It counts 822 routes (now 908) and 85 composite indexes (now 142). Its points on the attendance tally, report scans, faculty completion loops, fee dashboard and receipt counter still match the code.

## 5. Giving access to measure real usage

In order of least access needed.

**A. Read counter, no access needed (best first step).** Set `FIRESTORE_READ_LOG=1` in Vercel and redeploy. Each instance logs `[firestore-reads]` lines naming reads per route and per collection. After a school day, export the lines and share the file. They hold route names, collection names and counts only. Vercel keeps runtime logs briefly on many plans, so export the same day or use a log drain. The notes mention `work/analyze-firestore-collections.py`, which is not in this repository.

**B. Firestore Query insights, no access needed.** Google Cloud console > Firestore > your database > Query insights. It ranks queries by total billable reads. Screenshots are enough.

**C. Read-only metrics and logs from this computer.** `gcloud` is installed and not signed in. Run `gcloud auth login`, then `gcloud config set project <project-id>`. For a separate limited identity, grant only:

| Role | Gives |
|---|---|
| `roles/monitoring.viewer` | Hourly document read, write and delete counts |
| `roles/logging.viewer` | Cloud logs |

Viewing Query insights needs `roles/datastore.viewer`, which can also read the data itself, including student records. Prefer doing B yourself.

**D. Data Access audit logs.** They record individual reads, but log volume and cost are high at this read level. Use only for a short window, if A to C leave a gap.

Do not paste service account keys into a chat or commit them. The Firebase CLI here is already signed in; it was not used to read anything.
