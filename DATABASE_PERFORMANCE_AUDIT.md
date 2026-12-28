# Database Performance & Architecture Audit Report

**Project:** Faculty & Campus Management System (`fms-app` / Vishnu People)  
**Audit Date:** 2026-12-17  
**Branch / Head Evaluated:** `susmitha` merged with latest `origin/main` (`8aaf2e9b`, merge commit `0b0b0cd8`)  
**Primary Database Engine:** Google Cloud Firestore (Native Mode) — `firebase-admin` (`v14.0.0`) & `firebase` Client SDK (`v12.14.0`)  
**Application Runtime:** Next.js `16.4.6` (App Router, `822` API routes) deployed on Vercel + Firebase Cloud Functions (`nodejs22`)

> **Important Scope & Telemetry Notice**  
> This audit is strictly evidence-based from static and architectural inspection of the `3,362` production TypeScript/TSX files (`3,994` total including tests), `firestore.indexes.json`, `firestore.rules`, `firebase.json`, `next.config.ts`, and `functions/src/index.ts`. No production telemetry (Firebase Console read/write graphs, `[firestore-reads]` log aggregates, Vercel runtime logs, Cloud Firestore profiler output, or billing exports) was supplied in this workspace. Consequently, **current production QPS, P50/P95/P99 latency, cache hit rates, and collection cardinalities are explicitly marked as unverified metrics requiring measurement**, and **no source code or database configuration was modified** during this audit.

---

## 1. Executive Summary

The application operates as a **multi-tenant, multi-college SaaS institutional ERP** backed exclusively by **Google Cloud Firestore** (`colleges/{collegeId}/...`, `locations/{locationId}/...`, global registries, and `systemUsers`). There are **zero relational (SQL/PostgreSQL/MySQL), MongoDB, or external Redis/KV stores** in the repository.

### Key Architectural Strengths Already Present
- **Server-first API gateway**: Client-side Firestore writes are completely disabled (`firestore.rules` blocks browser writes), and live `onSnapshot` notification listeners (`src/lib/notifications/liveFeed.ts`) as well as the 15-minute `attendance-not-posted` sweep (`src/app/api/cron/attendance-not-posted/route.ts`) have already been paused to curb read/invocation burn.
- **Targeted cost-control primitives**: Pre-aggregated monthly student attendance tallies (`src/lib/studentAttendance/dayTally.ts`), a consolidated student dashboard (`src/lib/dashboard/studentDashboardServer.ts` + `GET /api/college/student/me/dashboard`), a custom route/collection read profiler (`src/lib/firebase/readCounter.ts`), and `count()` aggregations (`32` call sites) exist.

### Critical Findings & Cost/Latency Risks
1. **Live Attendance Scan Fallback (`ATTENDANCE_TALLY=off` default)**: In `src/lib/studentAttendance/dayTally.ts:27-30`, `tallyMode()` defaults to `"off"` unless `ATTENDANCE_TALLY=on` is set in production environment variables. When `"off"`, student attendance views scan entire department `studentAttendance` collections (multi-thousand document reads per miss).
2. **Low Field Projection & Cursor Pagination Adoption**: Across `3,362` production source files, there are **`6,034` `.get()` calls** vs only **`132` `.select()` field projections (`~2.2%`)** and **`8` `.startAfter()` cursor usages** (`1` `.offset()` usage remains in `src/lib/students/panelPagedList.ts:117`). Large arrays (`faceEmbedding` 128-float vectors, `entries[]` attendance rosters, `history[]` logs) are repeatedly transferred over the network.
3. **Unbounded Full-Collection Scans & N+1 Loops on Administrative Views**:
   - `src/app/api/college/faculty-attendance-completion/route.ts:353-387` scans all `facultyMembers` and executes nested per-faculty × per-date × per-period Firestore reads (`N+1`).
   - `src/lib/dashboard/hodDashboardServer.ts:160,199-220` runs `getFacultyPeriodsForDate()` across chunks of `24` faculty members on every dashboard cache miss.
   - `src/app/api/college/attendance/report/route.ts:138-142,342-345` falls back to scanning the **entire `attendanceRecords` collection** when `dateKey` is unbackfilled or on scoped non-dateKey queries (`department == unitLabel`).
   - `src/lib/fees/dashboardServer.ts:26-33` loads all academic-year `studentFees`, `feeReceipts`, **all `payments` where `purpose.kind == "FEE"` (unfiltered by year)**, and all `PENDING` concessions, filtering HOD/Class-Incharge subsets afterward in memory.
4. **Sequential Transaction Bottleneck on Fee Receipts (`P0` Contention Risk)**: `reserveReceiptNo` (`src/lib/fees/server.ts:59-64`) reads and updates a single singleton document (`colleges/{c}/paymentSettings/receiptCounter`) inside `runTransaction` on every cash or online fee receipt. Under peak semester fee-deadline concurrency (>1 receipt/sec per college), Firestore optimistic concurrency retries and aborts will spike.
5. **Process-Local Caching on Stateless Serverless Lambdas**: All `40` `cachedValue()` sites (`src/lib/firestore/sharedReads.ts`), `liveRoles.ts` (`20s` TTL), `hodDashboardServer.ts`, and `studentDashboardServer.ts` use process-local `Map` instances (`map.clear()` on overflow) with **no distributed cache (Redis/KV)**, causing cold starts, cross-lambda cache misses, and stampede risk on cache clear.
6. **Redundant `COLLECTION_GROUP` Composite Indexes**: `firestore.indexes.json` defines **`85` composite indexes** (`students`: 8, `sections`: 7, `meetings`: 9, `studentAttendance`: 7), including **4 `COLLECTION_GROUP` indexes on `studentAttendance`** despite **`0` `collectionGroup("studentAttendance")` queries in the entire codebase**.

---

## 2. Project Architecture Overview

```mermaid
flowchart TB
    Browser["Next.js 16 Client (React 19 + TanStack Query + Zustand)"]
    ClientFS["Direct Client Firestore SDK<br/>(firebase/firestore: users.ts, PersonalDetailsView)"]
    API["Next.js App Router APIs<br/>(822 route handlers on Vercel)"]
    Auth["Session Cookie + liveRoles.ts<br/>(20s per-instance Map)"]
    Cache["In-Memory Maps<br/>(sharedReads.ts / cachedValue / tallyCache)"]
    AdminSDK["Firebase Admin SDK<br/>(firebase-admin/firestore + readCounter.ts)"]
    Crons["Firebase Cloud Functions v2 (9 Schedulers)<br/>(5m / 15m / 1h / daily -> POST /api/cron/*)"]
    Firestore["Cloud Firestore (Native Mode)<br/>85 composite indexes · 6 field overrides"]

    Browser -->|"HTTPS JSON (staleTime 2m-15m)"| API
    Browser -->|"onSnapshot paused; 1x getDoc on login/profile"| ClientFS
    API --> Auth
    Auth -->|"TTL miss"| AdminSDK
    API --> Cache
    Cache -->|"TTL miss"| AdminSDK
    Crons -->|"Bearer CRON_SECRET"| API
    AdminSDK --> Firestore
    ClientFS --> Firestore
```

### Codebase Footprint (Verified Metrics)
| Dimension | Observed Count | Source |
|---|---:|---|
| Total TS/TSX files (`src/`, `functions/src/`) | 3,994 | Static workspace scan |
| Production TS/TSX files (excluding tests/`test-support`) | 3,362 | Static workspace scan |
| Next.js API Route Handlers (`route.ts`) | 822 | `src/app/api/**` |
| Scheduled Cloud Functions (triggers) | 7 (calling 9 `/api/cron/*` routes) | `functions/src/index.ts`, `src/app/api/cron/*` |
| Firestore `.get()` calls (prod) | 6,034 | Static scan |
| Firestore `.select()` field projections (prod) | 132 | Static scan |
| Firestore `.limit()` bounds (prod) | 276 | Static scan |
| Firestore `db.getAll()` batch point lookups (prod) | 161 | Static scan |
| Firestore `.count()` aggregations (prod) | 32 | Static scan |
| Firestore `runTransaction()` blocks (prod) | 187 | Static scan |
| Firestore `db.batch()` writers (prod) | 127 | Static scan |
| Firestore `.startAfter()` cursor pagination sites (prod) | 8 | Static scan |
| Firestore `.offset()` skip pagination sites (prod) | 1 | `src/lib/students/panelPagedList.ts:117` |
| Active client `onSnapshot()` listeners (prod) | 0 | Disabled in `src/lib/notifications/liveFeed.ts` |

---

## 3. Database Technology Assessment

- **Primary Operational Store**: Google Cloud Firestore (Document / NoSQL, Native mode), configured via `firebase.json` and accessed through `firebase-admin/firestore` (`src/lib/firebase/admin.ts`) on the server and `firebase/firestore` (`src/lib/firebase/client.ts`) on the browser.
- **Secondary Firebase Services**: Firebase Authentication (`getAdminAuth()`) for custom claims/tokens and Cloud Storage (`getAdminStorage()`) for PDFs, proofs, photos, and face models (`public/models/`).
- **Caching Layer**: **None (external)** — only ephemeral per-process JavaScript `Map` instances (`src/lib/firestore/sharedReads.ts`, `src/lib/auth/liveRoles.ts`, `src/lib/studentAttendance/history.ts`, `src/lib/dashboard/hodDashboardServer.ts`).
- **ORM / Query Builder**: Native Firestore SDK queries wrapped in domain-specific repository/helper modules (`src/lib/*`), plus a unified approvals engine (`src/lib/approvals/firestoreStore.ts`) and batched `where("...", "in", chunk)` helper (`src/lib/firestore/inQuery.ts`).
- **Analytical Gaps**: Notice concepts such as SQL `JOIN`, `EXPLAIN ANALYZE`, `WAL`, `VACUUM`, buffer pool, and B-tree/GIN/BRIN indexes do not apply directly to Firestore. Instead, Firestore performance and billing are governed by:
  1. **Returned document count & empty-query floor** (`1` read minimum per query; `1` index read per `1,000` scanned index entries for `count()`).
  2. **Index fan-out on writes** (every ascending/descending/array-contains field override & composite index entry is updated synchronously on write).
  3. **Document size limits (1 MiB max)** and **1 write/sec sustained contention limit** per hot document.
  4. **Serverless round-trip serialization** across Vercel cold starts and `in` chunking (`IN_LIMIT = 30`).

---

## 4. Database Access Pattern Analysis

### Major Read Workflows
1. **Authentication & Role Seat Gate (`verifySession.ts` + `liveRoles.ts`)**: Every protected API route invokes `requireRole()` / `requireCollegeMember()`, which verifies the `fms-session` HMAC cookie and calls `resolveHeldRoles()` + `resolveRealRole()`. With `TTL_MS = 20_000` per Lambda instance, `colleges/{c}/users/{uid}` (plus `roleDelegations` and optionally `facultyMembers` / `students` exited/detained lookups) is re-read whenever a request lands on a fresh instance or after 20s.
2. **Role Dashboards**:
   - **Student Dashboard** (`GET /api/college/student/me/dashboard`, `studentDashboardServer.ts`): Consolidated from 9 endpoints into 1 aggregated endpoint with section/college caches and `.select()` projections (`~280k–380k` projected reads/day across 5,500 students × 5 opens/day **if `ATTENDANCE_TALLY=on`**, vs **`10M–15M+` reads/day** if `off`).
   - **HOD & Principal Dashboards** (`hodDashboardServer.ts`): `todayCache` (`60s`) caches `computeDay`, which loads all scoped sections, faculty roster, `sessionsOfDay`, `approvedLeaveForDay`, and iterates over chunks of 24 faculty via `getFacultyPeriodsForDate`.
   - **Fee Dashboard** (`src/lib/fees/dashboardServer.ts`): Scans all accounts/receipts for the selected academic year plus all `FEE` payments across all years.
3. **Attendance Marking & Reports**:
   - Faculty submit/update `studentAttendance/{assignmentId}_{date}_{periodNumber}` inside `runTransaction`, atomically updating up to `~70` `studentAttendanceTally/{studentId}_{YYYY-MM}` docs via `FieldValue.increment` (`applyTallyDeltaInTx`) when `ATTENDANCE_TALLY !== "off"`.
   - Faculty completion & HOD/Principal daily reports (`attendance/report`, `faculty-attendance-completion`) execute high-fan-out scans when date-key markers are unset or multi-day ranges are requested.

### Major Write & Cron Workflows
- **Scheduled Sweeps (`functions/src/index.ts`)**:
  - `sportsReminderSweep` (**every 5 min**), `permissionEscalationSweep` (**15 min**), `paymentStatusSweep` (**15 min**), `whatsappSweep` (**15 min**), `attendanceNotPostedSweep` (**15 min, currently paused**), `odProofReminderSweep` (**1h**), `semesterCloseSweep` (**daily 01:00 IST**), `counsellingSyncSweep` (**daily 02:00 IST**), plus `/api/cron/attendance-tally`.
- **Direct Client SDK Reads**: `src/lib/firestore/users.ts` (`getUserById`), `src/lib/utils/index.ts`, `src/components/faculty/FacultyProfileHub.tsx`, `src/components/shared/PersonalDetailsView.tsx`, and `src/app/(dashboard)/leave/adjustments/page.tsx` still import `firebase/firestore` client-side; `onSnapshot` listeners (`liveFeed.ts`) are disabled (`0` active).

---

## 5. Query Performance Audit

### Q-01 — Full Collection Scans & Legacy Fallback on `attendanceRecords` (Verified — P0/P1)
- **File Location**: `src/app/api/college/attendance/report/route.ts:138-142, 341-348`
- **Query / Operation**:
  ```ts
  const recordsSnap = !officeAllStaff
    ? await collegeRef.collection("attendanceRecords").where("department", "==", unitLabel).get()
    : (await attendanceDateKeysReady(collegeRef))
      ? await collegeRef.collection("attendanceRecords").where("dateKey", "==", docSuffix).get()
      : await collegeRef.collection("attendanceRecords").get();
  ```
- **Root Cause**: (1) Single-unit staff calls (`!officeAllStaff`) filter only by `department`, pulling **all historical attendance records** for every date ever recorded instead of filtering by `dateKey == docSuffix`. (2) If `dateKeysReady` is false (backfill script not run on a college), `officeAllStaff` / main roster falls back to `.collection("attendanceRecords").get()` scanning every faculty check-in document across years.
- **Performance Impact**: Linearly grows `O(faculty × working_days)` — after 1–2 years (e.g., `300 staff × 500 days = 150,000` documents), a single daily report open risks hitting Vercel timeouts and huge Firestore read spikes.
- **Recommended Optimization**: Always filter by `dateKey == docSuffix` (and `department == unitLabel` when scoped), or enforce a bounded timestamp range `[start, end)` using existing index `(department:ASC, date:DESC)` rather than unbounded `.get()`.

### Q-02 — N+1 Nested Firestore Reads in Faculty Attendance Completion & HOD Dashboard (Verified — P1)
- **File Locations**:
  - `src/app/api/college/faculty-attendance-completion/route.ts:353-387`
  - `src/lib/dashboard/hodDashboardServer.ts:199-220`
  - `src/lib/timetable/currentPeriod.ts:77-95, 169-240`
- **Query / Operation**:
  ```ts
  for (const d of dates) {
    const slots = await getFacultyPeriodsForDate(db, session.collegeId, f.id, d, timingCache);
    const snaps = await Promise.all(
      slots.map((p) => collegeRef.collection("studentAttendance").doc(`${p.slot.assignmentId}_${d}_${p.slot.periodNumber}`).get())
    );
  }
  ```
- **Root Cause**: Loads all `facultyMembers`, then loops over each faculty member × date calling `getFacultyPeriodsForDate` (which executes per-faculty `timetableSlots` queries, `substituteDay`, `classAdjustmentLegsOn`, `sectionsOffOn`, and `postingExtraMinutes`) AND fires per-period individual `.doc(...).get()` reads instead of batching all `timetableSlots`, `studentAttendance` for the date range, and substitutions once per department/college.
- **Performance Impact**: For `250` faculty over a `6`-day week (`4` periods/day), this triggers **thousands of Firestore round-trips and ~6,000+ document reads per report load**.
- **Recommended Optimization**: Load `timetableSlots` (`where("day", "in", ...)` or whole section/college slots once), `sessionsOfDay` (`where("status", "==", "SUBMITTED").where("date", ">=", from).where("date", "<=", to)`), and `substitutions` (`getActiveSubstitutionsForDates`) **once in bulk**, then join by `facultyId`/`slotId` in memory.

### Q-03 — Live Department Scan Fallback When `ATTENDANCE_TALLY` Is Unset (Verified — P0)
- **File Locations**: `src/lib/studentAttendance/dayTally.ts:27-30`, `src/lib/studentAttendance/history.ts:104-126, 300-348`
- **Query / Operation**: `loadSessionsInRange(db, collegeId, depts, range)` queries `studentAttendance` for the entire department over the semester (`where("department", "in", depts).where("status", "==", "SUBMITTED")`).
- **Root Cause**: `tallyMode()` defaults to `"off"` when `process.env.ATTENDANCE_TALLY` is not `"on"`. While `getDepartmentTallies` caches `3` minutes in memory per Lambda, misses across multiple Lambdas/departments scan **3,000–12,000+ `studentAttendance` documents per miss** (each embedding `60–120` student entry objects).
- **Performance Impact**: Across `5,500` students opening dashboards/attendance views daily, toggling `ATTENDANCE_TALLY=off` vs `"on"` shifts attendance read volume by **~20x–30x** (`~10M–15M` reads/day vs `~137k` reads/day).
- **Recommended Optimization**: Ensure `ATTENDANCE_TALLY=on` is enabled in production after verifying `cron/attendance-tally` backfill (`tallyReadyFrom`), and ensure every student-facing endpoint uses `effectiveTo = min(to, today)` (already applied in `studentDashboardServer.ts` and `student/me/attendance/route.ts`).

### Q-04 — Unfiltered `payments` & Full-Collection Reads in Fee Dashboard (Verified — P1)
- **File Location**: `src/lib/fees/dashboardServer.ts:26-33`
- **Query / Operation**:
  ```ts
  refs.college.collection("payments").where("purpose.kind", "==", "FEE").get(),
  refs.concessionRequests.where("status", "==", "PENDING").get(),
  ```
- **Root Cause**: `payments` has **no `academicYear` filter** (reads every online fee payment ever initiated across all historical academic years, then filters `p.purpose.academicYear === q.academicYear` at line 54!). Furthermore, HOD and Class-Incharge scoped fee dashboards read **whole-college accounts and receipts** and filter them in Node memory via `opts.accept`.
- **Performance Impact**: Multi-year growth causes unbounded `payments` and `feeReceipts` scans; transfer payload includes full student fee `history[]` arrays (`.select()` is not used).
- **Recommended Optimization**: Add `academicYear` (or `purpose.academicYear`) equality filter + composite index `(purpose.kind, purpose.academicYear)` on `payments`, apply `.select()` omitting `history[]` on dashboard summaries, and push `department`/`section` filters into Firestore queries for HOD/Class-Incharge roles.

### Q-05 — Missing `.select()` Field Projections (`97.8%` Unprojected Reads) (Verified — P1)
- **File Locations**: Across `6,034` `.get()` calls vs `132` `.select()` calls; notably `facultyMembers.get()` in `faculty-lookup/route.ts:26`, `hodDashboardServer.ts:160`, `crt/route.ts:53`, `payroll/server.ts:112`, `users.get()` in `circular/service.ts:150`, `role-seats/route.ts:33`, `attendance/import/route.ts:107`.
- **Root Cause**: Documents in `users` and `facultyMembers` store large nested objects, qualifications, experience arrays, and `faceEmbedding` vectors (`128` floats), while lookup/dropdown callers frequently only read `id`, `name`, `department`, `employeeId`, or `status`.
- **Performance Impact**: Inflated memory usage in Node/Vercel (`2-core, 8 GB` / Serverless RAM limits), slower JSON parsing, and higher Firestore egress bandwidth.
- **Recommended Optimization**: Apply `.select(...)` on all directory/roster/dropdown queries (e.g., `.select("name", "employeeId", "department", "status", "userUid")`).

### Q-06 — `OFFSET`-Equivalent `.offset(skip)` & Lack of Cursor Pagination (Verified — P2)
- **File Locations**:
  - `src/lib/students/panelPagedList.ts:117` (`q = q.offset(skip)`)
  - `src/lib/fees/importServer.ts:17`, `src/lib/hostel/bulkImport.ts:239`, `src/lib/students/rollMappingResolve.ts:33` (full `students.get()`)
- **Root Cause**: Firestore charges **1 document read for every document skipped by `.offset(skip)`**, and page-number jumps across multiple section query streams recompute `count()` aggregations and skip offsets. Elsewhere, most admin lists lack `.startAfter()` (`only 8` occurrences repo-wide).
- **Performance Impact**: Deep page access (`page=20`) incurs `O(page × pageSize)` billed reads; full `students.get()` scans (`5,500+` docs) spike latency and memory on imports/resolutions.
- **Recommended Optimization**: Pass opaque `startAfter` cursors (`streamKey|docId`) consistently in `panelPagedList.ts` and avoid `offset(skip)` for deep pages; use `.select("rollNumber", "name", "department", "section", "year")` in bulk import resolvers.

### Q-07 — `management/stats` & `admin/dashboard-stats` Per-College Fan-Out (Verified — P2)
- **File Locations**: `src/app/api/admin/dashboard-stats/route.ts:26-63`, `src/app/api/management/stats/route.ts:18-20`
- **Root Cause**: `admin/dashboard-stats` lists all `colleges` and `locations` and runs `3` `count()` queries per college + `1` per location + `3` global `systemUsers` counts **without server-side caching**. `management/stats` runs global `collectionGroup("departments").count()`, `collectionGroup("facultyMembers").count()`, and `collectionGroup("users").count()`.
- **Recommended Optimization**: Cache Super Admin & Management aggregate stats in `cachedValue` (`5–10m` TTL) so repeated dashboard refreshes do not re-trigger multi-collection index scans.

---

## 6. Index Optimization Audit

`firestore.indexes.json` currently contains **`85` composite indexes** across `30` collection names and **`6` single-field overrides** (`ttl: false` with `COLLECTION` + `COLLECTION_GROUP` scopes for `facultyMembers.employeeId`, `supportingStaff.employeeId`, `users.employeeId`, `students.rollNumberUpper`, `leaveRequests.status`, `budgetRequests.status`).

### A. Verified Unused / Redundant `COLLECTION_GROUP` Indexes
| Collection | Index Definition | Observed Codebase Usage | Recommendation |
|---|---|---|---|
| `studentAttendance` | `[COLLECTION_GROUP] (status, sectionId, date)` | **0** `collectionGroup("studentAttendance")` queries in repo | **Remove**; identical `[COLLECTION]` index exists |
| `studentAttendance` | `[COLLECTION_GROUP] (status, facultyId, date)` | **0** `collectionGroup("studentAttendance")` queries in repo | **Remove**; identical `[COLLECTION]` index exists |
| `studentAttendance` | `[COLLECTION_GROUP] (status, subjectId, date)` | **0** `collectionGroup("studentAttendance")` queries in repo | **Verify & Remove** (or convert to `COLLECTION` only if queried by subject) |
| `studentAttendance` | `[COLLECTION_GROUP] (status, department, date)` | **0** `collectionGroup("studentAttendance")` queries in repo | **Remove**; identical `[COLLECTION]` index exists |

*Why it matters*: `studentAttendance` is one of the highest-write collections in the system (every class period of every section every day). Every extra `COLLECTION_GROUP` index doubles index write amplification and global index storage across tenants.

### B. Subset / Potentially Consolidatable Composite Indexes
Notice Firestore cannot satisfy `orderBy("date", "DESC")` from a filter-only prefix without matching trailing order, **except** when a prefix equality filter matches a super-index, or two indexes differ only on low-cardinality fields:
- `sections` (`7` indexes): `(department, year)` + `(department, courseId, year)`; `(secondaryDepartments[], year)` + `(secondaryDepartments[], courseId, year)`; `(facultyInchargeUid, year)` + `(facultyInchargeUid, courseId, year)`. If `courseId` is always optional, review query telemetry (`FIRESTORE_READ_LOG=1`) before pruning; keep only pairs actually queried.
- `meetings` (`9` indexes): `(hodUid, date:DESC)` vs `(hodUid, status, date:DESC)`, `(participantUids[], date:DESC)` vs `(participantUids[], status, date:DESC)`, `(departmentId, date:DESC)` vs `(departmentId, status, date:DESC)`. Required only when queries filter both with and without `status`.
- `students` (`8` indexes): Heavy write amplification on student creation, promotion, and section transfers (`department`, `secondaryDepartment`, `courseId`, `section`, `year`, `rollNumber`).

### C. Missing / High-Impact Candidate Indexes
1. `attendanceRecords`: Ensure `(department:ASC, dateKey:ASC)` or always combine `dateKey ==` (relying on `dateKey` single-field index with in-memory unit filter or composite `(department:ASC, dateKey:ASC)` for `attendance/report/route.ts` line 139!).
2. `payments` (Fees): `(purpose.kind:ASC, purpose.academicYear:ASC)` to stop `dashboardServer.ts:29` from scanning all historical years' payments.
3. `approvalRequests` (Student Permissions Pool): `(kind:ASC, status:ASC)` or verify `pendingPermissionsPool` query `(kind == ..., status == "PENDING")` relies cleanly on existing single-field intersection vs composite `(kind:ASC, status:ASC, createdAt:DESC)` if ordered. (Single-field merge-join works for equality-only `where`, though a composite `(kind, status)` avoids zig-zag merge failures on large collections.)

---

## 7. Schema & Data Modeling Assessment

### Strengths
- **Tenant Isolation by Path**: `colleges/{collegeId}/...` and `locations/{locationId}/...` cleanly isolate institutional data without cross-tenant collection scans for normal workflows.
- **Idempotent Deterministic Keys**:
  - `studentUsernames/{normalizedRoll}` (`rollIdentity.ts`) enforces global roll uniqueness atomically on document ID without scanning all colleges.
  - `studentAttendance/{assignmentId}_{date}_{periodNumber}` prevents duplicate sessions per period.
  - `studentAttendanceTally/{studentId}_{YYYY-MM}` (`dayTally.ts`) shards student tallies by month (`sections -> date -> subjectId -> {h, a}`), bounding document growth cleanly (~30 days/doc).
- **Split Identity / Roster Patterns**: `studentRecord` vs `roleSeats` vs `departmentHistory`.

### Structural Scalability Risks
1. **Embedded Roster Arrays in `studentAttendance` (`entries[]`) & `midMarksSheets` (`entries[]`)**:
   - Every period session embeds `[ { studentId, rollNumber, name, status } ]` (`~60–120` elements). While great for 1-read period rendering, **any query reading 100+ sessions transfers redundant `name` and `rollNumber` strings repeatedly**, and a combined lecture/auditorium class >1,500 students would approach Firestore's **1 MiB document limit** or slow down `entries.map()` hot loops.
2. **Dynamic Map Keys in `studentAttendanceTally` (`sections.{sectionKey}.{date}.{subjectId}`)**:
   - Month-sharded documents keep size safe (~5–20 KB/month), **but** because `FieldValue.increment` uses dotted paths (`sections.${section}.${date}.${subject}`), section IDs/keys containing `.` (dots) or special chars require `FieldPath` (noticed `rebuildDay` uses `FieldPath`, whereas `applyTallyDeltaInTx` passes object literals with `merge: true` — safe unless nested `section` names contain special characters in legacy `n_...` keys).
3. **Large Arrays Inside `users` & `facultyMembers` (`faceEmbedding`, `publications`, `experience`)**:
   - Storing `128`-dimension float vectors (`faceEmbedding`) directly on primary `users` / `facultyMembers` documents bloats **every single non-projected `.get()`** (including `liveRoles.ts` which reads `users/{uid}` every 20s per instance!). Moving `faceEmbedding` to a dedicated sub-doc (`users/{uid}/private/face` or `faceRegistrations/{uid}`) cuts primary user doc payload significantly.
4. **Denormalized Strings (`department`, `sectionName`) + Cascade Repairs**:
   - Denormalizing department names across `students`, `sections`, `teachingAssignments`, `studentAttendance`, `leaveRequests`, and `facultyMembers` requires heavy multi-collection cascade scripts (`src/lib/departments/renameCascade.ts`) on renames.

---

## 8. Connection & Concurrency Management

### Connection Model
- **Server (`src/lib/firebase/admin.ts`)**: Singleton `getAdminApp()` / `getFirestore()` wrapped behind lazy proxies (`adminDb`, `adminStorage`) with `db.settings({ ignoreUndefinedProperties: true })`. Because Next.js runs on Vercel Serverless Functions, **there is no traditional TCP/SQL connection pool exhaustion risk**; gRPC channels are managed per function instance by `@google-cloud/firestore`. However, **cold starts initialize gRPC channels and warm-up TLS**, adding initial latency (`~100–400ms`) on uncached routes.
- **Client (`src/lib/firebase/client.ts`)**: Configured with `experimentalAutoDetectLongPolling: true` to survive institutional/campus proxies blocking WebChannel streaming.

### High-Contention & Locking Analysis
1. **`paymentSettings/receiptCounter` Hot-Doc Bottleneck (`P0` — Verified)**:
   - **Location**: `src/lib/fees/server.ts:59-64` (`reserveReceiptNo`) + `src/lib/payments/settle.ts`
   - **Mechanism**: Every fee payment runs `tx.get(counterRef)` and `tx.set(counterRef, ...)` on a **single document per college** inside `runTransaction`.
   - **Failure Mode**: Firestore allows **at most ~1 sustained write/sec per single document** before `ABORTED` (contention) errors cascade and exhaust the SDK's 5 transaction retries. During fee deadline days or bulk fee upload/settlements, concurrent counter payments and CCAvenue callbacks will fail with `409`/`500` contention errors.
   - **Mitigation**: Switch online vs counter receipt prefixes or **shard counters** (e.g., per counter desk / prefix / distributed counter pool, or date+random suffix / per-user receipt prefix) so concurrent transactions do not serialize on one singleton counter document!
2. **Role / Attendance Submission Transactions (`187` `runTransaction` sites)**:
   - `student-attendance/route.ts` and `meetings/server.ts` / `certifications/transitions.ts` correctly re-read target documents inside `runTransaction` with optimistic `rev` checks (`409 Conflict`).
   - Note: `applyTallyDeltaInTx` writes deltas to `N` student tally docs (`~60–70` students) in the same transaction as the attendance session (well under Firestore's `500` ops/tx limit, though a merged mega-section `>450` students would exceed the **500 writes-per-transaction limit**!).
3. **Chunked Write Batches (`chunkedBatch.ts`, `127` `.batch()` calls)**:
   - Bulk operations properly chunk writes, though sequential `for`-loops of `await batch.commit()` (`rebuildDay` batches of `400`) trade total latency for safety.

---

## 9. Caching Strategy

### Current Multi-Tier Caching Inventory
| Layer | Location | Mechanism & TTL | Scope | Key Limitations |
|---|---|---|---|---|
| Client Query Cache | `src/lib/queryClient.ts` | TanStack Query (`staleTime: 2m`, `gcTime: 10m`, `refetchOnWindowFocus: false`); Student dash overrides `staleTime: 15m` | Per browser tab | Lost on full hard reload |
| Auth Role Check | `src/lib/auth/liveRoles.ts` | `Map` (`TTL_MS = 20s`, `STALE_OK_MS = 5m`) | Per Lambda instance | Short `20s` TTL triggers frequent `users/{uid}` reads across Vercel instances |
| Shared Lookups | `src/lib/firestore/sharedReads.ts` | `cachedCollectionDocs` (`20s`, max 50) & `cachedValue` (`40` call sites) | Per Lambda instance | Hard `cache.clear()` at `MAX_VALUES = 200` causes sudden **cache stampede** |
| Attendance Tallies | `src/lib/studentAttendance/history.ts` | `tallyCache` (`3m`, max 40) & `subjectMetaCache` (`3m`, max 1,000) | Per Lambda instance | Cross-instance miss triggers full department scan when `ATTENDANCE_TALLY=off` |
| Dashboards | `hodDashboardServer.ts` (`60s`), `studentDashboardServer.ts` (`3m–30m`) | `cachedValue` & local `Map`s | Per Lambda instance | No shared Redis/Upstash KV invalidation across Lambdas |

### Critical Caching Gaps
1. **Hard `.clear()` Eviction Stampede (`sharedReads.ts:49`, `history.ts:353`, `broughtForward.ts:76`)**: Calling `valueCache.clear()` when `valueCache.size >= 200` evicts ALL `200` hot cached entries simultaneously (including shared college timetables and result rules!), causing an instantaneous burst of duplicate Firestore reads. Replace with **FIFO / LRU single-entry eviction** (`const first = map.keys().next().value; map.delete(first)`), and increase `MAX_VALUES` cleanly (`e.g. 2,000`).
2. **Stale Cache on Write Across Lambdas**: Even with a shared Redis cache or shorter TTLs, mutations (e.g., substituting a period or updating `settings/general`) only clear the current Lambda's `Map`. Cross-lambda consistency currently relies purely on TTL expiry (`60s`–`15m`). This is acceptable for read dashboards if documented, **must never be used for write-time authorization or money/balance mutations** (which the codebase already respects by reading fresh inside transactions).

---

## 10. Infrastructure & Configuration Review

- **Vercel Build & Runtime (`next.config.ts`)**:
  - `typescript.ignoreBuildErrors: process.env.VERCEL === "1"` skips `next build` type-checking on Vercel (`2 cores, 8 GB` hit OOM `SIGKILL` during TS check on `16/12/2026`); CI handles typechecking separately.
  - Serverless Node functions have ephemeral memory (`cachedValue` maps vanish on scale-out / idle recycle).
  - `serverExternalPackages` keeps heavy Chromium/Admin SDK packages external; `/api/pdf/generate` traces Chromium binaries.
- **Firestore Deployment (`firebase.json`, `.env`)**:
  - Emulator bound to `127.0.0.1:8085` for integration tests.
  - Cloud Functions runtime is `nodejs22` (`functions/src/index.ts`) acting purely as authenticated HTTP cron dispatchers (`CRON_SECRET` Bearer) back to Next.js API routes. **Risk**: If a Vercel API route (`/api/cron/*`) takes >`60s`–`300s` (e.g. scanning all colleges in series), Vercel Pro/Hobby function timeout may abort mid-sweep.
- **Environment Switches Governing DB Load**:
  - `ATTENDANCE_TALLY`: Controls `"off" | "shadow" | "on"` (`dayTally.ts`).
  - `FIRESTORE_READ_LOG`: Controls `"1"` read counter logging (`admin.ts` / `readCounter.ts`).
  - Ensure both environment flags are explicitly verified in Vercel Production settings (never guess their live values from local `.env`).

---

## 11. Monitoring & Observability Assessment

| Telemetry Dimension | Current Support in Codebase | Observed / Status | Recommended Enhancement |
|---|---|---|---|
| **Route & Collection Read Volume** | `src/lib/firebase/readCounter.ts` (`[firestore-reads]` JSON every `60s` or `50k` reads when `FIRESTORE_READ_LOG=1`) | Implemented; **off unless env set**; production logs unavailable | Enable `FIRESTORE_READ_LOG=1` temporarily (or sampled) and ship `[firestore-reads]` logs to Vercel Log Drain / BigQuery |
| **Query Latency (`P50/P95/P99`)** | Partial client RUM via `@vercel/speed-insights` & `@vercel/analytics` (`src/app/layout.tsx`) | No per-query or per-API-handler server DB latency histogram | Add lightweight `performance.now()` timing around top 15 API routes & Firestore `wrapCounted` calls |
| **Transaction Retries / Aborts** | `console.error` in individual route `catch` blocks | No structured lock-contention counter | Log `ABORTED` / retry errors with tag `[tx-contention]` (`receiptCounter`, `studentAttendance`, `meetings`) |
| **Cache Hit / Miss Rate** | None in `cachedValue()` (`sharedReads.ts`) or `liveRoles.ts` | Unmeasured (`0` counters) | Track `hits` & `misses` inside `makeCounter` / `cachedValue` and emit in the 60s summary log |
| **Cron Health & Drift** | `attendance-not-posted` records `systemJobs/attendance-not-posted`; Functions log `logger.info/error` | No unified DB quota / spike alert | Configure Google Cloud Monitoring alert on Firestore Document Reads/sec and Vercel 5xx rate |

---

## 12. Performance Targets & Measurement Plan

> Targets below are **engineering benchmarks**, not claimed current metrics. Because production telemetry was not available during this audit, every "Current Observed Value" is marked `Unmeasured (requires prod telemetry)`.

| Metric | Target | What It Measures | How to Measure | Supported Now? | Current Value |
|---|---|---|---|---|---|
| **Common query / API DB latency** | `< 100ms` (read APIs) | Time spent awaiting Firestore `.get()` / `getAll()` per API call | Add timing wrapper alongside `readCounter.ts`; inspect Vercel Function duration P95 | **Partial** (Vercel runtime duration only, no DB sub-timing) | Unmeasured |
| **Index efficiency (Scan-to-Return)** | `> 95%` (avoid wide in-memory drops) | Ratio of useful docs returned vs docs read & discarded in JS (e.g., `payments` / `attendanceRecords`) | Enable `FIRESTORE_READ_LOG=1` + compare `reads` against returned item counts | **Supported via flag** (`FIRESTORE_READ_LOG=1`) | Unmeasured |
| **Application Cache Hit Rate** | `> 90%` (shared/dash caches) | `cacheHits / (cacheHits + cacheMisses)` in `cachedValue`, `liveRoles`, `tallyCache` | Instrument hit/miss counters inside `sharedReads.ts` & `liveRoles.ts` | **No** | Unmeasured |
| **Transaction Contention / Abort Rate** | `< 1%` of `runTransaction` calls | Firestore `ABORTED` retries/failures (especially `reserveReceiptNo`) | Tag `runTransaction` catches `[tx-abort]` & track Cloud Firestore Write Contention metrics | **No** | Unmeasured |
| **Index / Document Bloat** | `< 20%` unused index/field overhead | Unused indexes (`4` unused `COLLECTION_GROUP` indexes) & unprojected `faceEmbedding`/history payloads | Audit `firestore.indexes.json` vs live queries; compute `select()` adoption (`132 / 6,034 = 2.2%`) | **Yes (Static)** | **Static gap observed** (`2.2%` `.select()`; `4` unused indexes) |
| **Tally Consistency Drift** | `0` drift between live & tally | Difference between `computeLiveHistory` vs `readStudentTallyDetailed` | Run `ATTENDANCE_TALLY=shadow` logs (`[tally-mismatch]`) + daily `cron/attendance-tally` | **Yes** (`history.ts:118`) | Unmeasured |

---

## 13. Scalability & Growth Analysis

Hypothetical stress behavior (extrapolated from code structure, **not** benchmarked load results):

| Scenario | Predicted Behavior & First Bottlenecks | Required Scaling Strategy |
|---|---|---|
| **1,000 Concurrent Users** | Moderate pressure. In-memory caches (`sharedReads.ts`, `studentDashboardServer.ts`) absorb most section/college reads if traffic hits warm Vercel instances; `liveRoles.ts` (`20s`) adds periodic `users/{uid}` spikes. | Verify `ATTENDANCE_TALLY=on`; replace `Map.clear()` with LRU eviction. |
| **10,000 Concurrent Users (e.g., Campus Morning / Result Publication)** | **Severe bottlenecks**: (1) `reserveReceiptNo` singleton doc saturates (>1 write/sec) during fee deadlines. (2) Unprojected `.get()` calls & `faculty-attendance-completion` N+1 loops push Vercel memory/timeouts. (3) Multi-lambda cold starts lose process-local `Map` caches, risking stampedes on `hodDashboardServer` & `resultBatches`. | Shard fee receipt counters; introduce shared **Upstash Redis / Vercel KV** for shared dashboards (`studentDashboard`, `hodDashboard`, `liveRoles`); deploy `.select()` on directory/roster queries. |
| **100,000 Concurrent Users** | Serverless per-instance `Map` caching breaks down completely across hundreds of Lambda containers; `liveRoles.ts` per-20s `users/{uid}` checks add `~5,000+` reads/sec globally; unbounded `payments` / `attendanceRecords` queries fail or exceed timeout. | Mandatory distributed Redis caching with invalidation webhooks/keys; move `users` `seatRoles` / `sessionsValidAfter` checks to short-lived Redis/edge JWT versioning; stream heavy reports to async exports (`BigQuery` / Storage). |
| **1 Million Database Records** | `studentAttendance` + `attendanceRecords` + `auditLogs` + `notifications` cross 1M docs: `attendance/report`'s `dateKey`-less fallback (`where("department", "==", ...)`), `fees/dashboardServer` unfiltered `payments` scan, and `student-attendance-history` live scans degrade into multi-second timeouts and massive Firestore bills. | Enforce mandatory bounded `dateKey`/range filters & composite indexes on all historical collections; archive past academic years (`auditLogs`, `notifications`, closed `attendanceRecords`). |
| **10 Million Database Records** | Full-collection scans (`students.get()`, `attendanceRecords.get()`, `payments`) cause out-of-memory errors (`>8GB`) and multi-minute timeouts; unused `COLLECTION_GROUP` indexes inflate storage/write costs; `panelPagedList.ts` `.offset()` becomes prohibitively slow/expensive. | Pure cursor-based pagination everywhere (`startAfter`), **BigQuery Firebase Extension** for historical analytics/reports/exports (CQRS read separation), cold archival / TTL deletion policies (`fieldOverrides` TTL on `auditLogs` / `notifications` / `attendanceNotPostedSent`). |

---

## 14. Identified Performance Bottlenecks (Summary Matrix)

| ID | Priority | Area | File & Line Reference | Verified Root Cause |
|---|---|---|---|---|
| **B-01** | **P0** | Attendance Reads | `src/lib/studentAttendance/dayTally.ts:27`, `history.ts:104` | `ATTENDANCE_TALLY` defaults to `"off"`, triggering full-department `studentAttendance` scans (`3k–12k+` docs/miss) |
| **B-02** | **P0** | Write Contention | `src/lib/fees/server.ts:59-64` (`reserveReceiptNo`) | Singleton `paymentSettings/receiptCounter` read-modify-write inside `runTransaction` caps throughput at ~1 receipt/sec/college |
| **B-03** | **P0** | Unbounded Scan | `src/app/api/college/attendance/report/route.ts:138-142,345` | Unit-head query omits `dateKey` filter; fallback scans entire `attendanceRecords` collection |
| **B-04** | **P1** | N+1 Fan-Out | `src/app/api/college/faculty-attendance-completion/route.ts:353-387` | All `facultyMembers` + nested per-faculty × date × period `getFacultyPeriodsForDate` & individual session `.get()` calls |
| **B-05** | **P1** | N+1 Fan-Out | `src/lib/dashboard/hodDashboardServer.ts:160,199-220` | Chunks of 24 faculty calling `getFacultyPeriodsForDate` individually on HOD/Principal dashboard misses |
| **B-06** | **P1** | Unfiltered Scan | `src/lib/fees/dashboardServer.ts:26-33` | Queries all historical `payments` (`purpose.kind == "FEE"`) across all years and filters in JS |
| **B-07** | **P1** | Unused Indexes | `firestore.indexes.json` (`studentAttendance` group x4) | 4 `COLLECTION_GROUP` composite indexes on `studentAttendance` have **0** `collectionGroup` queries |
| **B-08** | **P1** | Payload Bloat | Repo-wide (`132` `.select()` vs `6,034` `.get()`) | `faceEmbedding`, `history[]`, `entries[]` loaded on lightweight directory/dropdown lookups |
| **B-09** | **P2** | Cache Eviction | `src/lib/firestore/sharedReads.ts:49`, `history.ts:353`, `broughtForward.ts:76` | Full `map.clear()` on overflow creates instantaneous cache stampedes |
| **B-10** | **P2** | Serverless Cache | `src/lib/auth/liveRoles.ts:18`, `sharedReads.ts` | Per-Lambda `Map` caches do not share across serverless instances; `liveRoles` `20s` TTL hits `users/{uid}` frequently |
| **B-11** | **P2** | Pagination | `src/lib/students/panelPagedList.ts:117` | `.offset(skip)` bills 1 read per skipped document; deep pages degrade linearly |
| **B-12** | **P2** | Uncached Stats | `src/app/api/admin/dashboard-stats/route.ts:26-63` | Fan-out `count()` queries across all colleges/locations without caching |

---

## 15. Prioritized Optimization Recommendations

### P0 — Critical (Immediate Action)

#### P0-1: Enforce `ATTENDANCE_TALLY=on` After Validating Backfill
- **Current Implementation**: `tallyMode()` in `src/lib/studentAttendance/dayTally.ts:27-30` reads `process.env.ATTENDANCE_TALLY` (defaults to `"off"`).
- **Problem**: When `"off"`, `computeStudentAttendanceHistory` scans entire department `studentAttendance` collections (~20x–30x more reads).
- **Proposed Solution**: Run `/api/cron/attendance-tally?from=...&to=...&setReady=1` in 31-day chunks, run `ATTENDANCE_TALLY=shadow` briefly to confirm zero `[tally-mismatch]` logs, then set `ATTENDANCE_TALLY=on` in Vercel Production.
- **Expected Benefit**: ~90%–95% reduction in student-facing attendance Firestore reads (`~10M+/day -> ~137k/day` at 5.5k students).
- **Complexity**: Low | **Risk**: Low (shadow mode validates parity first)
- **Validation**: Monitor `[tally-mismatch]` and `[firestore-reads]` logs over 48 hours.
- **Rollback**: Set `ATTENDANCE_TALLY=off` in Vercel env (instant fallback to live scan).

#### P0-2: Eliminate Singleton Receipt Counter Contention (`reserveReceiptNo`)
- **Current Implementation**: `src/lib/fees/server.ts:59-64` runs `tx.get(paymentSettings/receiptCounter)` + `tx.set` inside every receipt transaction.
- **Problem**: Single-document write limit (~1/sec) causes `ABORTED` transaction failures under concurrent fee payments.
- **Proposed Solution**: Replace single strict monotonic counter with **N-sharded counters** (e.g., 10 counter docs `receiptCounter_0..9` prefixed by shard digit or date+short-random alphanumeric suffix `REC-YYYYMMDD-XXXXXX` checked by deterministic doc ID / shard counter, or atomic `FieldValue.increment` separated from payment verification where sequential order isn't legally strict — if strict sequential numbering per financial year is required by audit rules, shard by payment mode/counter or batch-reserve blocks of 20 numbers in memory).
- **Expected Benefit**: Eliminates concurrent fee-deadline transaction failures (10x+ write throughput with shard=10).
- **Complexity**: Medium | **Risk**: Medium (verify Finance/Auditor receipt format requirements before modifying receipt numbering!)
- **Validation**: Parallel load test (`k6`) executing 20 concurrent payment settlements against Firestore Emulator.
- **Rollback**: Revert `reserveReceiptNo` to read `receiptCounter` (only safe at low TPS).

#### P0-3: Remove Unbounded `attendanceRecords` Collection Fallbacks
- **Current Implementation**: `src/app/api/college/attendance/report/route.ts:138-142, 345`.
- **Problem**: Non-staff-all unit queries omit `dateKey`, and missing `dateKeysReady` falls back to scanning the entire `attendanceRecords` collection.
- **Proposed Solution**: Backfill `dateKey` on all existing `attendanceRecords` docs (if not yet complete), query `.where("dateKey", "==", docSuffix)` in both branches (combining `.where("department", "==", unitLabel).where("dateKey", "==", docSuffix)` + composite index), and replace the full-collection fallback with `.where("date", ">=", start).where("date", "<", end)`.
- **Expected Benefit**: Caps report reads to `O(roster size)` (~50–300 docs) instead of `O(multi-year history)` (`100k+` docs).
- **Complexity**: Low | **Risk**: Low
- **Validation**: Verify date range query returns identical check-in statuses against emulator test suite.
- **Rollback**: Restore query filter change.

---

### P1 — High Priority

#### P1-1: Batch `faculty-attendance-completion` & `hodDashboardServer` Period Lookups (Fix N+1)
- **Current Implementation**: Per-faculty loop calling `getFacultyPeriodsForDate` + per-period `.get()` (`faculty-attendance-completion/route.ts:353-387`, `hodDashboardServer.ts:199-220`).
- **Proposed Solution**: Pre-load **all** `timetableSlots` (`where("day", "in", activeDays)` or for the department), **all** `studentAttendance` docs for `[from, to]` via `(status, department, date)` or `(status, sectionId, date)`, and **all** `leaveSubstitutions` for `[from, to]` once; compute faculty completion maps in memory (`Map<facultyId, Period[]>`).
- **Expected Benefit**: Reduces `~6,000+` Firestore reads and dozens of sequential RTTs per completion report to **~3–5 bulk queries** (~`150–400` total docs).
- **Complexity**: Medium | **Risk**: Medium (must preserve split-lab, substitute, CRT overlay, and semester phase rules — validate with parity tests!)
- **Validation**: Compare old vs bulk output across edge cases (lab blocks, substitutes, CRT, holidays) in Vitest + Emulator.
- **Rollback**: Feature flag (`BULK_COMPLETION_READ=0`) or revert route handler.

#### P1-2: Scope `payments` by `academicYear` & Push Filters to Firestore in `fees/dashboardServer.ts`
- **Current Implementation**: `src/lib/fees/dashboardServer.ts:26-33` loads all `FEE` payments across all years and filters HOD/Incharge accounts in JS.
- **Proposed Solution**: Stamp/filter `purpose.academicYear == q.academicYear` in Firestore with composite index `(purpose.kind:ASC, purpose.academicYear:ASC)`; use `.where("department", "in", ...)` / `.where("section", "in", ...)` for scoped viewers; add `.select(...)` dropping `history[]` audit arrays on dashboard aggregation.
- **Expected Benefit**: Keeps fee dashboard reads bounded to the active academic year instead of growing forever.
- **Complexity**: Low–Medium | **Risk**: Low (requires 1 index deploy + backfill of `purpose.academicYear` if older docs omit it).
- **Validation**: Verify dashboard totals before/after on current and past academic years.
- **Rollback**: Remove `where("purpose.academicYear", ...)` if old payment docs lack the field.

#### P1-3: Prune 4 Unused `COLLECTION_GROUP` Indexes on `studentAttendance`
- **Current Implementation**: `firestore.indexes.json:1051-1130` defines 4 `COLLECTION_GROUP` indexes on `studentAttendance`.
- **Proposed Solution**: Confirm zero cross-college `collectionGroup("studentAttendance")` usage via Firebase Console / GCP Index Monitoring, then remove the 4 `COLLECTION_GROUP` entries from `firestore.indexes.json` and deploy with `firebase deploy --only firestore:indexes` (or prune in console).
- **Expected Benefit**: Reduces index write amplification on every class attendance submission and edit across all colleges.
- **Complexity**: Low | **Risk**: Low (0 callers in entire codebase).

#### P1-4: Roll Out `.select()` Projections & Extract `faceEmbedding` Sub-Document
- **Current Implementation**: `6,034` `.get()` calls vs `132` `.select()` calls; `faceEmbedding` floats live directly on `users` / `facultyMembers`.
- **Proposed Solution**: Add `.select(...)` to top 20 lookup endpoints (`faculty-lookup`, `role-seats`, `circular/service.ts`, `crt/route.ts`, `payroll/server.ts`, `hodDashboardServer.ts` roster), and migrate `faceEmbedding` writes/reads into `users/{uid}/private/face` (dual-read during migration).
- **Expected Benefit**: Reduces payload transfer & Node heap pressure (helping prevent Vercel memory pressure & speeding JSON serialization).
- **Complexity**: Medium | **Risk**: Low with dual-read transition.

---

### P2 — Medium Priority

#### P2-1: Replace `Map.clear()` Cache Stampede Cliffs with Bounded LRU Eviction
- **Current Implementation**: `sharedReads.ts:49`, `history.ts:353`, `subjectMetaCache`, `broughtForward.ts:76` call `.clear()` when max size is reached.
- **Proposed Solution**: Implement a tiny reusable `LruCache<K, V>` helper (evict oldest key on `set` + delete/re-insert on `get`) with higher limits (`2,000`–`5,000`).
- **Expected Benefit**: Smooths tail latencies (`P99`) and prevents synchronized thundering-herd DB spikes when cache capacity is reached.
- **Complexity**: Low | **Risk**: Minimal.

#### P2-2: Add Distributed Cache (Redis / Upstash KV) for Cross-Lambda Shared Data & `liveRoles`
- **Current Implementation**: `liveRoles.ts` (`20s`), `hodDashboardServer` (`60s`), `studentDashboardServer` (`3m–30m`), and `admin/dashboard-stats` (`0s`) store caches in ephemeral Vercel Lambda memory.
- **Proposed Solution**: Introduce an optional Redis/Upstash adapter behind `cachedValue` & `liveRoles` (falling back to local LRU when `REDIS_URL` is absent) + explicit invalidation keys on seat changes / timetable publish / substitution approval. Also cache `admin/dashboard-stats` & `management/stats` for `5–10m`.
- **Expected Benefit**: Converts per-Lambda hit rates into college-wide `>90%` cache hit rates across horizontal auto-scaling.
- **Complexity**: Medium | **Risk**: Medium (requires careful cache invalidation on writes).

#### P2-3: Replace `.offset(skip)` in `panelPagedList.ts` & Adopt `.startAfter()` Across Lists
- **Current Implementation**: `src/lib/students/panelPagedList.ts:117` uses `.offset(skip)`.
- **Proposed Solution**: Propagate cursor tokens (`streamKey|docId`) exclusively on UI tables (`Next`/`Prev` cursor stack) and avoid arbitrary deep page-number jumps that execute `.offset()`.
- **Complexity**: Low–Medium | **Risk**: Low.

#### P2-4: Structured DB Observability (`[firestore-reads]` + Latency + Cache Hit Counters)
- **Proposed Solution**: Turn on `FIRESTORE_READ_LOG=1` in production for a 24–72h baseline capture, extend `readCounter.ts` to log P95 read duration per route, and record `cachedValue` hit/miss ratios.
- **Complexity**: Low | **Risk**: Zero (swallows internal errors).

---

### P3 — Long-Term Architecture

1. **CQRS / Analytical Offload (Firebase BigQuery Extension)**: Stream append-heavy reporting collections (`studentAttendance`, `attendanceRecords`, `semesterResults`, `auditLogs`, `feeReceipts`) to **BigQuery** for multi-year analytics, IQAC/NAAC compliance exports, and principal/management trend charts instead of running multi-thousand-doc OLTP scans in Firestore.
2. **Data Lifecycle & Firestore TTL Policies**: Configure Firestore native TTL (`fieldOverrides` `"ttl": true` with an `expireAt` timestamp) on transient collections (`attendanceNotPostedSent`, `notifications` >90d, `auditLogs` >1–2y after export, expired `visitorPasses` / OTP/reset markers).
3. **Academic-Year Archival**: Move graduated student cohorts and past-year `studentAttendance` sessions older than N years to cold archival storage/collections so active query indexes stay compact.

---

## 16. Before vs Expected After Comparison

> **Disclaimer**: Exact production latency and billing reductions require baseline `[firestore-reads]` measurements before declaring targets met. Projected improvements below reflect documented query complexity changes.

| Workflow | Current Mechanism (Observed) | Proposed Mechanism | Expected DB Impact |
|---|---|---|---|
| **Student Dashboard Open** | Single aggregated endpoint (`/student/me/dashboard`); `ATTENDANCE_TALLY` defaults `"off"` (`3k–12k` session scans on miss) | Verify `ATTENDANCE_TALLY=on` + Redis-backed shared caches | Cuts attendance reads from **~10M+/day -> ~280k–380k/day** (at 5.5k × 5 opens) |
| **Faculty Attendance Completion** | All `facultyMembers` + N+1 `getFacultyPeriodsForDate` + per-period `.get()` (`~6,000+` reads) | 3–4 bulk queries + in-memory join | **~90%–95% read reduction** (`~6,000+` -> `~150–400` docs) & faster P95 |
| **Daily Staff Attendance Report** | Unbounded `attendanceRecords.get()` fallback / unscoped unit query | Strict `dateKey == docSuffix` + composite `(department, dateKey)` | `O(history)` -> **`O(daily roster)`** bounded reads |
| **Fee Dashboard** | Unfiltered `payments` (`purpose.kind == "FEE"` all years) + full JS filtering | `academicYear` pushdown + `.select()` omitting `history[]` | Caps reads to active academic year; smaller payloads |
| **Fee Receipt Sequence** | Singleton `paymentSettings/receiptCounter` inside tx | Sharded counters (`receiptCounter_0..9` or prefix counters) | Removes `~1 write/sec` ceiling; **<1% tx aborts** under peak |
| **Student Attendance Writes** | `85` composite indexes incl. `4` unused `COLLECTION_GROUP` indexes on `studentAttendance` | Remove `4` unused `COLLECTION_GROUP` indexes | Lower write-time index fan-out & storage overhead |

---

## 17. Implementation Roadmap

1. **Phase 1 — Quick Wins & Observability (Days 1–3, Zero Schema Changes)**:
   - Enable `FIRESTORE_READ_LOG=1` briefly to capture real 24h baseline (`[firestore-reads]` top routes/collections).
   - Verify/enable `ATTENDANCE_TALLY=on` after running `cron/attendance-tally` backfill + `"shadow"` parity verification.
   - Replace `Map.clear()` with bounded LRU eviction in `sharedReads.ts`, `history.ts`, and `broughtForward.ts`.
   - Add `5m` `cachedValue` around `admin/dashboard-stats` and `management/stats`.
2. **Phase 2 — High-Impact Query & Index Fixes (Week 1–2)**:
   - Remove the `4` unused `COLLECTION_GROUP` indexes on `studentAttendance` from `firestore.indexes.json`.
   - Fix `attendance/report/route.ts` to always enforce `dateKey` / bounded `[start, end)` filters.
   - Add `.select()` projections across top 20 directory/roster endpoints.
   - Add `purpose.academicYear` filter + index on `fees/dashboardServer.ts`.
3. **Phase 3 — Concurrency, N+1 Refactoring & Distributed Cache (Week 3–4)**:
   - Refactor `reserveReceiptNo` (`src/lib/fees/server.ts`) to sharded/prefix counters.
   - Bulk-load `faculty-attendance-completion` & `hodDashboardServer` (`P1-1`).
   - Add optional Upstash Redis / Vercel KV backing to `cachedValue` & `liveRoles`.
4. **Phase 4 — Long-Term Scaling (Month 2+)**:
   - Sub-document extraction for `faceEmbedding`.
   - Firestore TTL policies on ephemeral/notification docs & BigQuery export for historical analytics.

---

## 18. Testing & Benchmarking Strategy

Since Firestore does not expose SQL `EXPLAIN ANALYZE`, validate via Firebase Emulator + real read instrumentation + load testing:

1. **Baseline Read Capture (Production / Staging)**:
   - Set `FIRESTORE_READ_LOG=1` (`src/lib/firebase/readCounter.ts`) and collect 24h of `[firestore-reads]` logs. Extract **top 15 routes by `reads`** and **`byCollection` totals**.
   - Check Cloud Firestore Monitoring (`firestore.googleapis.com/document/read_count`, `write_count`, `transaction/aborted_count`).
2. **Automated Emulator Parity & Read-Budget Tests (CI)**:
   - Extend `firebase emulators:exec` (`127.0.0.1:8085`) integration tests with `readCounter.ts` assertions: assert max reads per route (e.g., `GET /api/college/student/me/dashboard` <= `N` reads on warm section cache; `faculty-attendance-completion` <= `500` reads for 50 faculty).
   - Run `"shadow"` tally checks (`ATTENDANCE_TALLY=shadow`) to guarantee zero discrepancies before flipping to `"on"`.
3. **Load Testing (`k6` / Artillery against Staging)**:
   - **Workload 1 (Student Morning Burst)**: `1,000` -> `5,000` VUs hitting `/api/college/student/me/dashboard`; measure **P50, P95, P99 latency**, error rate (`<0.1%`), and reads/open.
   - **Workload 2 (Fee Counter Contention)**: `20`–`50` VUs concurrently calling counter payment settlement to validate sharded `reserveReceiptNo` eliminates `ABORTED` transaction failures.
   - **Workload 3 (HOD/Admin Reports)**: Concurrent `hod/dashboard`, `faculty-attendance-completion`, and `attendance/report` loads to track memory/CPU and timeout margin (`<3s` P95).

---

## 19. Risks & Rollback Strategies

| Change | Primary Risk | Rollback Strategy |
|---|---|---|
| `ATTENDANCE_TALLY=on` | Stale/drifted tally if any write path bypasses `applyTallyDeltaInTx` | Flip `ATTENDANCE_TALLY=off` in Vercel env immediately; run `/api/cron/attendance-tally` to reconcile |
| Prune `COLLECTION_GROUP` indexes | Future developer adds a `collectionGroup("studentAttendance")` query that fails (`code=9`) | Re-add index JSON entries & run `firebase deploy --only firestore:indexes` (~minutes to build) |
| Sharded Receipt Counters | Receipt numbers lose strict global sequential ordering (`001, 002, 003`) across simultaneous desks | Keep deterministic prefix/date-desk series or restore singleton `receiptCounter` doc if sequential law strictly mandates 1 stream |
| Bulk `faculty-attendance-completion` | Subtle parity drift on CRT/substitute/lab edge cases | Keep dual path behind feature flag (`BULK_COMPLETION=1`) until Vitest + staging parity checks pass 100% |
| Distributed Redis (`cachedValue`) | Cross-instance stale reads on permission/timetable changes if invalidation missed | Fall back to process-local `Map` (`REDIS_URL` unset) or shorten TTL to `60s` |

---

## 20. Final Database Architecture Recommendations

1. **Standardize on Pre-Aggregated Read Models + Eventual Consistency Windows**: Firestore excels at point reads (`doc(id).get()`), small month-sharded tallies (`studentAttendanceTally`), and cursor-bounded queries. Continue migrating heavy live scans (`faculty-attendance-completion`, `hodDashboardServer`) toward daily/monthly pre-aggregated docs updated inside write transactions or scheduled reconcilers.
2. **Enforce Query Guardrails in CI / Reviews**: Require every new API route to: (a) specify `.select(...)` unless the entire document is rendered, (b) enforce `.limit(...)` or bounded date filters (never bare `.collection(...).get()`), and (c) pass read-budget assertions under `FIRESTORE_READ_LOG=1` in Emulator CI tests.
3. **Unblock Serverless Horizontal Scaling**: Introduce a tiny shared Redis/KV tier for cross-instance caches (`liveRoles`, section dashboards, shared college metadata) and eliminate singleton write hot-spots (`reserveReceiptNo`) before peak admission/fee cycles.

---

*End of audit. Awaiting explicit user approval before modifying any source code, indexes, or database configuration.*

