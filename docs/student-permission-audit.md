# Student Permissions Module — Production-Readiness Audit

**Target Scale:** 20,000 students and 2,000 faculty across 4 campuses  
**Codebase Audited:** Working tree of `Faculty-Managment-fresh` (branch `susmitha`, post-merge with `origin/main` at `0b0b0cd8`)  
**Audit Date:** 2026-12-17  
**Audit Mode:** Read-only code audit + temporary Vitest reproduction runs (no production data read/written, no deployments, no permanent source changes)

---

## 1. Verdict

**NOT READY FOR PRODUCTION.** The Student Permissions module has **3 Critical, 7 High, 4 Medium, and 3 Low** findings (17 findings total) that expose private medical/event proof documents college-wide, break approval and revocation invariants, and silently drop requests at 20,000-student volume. Most critically, the **proof-after-event workflow** (`proofAfter.ts`, `SUBMIT_PROOF`, `VERIFY_PROOF`, `RETURN_PROOF`, `REJECT_PROOF`, `MARK_DOCS_RECEIVED`, `proofLater`) is completely absent from this working tree, while `limit: 300`/`50` post-filtering, cross-department `section-approved` IDOR, and single-document `onDutyDays/{date}` contention will fail under real campus load.

---

## 2. Findings Table & Details

> **Evidence Labels:**
> - **Proven** — reproduced against the real codebase in temporary Vitest probes (`6/6` tests passing, deleted immediately after verification) or observed in existing Vitest test runs (`8` unit/API files `111 passed`, `3` Firestore-emulator integration files `29 skipped`).
> - **Read** — verified directly from source code inspection (`file:line`), without live external service (Storage IAM / live Firestore / browser) execution.

| ID | Severity | One-line Problem | Real-world Example | Evidence |
|---|---|---|---|---|
| **C-01** | **Critical** | Proof-after-event workflow is completely missing from this working tree | Student or faculty clicks/sends `SUBMIT_PROOF` or `VERIFY_PROOF`; `PATCH [id]` rejects with `400 Unknown action` and no `proofAfter` state exists | **Read** |
| **C-02** | **Critical** | `section-approved` GET lets any Faculty read any section's full request docs & exposes proof URLs to CRs | A Mechanical Engg faculty queries `?department=CSE&section=A&year=3` and reads a CSE student's medical description and proof URL; CRs also receive raw `proof[].url` | **Proven** |
| **C-03** | **Critical** | Proof uploads mint unexpiring public download tokens with `cacheControl: public` | A leaked/shared link to a student's medical certificate stays publicly readable on `firebasestorage.googleapis.com` forever without authentication | **Read** |
| **H-01** | **High** | Query limits (`300` / `50`) are applied before status/section filters across inbox, clash check, duplicate check & section feed | After 301 rejected/approved requests in CSE, VP/Principal inbox misses older `PENDING` requests, `create` lets duplicate overlapping requests slip through, and CR feed returns `0` rows | **Proven** |
| **H-02** | **High** | `completesAllOnApprove` skips higher stages silently AND `REVOKE` blocks HODs when a higher stage follows them | In `["CLASS_INCHARGE", "HOD"]`, incharge approval closes the request without HOD ever seeing it; in `["HOD", "VICE_PRINCIPAL"]`, HOD approves Stage 0 then gets `403` when trying to revoke their own approval | **Proven** |
| **H-03** | **High** | Crash between transaction commit (`effectStatus: "PENDING"`) and `afterApproved`/`afterRevoked` strands attendance permanently | If a Vercel serverless invocation times out updating 100 fest sessions, `effectStatus` stays `"PENDING"`, invisible to `retryFailedEffects` (`== "FAILED"`) and hidden from the Retry UI banner | **Proven** |
| **H-04** | **High** | Same-day `REVOKE` rewrites already-submitted morning attendance entries to `ABSENT` | Student has approved all-day OD today; faculty submits P1–P4 (`ON_DUTY`, `previousStatus: null`). Approver revokes at 2:00 PM; `releaseEntry` flips P1–P4 to `ABSENT` | **Proven** |
| **H-05** | **High** | Scoped holidays (by year or department) are ignored when computing `coverageDates` | College declares a Year-3 CSE holiday; a Year-3 CSE student requests that single day and receives valid `coverageDates` and OD instead of rejection | **Proven** |
| **H-06** | **High** | Single `onDutyDays/{date}` document bottleneck + 314-RPC serial loop & unbounded sequential session transactions | 366-day internship fires `314` serial `db.getAll` calls and `316` writes in approval; 500-student fest writes `24.4 KB` to one doc (~20k entries/day approaches Firestore 1 MiB limit) and runs unbatched tx loops risking Vercel timeout | **Proven** |
| **H-07** | **High** | Department display names are stored as mutable keys in `approvalRequests` and config without rename cascade | Renaming `"CSE"` to `"CSSE"` updates `departments` & `students`, but leaves `approvalRequests.scope` / `pendingKey: "HOD|CSE"` orphaned from HOD inbox and oversight | **Proven** |
| **M-01** | **Medium** | Post-approval section transfer leaves `ON_DUTY` orphaned in the new section on `REVOKE` | Student moves from `3-A` to `3-B` after approval, `3-B` takes submitted attendance (`ON_DUTY`), then approval is revoked; `releaseOnDutyFromSessions` only queries `3-A` | **Proven** |
| **M-02** | **Medium** | `student-lookup` search filters `REGULAR` after `.limit(20)`, `sections` is unbounded, `roster` truncates silently at 300 | Searching prefix `"22A"` where the first 20 roll numbers are alumni/detained returns `[]` even if regular `"22A"` students exist | **Read** |
| **M-03** | **Medium** | Missing status/effect composite indexes, `FAILED_PRECONDITION` fallback sorts 1000 unordered docs, and cron loops colleges serially | Onboarding a 2nd `ApprovalKind` causes `listOverdue`/`listEffectFailed` limits to starve permissions; serial college cron loop risks timeout across campuses | **Read** |
| **M-04** | **Medium** | Principal self-request strands if VP doesn't exist (or requester holds VP seat); notifications loop sequentially for 500 students & fail silently | If Principal (who is also VP) submits a request, `buildChain` routes to `["VICE_PRINCIPAL"]` where `actorUid === requesterUid` blocks self-approval; 500 fest recipients run 500 sequential `notify()` writes | **Read** |
| **L-01** | **Low** | List views hardcode `limit=100` with no `before` cursor pagination UI | Active faculty/HODs/VP cannot scroll past the newest 100 requests in `mine`, `inbox`, or `oversight` | **Read** |
| **L-02** | **Low** | Failed-effect alert text is misleading & multi-day >60d disables per-day period selection silently | When `afterApproved` fails, UI says `"Covered periods still show as Permission"` (actually *already-opened* sessions are *not* updated yet); spans >60d hide per-day mode without explanation | **Read** |
| **L-03** | **Low** | `isOwnProofUrl` checks `collegeId` prefix rather than uploader `uid` | One student in the same college can reference another student's uploaded proof URL if they obtain it | **Read** |

---

### Evaluation of the 14 Initial Audit Leads

| Lead # | Prompt Lead Summary | Status on Current Working Tree |
|---|---|---|
| **1** | `section-approved` GET lets any Faculty pass arbitrary `department`, `section`, `year` | **Confirmed (C-02, Proven)** |
| **2** | `section-approved` GET returns full request objects including `description` & `proof` URLs to CR | **Confirmed (C-02, Proven)** |
| **3** | Proof URLs have permanent download token + `cacheControl: public` | **Confirmed (C-03, Read)** |
| **4** | `student-lookup` lets any Faculty list any section roster in college | **Confirmed as Designed** (`student-lookup/route.ts:12-14` intentionally permits cross-dept picking for events, returning minimal fields without phone/email/docs; see **M-02** for query limit issues and §6 for optional hardening) |
| **5** | Clash & duplicate detection use `listByScope(..., { limit: 300 })`, missing older pending requests | **Confirmed (H-01, Proven)** |
| **6** | `listSectionApproved` & Principal inbox filter after a limited fetch (`50`/`300`) | **Confirmed (H-01, Proven)** |
| **7** | `REJECT_PROOF` release failure retried as approved effect | **N/A / Refuted as live code** (`proofAfter` workflow is missing on this branch — see **C-01**; keep as mandatory design gate when implementing proof-after-event) |
| **8** | `reviewProof` sets `effectStatus: "PENDING"` before effects; crash misses retry sweep | **Partially Refuted / Generalized (H-03, Proven)**: `reviewProof` does not exist, **but the exact same bug already exists** in `engine.ts:115, 150` (`decide` & `revoke` commit `"PENDING"`, cron queries only `"FAILED"`) |
| **9** | Proof-after-event with never-uploaded proof leaves students On Duty indefinitely | **N/A / Refuted as live code** (`proofAfter` workflow is missing — see **C-01**; must add expiry/auto-revoke SLA before shipping proof-after-event) |
| **10** | `REVOKE` compares only date; same-day revoke rewrites already-taken attendance | **Confirmed (H-04, Proven)** |
| **11** | Route `CLASS_INCHARGE -> HOD` completes on incharge approval without HOD seeing it | **Confirmed (H-02, Proven)** |
| **12** | `APPROVE` accepts `proofLater` override from client to bypass required proof | **Refuted as live code** (`[id]/route.ts:34-45` does not accept `proofLater`; proof check is enforced at `create.ts:98-100` (`rules.ts:163`) unless missing feature lands) |
| **13** | Serial day clash loop & single-tx coverage write on 366-day / 500-student requests | **Confirmed (H-06, Proven)**: `314` serial `db.getAll` calls + `316` writes on 366-day internship; `onDutyDays` single-doc bloat/contention + sequential `afterApproved` transactions on 500-student fests |
| **14** | Request `scope` stores department **name**; rename breaks open requests & HOD inboxes | **Confirmed (H-07, Proven)** |

---

### Detailed Findings

#### C-01 — Proof-after-event workflow specified for release is absent (`Read`)
- **Location:** `Faculty-Managment-fresh/src/lib/studentPermissions/proofAfter.ts` (missing), `Faculty-Managment-fresh/docs/designs/student-permission-proof-after.md` (missing; `docs/designs/` contains only `day-scholar-gate-pass.md` and `help-desk.md`), `src/app/api/college/student-permissions/[id]/route.ts:38-45`, `src/components/studentPermissions/api.ts:27`.
- **Cause:** Only pre-submission proof enforcement (`resolveProofRequired` in `src/lib/studentPermissions/rules.ts:94-100`, `checkLimits` in `rules.ts:163`) and 5 `PATCH` actions (`APPROVE`, `REJECT`, `CANCEL`, `REVOKE`, `RETRY`) exist in the working tree. `SUBMIT_PROOF`, `VERIFY_PROOF`, `RETURN_PROOF`, `REJECT_PROOF`, and `MARK_DOCS_RECEIVED` are not implemented and return `400 Unknown action`.
- **Fix:** Treat this as a launch blocker if proof-after-event is in scope for this release. When implementing it, enforce Leads 7, 8, 9, and 12 up front:
  1. Persist `effectIntent` (`"APPLY" | "RELEASE"`) alongside `effectStatus` so `RETRY` / cron never replays `afterApproved` after a `REJECT_PROOF`.
  2. Sweep stale `effectStatus === "PENDING"` documents (after a 2-minute grace age) alongside `"FAILED"`.
  3. Add a `proofDueAt` deadline field with scheduled reminder + auto-revoke or HOD escalation if proof is never submitted.
  4. Never allow a stage approver `PATCH` payload to override `proofRequired` unless configured in `studentPermissionConfig`.

#### C-02 — Cross-department IDOR & sensitive proof/description leak on `section-approved` GET (`Proven`)
- **Location:** `src/app/api/college/student-permissions/section-approved/route.ts:14, 20-35`, `src/lib/studentPermissions/queries.ts:58-63`, `src/components/studentPermissions/SectionPermissionsFeed.tsx:73`.
- **Cause:** `section-approved/route.ts:14` authenticates `ANY_PERMISSION_ROLE` (`STUDENT`, `PANEL_MEMBER`, `HOD`, `VICE_PRINCIPAL`, `PRINCIPAL`). Lines `24-29` restrict `session.role === "STUDENT"` to `representedSectionOf(...)`, **but lines `30-32` accept arbitrary `department`, `section`, and `year` query parameters from any non-student** (`PANEL_MEMBER`, `HOD`) without verifying section teaching, class incharge, or HOD ownership. Additionally, `queries.ts:61-62` returns raw `PermissionRequest` objects containing private `description` and `proof[].url` (potentially medical records) to both unauthorized faculty and student Class Representatives.
- **Fix:**
  1. Enforce section authorization for non-overseers: `PANEL_MEMBER` must be `facultyInchargeUid` on that section or hold a `teachingAssignments` / `timetableSlots` entry for `(department, section, year)`; `HOD` must satisfy `canHodEditDepartmentYear` for `(department, year)` (via `src/lib/studentPermissions/directory.ts`, **without modifying protected `scope.ts`**). Only `VICE_PRINCIPAL` / `PRINCIPAL` / `COLLEGE_OFFICE` may inspect arbitrary sections.
  2. Project `section-approved` responses to a minimal safe DTO (`id`, `categoryLabel`, `title`, `fromDate`, `toDate`, `periods`, `periodsByDate`, `students: [{ id, rollNumber, name, department, year, section }]`, `requesterName`, `requesterType`, `decidedAt`) — **strip `description`, `venue`, `proof`, and `history`**.

#### C-03 — Unexpiring public download tokens & `cacheControl: public` on medical/proof files (`Read`)
- **Location:** `src/app/api/upload/student-permission-proof/route.ts:42-48`.
- **Cause:** Uploads call `bucket.file(path).save(buffer, { metadata: { cacheControl: "public, max-age=604800", contentType, metadata: { firebaseStorageDownloadTokens: token } } })` and return a permanent `https://firebasestorage.googleapis.com/v0/b/...&token=...` URL. Download tokens never expire, any CDN/proxy may cache for 7 days (`public`), and anyone holding the URL can read medical certificates forever (including after request withdrawal/rejection or CR leak via C-02).
- **Fix:**
  1. Stop minting `firebaseStorageDownloadTokens` and remove `public` cache headers (`Cache-Control: private, no-store`).
  2. Store the GCS object path (`student-permission-proofs/{collegeId}/{uid}/{uuid}.{ext}`) in a new `proof[].storagePath` (or serve through an authenticated proxy endpoint `GET /api/college/student-permissions/[id]/proof?index=0` that re-checks `canView(db, user, req)` and excludes Class Representatives, then streams with `Cache-Control: private, no-store` or issues a 5-minute V4 signed URL).
  3. Clean up orphaned proof objects via Storage lifecycle rule (delete unlinked objects > 24h via metadata or prefix) or delete on `CANCEL`/`REJECT` if unused elsewhere. *(No edits to protected `firestore.rules` required.)*

#### H-01 — Limit-before-filter starvation across VP/Principal inbox, clash/duplicate checks, and CR section feed (`Proven`)
- **Location:** `src/lib/studentPermissions/queries.ts:27-31` (`listInbox`), `src/lib/studentPermissions/queries.ts:58-63` (`listSectionApproved`), `src/lib/studentPermissions/create.ts:136, 161` (`findClash`, `hasEarlierPendingOverlap`), `src/lib/studentPermissions/http.ts:40-44` (`pageOptions` max 100, default 50).
- **Cause:**
  - `listInbox` for `oversees(user.roles)` (`VP` / `Principal` / `College Admin`) calls `listForOversight(..., { limit: 300 })` — fetching up to 300 documents across **all** statuses (`APPROVED`, `REJECTED`, `CANCELLED`, `REVOKED`, `PENDING`) — and only then runs `.filter(r => r.status === "PENDING")`. Repro 4 proved that after 301 rejected docs exist in CSE, an older `PENDING` request vanishes completely from VP inbox.
  - `findClash` and post-submit `hasEarlierPendingOverlap` call `listByScope(..., [department], { limit: 300 })` across all statuses before skipping `r.status !== "PENDING"`. Repro 4 proved that a duplicate overlapping `PENDING` request slips past both guards once 301 closed requests exist.
  - `listSectionApproved` queries `listByScope(..., [department], opts)` (`limit: 50` default, max `100`) and then filters `status === "APPROVED"` and `students.some(s => s.section === section && s.year === year)` in memory. Repro 4 proved `0` results return for Section A when 301 closed/other-section requests are newer.
- **Fix:**
  1. Add a status-filtered query method on `ApprovalStore` (`listByStatus(collegeId, kind, status, opts)` / `listByScopeAndStatus(collegeId, kind, scopes, status, opts)` backed by composite indexes on `(kind, status, createdAt DESC)` and `(kind, scope, status, createdAt DESC)` in `firestore.indexes.json`).
  2. Query `status == "PENDING"` directly for `listInbox` (overseers) and `findClash`/`hasEarlierPendingOverlap` (and filter by overlapping `toDate >= minFromDate` / student ID index instead of scanning 300 dept requests).
  3. Add an indexable `sectionKeys: string[]` (`"${year}|${section}"`) on `ApprovalRequest.payload` for `section-approved` (`status == "APPROVED"` + `payload.sectionKeys array-contains "${year}|${section}"`) or denormalize/index `(kind, scope, status, createdAt DESC)`.

#### H-02 — Unconditional `completesAllOnApprove` skips higher stages; `REVOKE` blocks HODs if a higher stage exists (`Proven`)
- **Location:** `src/lib/studentPermissions/kind.ts:83` (`completesAllOnApprove: () => true`), `src/lib/approvals/engine.ts:107, 145` (`decide`, `revoke`), `src/lib/approvals/stateMachine.ts:135-141` (`approveAndClose`), `src/components/studentPermissions/RequestList.tsx:373`.
- **Cause:**
  1. `studentPermissionKind.completesAllOnApprove` always returns `true` regardless of actor role. Even when an admin explicitly configures `["CLASS_INCHARGE", "HOD"]` (`STUDENT`), Stage-0 approval by the `CLASS_INCHARGE` triggers `approveAndClose` (`engine.ts:107-111`), marking the request `APPROVED` immediately without the HOD ever seeing it or `SKIP` events being recorded (`Repro 2`).
  2. `engine.ts:145` authorizes `REVOKE` via `canDecide(ctx, current, current.chain[current.chain.length - 1], input.actor)`. Whenever a route includes a higher escalation/approval stage after HOD (e.g., `["HOD", "VICE_PRINCIPAL"]` — which is *required* for escalation timeouts to work because `stateMachine.ts:17` suppresses deadlines on the final stage), `last` is `"VICE_PRINCIPAL"`. If the HOD approves at Stage 0 and tries to revoke the same day, `canDecide` returns `false` -> `403 FORBIDDEN` (`Repro 2`), while `RequestList.tsx:373` still renders the Revoke button in HOD Oversight.
- **Fix:**
  1. Clarify the policy product-wide: if only `oversees(actorRoles)` (`PRINCIPAL` / `VICE_PRINCIPAL`) should jump-complete remaining stages, return `oversees(ctx.actorRoles)` from `completesAllOnApprove` (and record explicit `SKIP` events for bypassed stages per `ports.ts:28`); if "first approval closes all" (`CLASS_INCHARGE` closes `["CLASS_INCHARGE", "HOD"]`) is truly intended only as escalation, make the UI label that routes are **escalation ladders**, not sequential multi-signoff chains.
  2. Separate `canRevoke(ctx, req, actor)` on `ApprovalKind` (defaulting to `canDecide` on `last` when absent): allow `oversees(ctx.actorRoles)`, OR any actor who satisfies `canDecide` at the stage that actually recorded the `APPROVE` event (or `headsRequest` for `HOD`). Align `RequestList.tsx:373` with server permission.

#### H-03 — Crash while `effectStatus === "PENDING"` strands attendance and is invisible to cron & Retry UI (`Proven`)
- **Location:** `src/lib/approvals/engine.ts:115, 121, 150, 154, 186-190`, `src/lib/approvals/firestoreStore.ts:119-122`, `src/components/studentPermissions/RequestList.tsx:287`.
- **Cause:** `decide` (`engine.ts:115`) and `revoke` (`engine.ts:150`) persist `effectStatus: "PENDING"` atomically inside `store.update`, then run `afterApproved`/`afterRevoked` *outside* the transaction (`engine.ts:121, 154`). Only inside a thrown exception's `catch` block (`engine.ts:75-80`) is `effectStatus` updated to `"FAILED"`. If Vercel kills/times out the function (or memory/cold-start dies) during `applyOnDutyToExistingSessions` / `releaseOnDutyFromSessions`, `effectStatus` stays `"PENDING"` forever. `firestoreStore.ts:119-122` (`listEffectFailed`) queries only `.where("effectStatus", "==", "FAILED")` — so the 15-minute cron (`cron/permission-escalation`) never retries `"PENDING"` (`Repro 5` returned `0`), and `RequestList.tsx:287` hides the Retry banner (`effectStatus === "FAILED"` only).
- **Fix:**
  1. Stamp `effectStartedAt` alongside `effectStatus: "PENDING"`.
  2. Query `effectStatus == "FAILED"` plus stale `"PENDING"` records older than 2 minutes (`updatedAt <= now - 120_000`) inside `listEffectFailed` / cron sweep.
  3. Surface stale `"PENDING"` (> 2 min) in `RequestList.tsx:287` so approvers can also manually click Retry.

#### H-04 — Same-day `REVOKE` rewrites already-submitted attendance marks from `ON_DUTY` to `ABSENT` (`Proven`)
- **Location:** `src/lib/studentPermissions/kind.ts:77-80` (`revokeBlockedReason`), `src/lib/studentAttendance/onDuty.ts:105-109` (`releaseEntry`), `src/lib/studentAttendance/onDuty.ts:314-351` (`releaseOnDutyFromSessions`).
- **Cause:** `revokeBlockedReason` only blocks revocation when `req.payload.fromDate < istDateKey()`. On `fromDate === today`, periods P1–P4 may already be opened and `SUBMITTED` while the permission's `ON_DUTY` lock is active — meaning `entry.previousStatus` is `null` (nobody took physical roll call for that student). When an approver revokes later that afternoon, `releaseOnDutyFromSessions` runs `releaseEntry(e, s.status === "SUBMITTED")`, which executes `previousStatus ?? (sessionSubmitted ? "ABSENT" : null)`, silently flipping all morning periods to **`ABSENT`** (`Repro 3`).
- **Fix:**
  1. Compute revocation blocking from *whether any covered period session has already been `SUBMITTED`* (for dates `<= today`), or check `now` against period start/end times (`fromDate < today` OR today's earliest covered period has already started/been submitted).
  2. If same-day revocation is ever allowed post-attendance, leave released marks in `SUBMITTED` sessions as `null`/unmarked flagged for faculty/Office correction or block `REVOKE` on any date/period that already has a `SUBMITTED` session where `previousStatus === null`, directing the user to College Office attendance correction.

#### H-05 — Branch/year-specific holidays are ignored during request creation (`Proven`)
- **Location:** `src/lib/studentPermissions/create.ts:83`, `src/lib/studentAttendance/classDay.ts:26-28, 164-175`.
- **Cause:** `create.ts:83` calls `getClassDays(db, user.collegeId, input.fromDate, input.toDate)` **without** passing `who?: ClassScope`. Per `classDay.ts:26-28`, when `who` is omitted only college-wide holidays are filtered out; holidays scoped to `years` or `departments` (e.g., 1st-year orientation/exam day or single-branch industrial holiday) are ignored (`Repro 5`). `coverageDates` and `onDutyDays` therefore include non-class days for that branch/year.
- **Fix:** Call `getClassDays` per `(department, year)` group inside the validation loop passing `{ departments: [g.department], year: sampleStudent.year }` (and split mixed-year faculty groups by `(department, yearOwner, year)` if spanning scoped holidays, or compute `coverageDates` per student/year using the already-loaded single `loadClassCalendar` result).

#### H-06 — `onDutyDays/{date}` single-document contention/size ceiling + 314-RPC serial loop & unbounded `afterApproved` transactions (`Proven`)
- **Location:** `src/lib/studentAttendance/onDuty.ts:39-40, 137-176, 195-225, 314-351`, `src/lib/studentPermissions/create.ts:154-156`, `src/lib/studentPermissions/kind.ts:91-97`.
- **Cause:**
  1. **Serial clash check:** `create.ts:154-156` calls `findOnDutyClash(db, collegeId, [d], ...)` inside `for (const d of dates)` — even though `findOnDutyClash` already supports an array of `dates` via `db.getAll`. Repro 6 measured **`314` sequential `db.getAll` RPCs** during a 366-day internship request! (If per-day periods vary, all class days can still be fetched in **chunks of 100 via `db.getAll`**, reducing 314 round trips to 4!)
  2. **Single-document hot spot & 1 MiB ceiling:** `colleges/{collegeId}/onDutyDays/{YYYY-MM-DD}` stores **one map document per college per day** (`byStudent: { [studentId]: { [sourceId]: periods } }`) for *both* Student Permissions and Day Scholar Gate Passes. Repro 6 measured `24,427` bytes for 500 students (`~49 B/student`). At 20,000 students in one college (or multi-event days with gate passes + permissions), 15,000–20,000 entries approach Firestore's **1,048,576-byte (1 MiB) document limit** and exceed Firestore's **~1 write/s per-document contention budget** whenever approvals, revokes, and gate-pass decisions land simultaneously.
  3. **316-write approval transaction & sequential session updates:** A 366-day internship performs `314` `tx.set` writes on distinct `onDutyDays` docs inside one transaction (`316` total writes on approve in Repro 6). Meanwhile, `applyOnDutyToExistingSessions` (`onDuty.ts:195-225`) runs one `runTransaction` per session sequentially (`for date -> for section -> for session`). A 500-student fest spanning 10 sections across 2 days (~140 sessions) executes ~140 sequential Firestore transactions inline in `PATCH [id]`, risking Vercel serverless timeout.
- **Fix:**
  1. Batch `findOnDutyClash` reads using chunked `db.getAll(...dates.slice(i, i + 100))` (4 RPCs instead of 314) and evaluate `periodsOn(mine, d)` per returned snapshot.
  2. Shard `onDutyDays/{YYYY-MM-DD}` by `section` or hash bucket (`onDutyDays/{date}__{bucket}` across 8–16 shards, or `onDutyBySection/{date}_{department}_{year}_{section}` for permissions alongside student-sharded gate pass buckets) so attendance period opening reads 1 small section doc (~3–5 KB, zero cross-campus contention) instead of a 1 MiB college-wide hot doc. *(Note: Day Scholar Gate Pass readers must also read the same shard key — coordinate both consumers!)*
  3. Inside `applyOnDutyToExistingSessions` / `releaseOnDutyFromSessions`, skip sessions where no student entry is actually missing/holding `ON_DUTY` before opening a transaction, and run session transactions with `mapLimit(..., 5, ...)` from `src/lib/firestore/sharedReads.ts`.

#### H-07 — Department rename orphans `approvalRequests` and `studentPermissionConfig` overrides (`Proven`)
- **Location:** `src/lib/departments/refFields.ts:20-44`, `src/lib/departments/renameCascade.ts:136-228`, `src/lib/studentPermissions/create.ts:132`, `src/lib/studentPermissions/queries.ts:16, 53`, `src/lib/studentPermissions/configStore.ts`.
- **Cause:** `ApprovalRequest.scope` and `pendingKey` (`"HOD|<deptName>"`) store the department **display name** without a `departmentId`. `approvalRequests` and `settings/studentPermissionConfig` are completely missing from `DEPARTMENT_REF_FIELDS` (`refFields.ts:20-44` still lists legacy `"permissionRequests"` and `"onDutyRequests"` instead). After `cascadeDepartmentRename` renames `"CSE"` to `"CSSE"`, `approvalRequests` still has `scope: "CSE"` (`Repro 5`), vanishing from HOD inbox and oversight queries (`editableDepartmentsOf` returns `"CSSE"`), and `studentPermissionConfig.departments["CSE"]` becomes orphaned.
- **Fix:**
  1. Add `scopeDepartmentId` (or resolve `departmentId` in `directory.ts` -> `scope`) cleanly, **or** add `approvalRequests` (`scope`, `payload.students[].department`) and `pendingKey` (`"HOD|<oldName>"` -> `"HOD|<newName>"`) + `settings/studentPermissionConfig` key migration to `cascadeDepartmentRename`. *(Storing `departmentId` as join key and displaying current name matches the architecture documented in `renameCascade.ts:8-14`.)*

---

#### M-01 — Post-approval section transfer orphans `ON_DUTY` on `REVOKE` (`Proven`)
- **Location:** `src/lib/studentPermissions/kind.ts:34-42, 104`, `src/lib/studentAttendance/onDuty.ts:314-351`.
- **Cause:** `sessionTargets(req.payload)` reads the snapshot `section` and `year` stored on `req.payload.students` at submission time. If a student transfers from Section A to Section B after approval, future sessions in Section B receive `ON_DUTY` from `onDutyDays/{date}`. If the approval is subsequently revoked, `removeOnDutyInTx` clears `onDutyDays`, **but `releaseOnDutyFromSessions` queries only Section A** (`Repro 5`), leaving `ON_DUTY` permanently stuck in Section B's already-opened sessions.
- **Fix:** During `releaseOnDutyFromSessions`, load the current `(section, year)` of `req.payload.students.map(s => s.id)` via `loadStudentsByIds` (deduping with the stored snapshot `(section, year)`) so both old and current sections' sessions are released.

#### M-02 — `student-lookup` search post-filtering, unbounded section scan & silent 300-student roster cap (`Read`)
- **Location:** `src/app/api/college/student-permissions/student-lookup/route.ts:18, 31-56`.
- **Cause:**
  - `?mode=search&q=...` queries `.where("rollNumber", ">=", q).where("rollNumber", "<", "${q}\uF8FF").limit(20)` and then filters `.filter(({ s }) => s.status === "REGULAR")` in memory (also forcing uppercase prefix). If the first 20 matches are `DETAINED`/`PROMOTED`/left students, regular students are hidden.
  - `?mode=sections` reads every `sections` document in the college unbounded; on a 20,000-student single college (~300+ sections), every faculty picker open reads all sections uncached.
  - `?mode=roster` slices silently at `MAX_ROSTER = 300` without returning a `truncated: true` indicator.
- **Fix:** Add `.where("status", "==", "REGULAR")` to `?mode=search` (using a composite index on `(status, rollNumber)` or filtering with a higher scan cap like `limit(60)` then slicing 20), cache `?mode=sections` per college for 60s via `cachedValue`, and return `{ truncated: roster.length > MAX_ROSTER }` (or match server `maxStudentsPerRequest`).

#### M-03 — Missing status/effect composite indexes, dangerous `limit(1000)` fallback & serial cron loop (`Read`)
- **Location:** `firestore.indexes.json:1159-1184`, `src/lib/approvals/firestoreStore.ts:46-55, 114-122`, `src/lib/studentPermissions/escalation.ts:14-31`.
- **Cause:**
  - `firestore.indexes.json` has only three indexes on `approvalRequests`: `(kind, pendingKey, createdAt DESC)`, `(kind, requesterUid, createdAt DESC)`, `(kind, scope, createdAt DESC)`. There are **no** composite indexes with `status` or `(kind, effectStatus)` or `(kind, escalateAt)`.
  - `firestoreStore.ts:49` falls back to an unordered `.limit(1000)` read + in-memory sort whenever `FAILED_PRECONDITION` occurs, silently truncating active collections if any index is missing.
  - `listOverdue` and `listEffectFailed` (`firestoreStore.ts:114-122`) filter by `escalateAt <= now` / `effectStatus == "FAILED"` and apply `filter(r.kind === kind)` *after* `.limit(limit)`. If another `ApprovalKind` shares `approvalRequests`, overdue/failed items of Kind A can crowd out student permissions.
  - `escalation.ts:19-28` iterates `colleges` sequentially (`for (const doc of colleges.docs)`). Across many campuses or heavy overdue fest backlogs, sequential execution increases Vercel/Cloud Function cron duration.
- **Fix:** Add the composite indexes specified in **Section 6**; scope `listOverdue` and `listEffectFailed` by `kind` before `.limit()`; process colleges with bounded concurrency (`mapLimit(..., 4, ...)`) and continue iterating overdue pages when `moved.length === limit`.

#### M-04 — Principal self-request deadlock when VP is absent or identical + sequential 500-recipient notification writes (`Read`)
- **Location:** `src/lib/studentPermissions/rules.ts:193-203` (`buildChain`), `src/lib/studentPermissions/decisionRules.ts:23` (`actorUid === requesterUid`), `src/lib/studentPermissions/notifications.ts:28, 32-41, 61-86`, `src/lib/approvals/engine.ts:40-42`.
- **Cause:**
  1. If a Principal holds the `VICE_PRINCIPAL` seat (e.g. a `COLLEGE_ADMIN` or Principal-plus-VP) or the college has **no** separate active Vice Principal account, `buildChain` (`rules.ts:202`) returns `["VICE_PRINCIPAL"]`. At decision time, `canDecideStage` blocks self-approval (`actorUid === requesterUid`), stranding the request in `PENDING` with nobody able to approve it.
  2. `notifications.ts:83-85` sends in-app notifications **one by one (`for ... await notify(...)`)** for up to 500 students (adding seconds of latency inside `decide` after approval), `approversOf("HOD")` uses `students[0]` only and misses Sub-HOD seat-holders lacking `users.department`/`departments` denormalization, `approversOf("CLASS_INCHARGE")` writes dead notifications when a faculty doc is unlinked (`notifications.ts:28`), and `engine.ts:41` swallows notification errors completely with zero logging.
- **Fix:**
  1. Validate in `create` (`approversOf` non-empty excluding `requesterUid`) or surface a clear configuration error / fallback stage when a Principal self-request has no distinct VP.
  2. Batch/parallelize `notify` writes (`mapLimit(..., 20, ...)` or chunked Firestore batches), log notification errors with `console.warn` (not swallow silently), and derive HOD notification recipients using the same `getHodDepartmentScope` rules.

#### L-01 — UI lists hardcode `limit=100` with no pagination cursor (`Read`)
- **Location:** `src/components/studentPermissions/api.ts:21-22`, `src/components/studentPermissions/RequestList.tsx:507-511`.
- **Cause:** `listRequests(view)` always requests `${BASE}?view=${view}&limit=100` without forwarding a `before` cursor (`http.ts:40-44` supports `before`!). Note also `listMine` (`queries.ts:40-46`) merges `listByRequester` and `listByPayloadArray` (`limit: 500` in `firestoreStore.ts:104`), slicing to `100`.
- **Fix:** Return `{ requests, nextCursor }` (last `createdAt`) from `GET /api/college/student-permissions` and render a `"Load more"` button in `RequestList.tsx`.

#### L-02 — Misleading `effectStatus === "FAILED"` banner text & silent UI cutoff at >60 days (`Read`)
- **Location:** `src/components/studentPermissions/RequestList.tsx:293-294`, `src/components/studentPermissions/RequestForm.tsx:125`.
- **Cause:** `RequestList.tsx:293-294` tells approvers `"Approved, but the attendance update did not complete. Covered periods still show as Permission."` — confusing because *previously opened/submitted* attendance sessions were *not* updated yet (`onDutyDays` handles future sessions). Separately, `RequestForm.tsx:125` hides the `"Different periods each day"` toggle silently when `days > 60` without helper text explaining the 60-day cap.
- **Fix:** Update the banner copy to `"Approved, but existing attendance sessions could not be updated automatically. Future periods will still be marked Permission — click Retry to sync earlier periods."` and display a muted note when `days > 60` explaining why per-day mode is unavailable.

#### L-03 — `isOwnProofUrl` validates `collegeId` prefix instead of uploader `uid` (`Read`)
- **Location:** `src/lib/studentPermissions/rules.ts:80-87`.
- **Cause:** `isOwnProofUrl` checks `student-permission-proofs/${collegeId}/`, so any authenticated user in the same college could attach another user's uploaded Storage URL if discovered.
- **Fix:** Assert `object.startsWith("student-permission-proofs/${collegeId}/${uploaderUid}/")` at creation (alongside private Storage serving in C-03).

---

## 3. Permission Matrix (Intended vs Actual)

| Role | Raise Own | Raise Group | Decide (`APPROVE`/`REJECT`) | Review Proof (Proof-After) | Cancel (Withdraw) | Revoke | View Scope | Configure Routing |
|---|---|---|---|---|---|---|---|---|
| **Student** | **Int:** Own<br>**Act:** Own | **Int:** Never<br>**Act:** Denied (`POST` uses `session.role === STUDENT`) | **Int:** Never<br>**Act:** Empty inbox + `403` | **Int:** Upload later<br>**Act:** **Missing (C-01)** | **Int:** Own while `PENDING`<br>**Act:** Own while `PENDING` | **Int:** Never<br>**Act:** `403` | **Int:** Own + covering me<br>**Act:** Same (`listMine`) | **Int:** No<br>**Act:** `401` |
| **Class Rep (`STUDENT` + CR)** | **Int:** Own<br>**Act:** Own | **Int:** Never<br>**Act:** Denied | **Int:** Never<br>**Act:** `403` | **Int:** Never<br>**Act:** **Missing (C-01)** | **Int:** Own<br>**Act:** Own | **Int:** Never<br>**Act:** `403` | **Int:** + Safe CR feed of own section<br>**Act:** Own section, **leaks `description` & `proof` (C-02)** | **Int:** No<br>**Act:** `401` |
| **Faculty (`PANEL_MEMBER`)** | **Int:** For students<br>**Act:** Up to 500 students (N/A own) | **Int:** Any picked students<br>**Act:** Allowed (`student-lookup` college-wide) | **Int:** Only as recorded `CLASS_INCHARGE` (or `DELEGATED_FACULTY`)<br>**Act:** Same, **but closes entire chain skipping HOD (H-02)** | **Int:** Never<br>**Act:** **Missing (C-01)** | **Int:** Own<br>**Act:** Own (`requesterUid === uid`) | **Int:** Never (unless final stage)<br>**Act:** **Allowed if `chain == ["CLASS_INCHARGE"]`**, else `403` | **Int:** Own + as Incharge (not arbitrary sections)<br>**Act:** **CAN read ANY section via `section-approved` GET (C-02)** | **Int:** No<br>**Act:** `401` |
| **HOD** *(incl. `DEPARTMENT_OFFICE` normalized to `HOD` in `verifySession`)* | **Int:** For students (`HOD` omitted by `buildChain`)<br>**Act:** Same | **Int:** For students (split by dept/yearOwner)<br>**Act:** Same | **Int:** Own dept/year scope, never own request<br>**Act:** Same (`headsRequest` + `uid !== requesterUid`); **note H-02 skips HOD if Stage 0 incharge approves** | **Int:** Own scope, not own request<br>**Act:** **Missing (C-01)** | **Int:** Own, OR pending in own scope w/ remark<br>**Act:** Same (`canCancel` -> `headsRequest`) | **Int:** Own scope before attendance taken<br>**Act:** **403 FORBIDDEN whenever a higher stage (`VP`/`PRINCIPAL`) follows `HOD` in `chain` (H-02); allowed same-day even after morning attendance (H-04)** | **Int:** Own depts + managed 1st-year scope<br>**Act:** Same (`filterHodRequests`), **but breaks after dept rename (H-07)** | **Int:** Own depts when `hodCanConfigure: true`<br>**Act:** Same (`applyConfigEdit`) |
| **VP / Principal** *(incl. `COLLEGE_ADMIN` / `DIRECTOR` normalized to `PRINCIPAL`)* | **Int:** For students (self-request routed higher)<br>**Act:** Allowed (`buildChain` routes Principal -> `["VICE_PRINCIPAL"]`, **strands if no distinct VP (M-04)**) | **Int:** For any students<br>**Act:** Same | **Int:** Any stage, not own request<br>**Act:** Same (`oversees()` overrides all stages), **but VP/Principal inbox misses old pending requests after 300 newer docs (H-01)** | **Int:** Any, not own request<br>**Act:** **Missing (C-01)** | **Int:** Any pending w/ remark<br>**Act:** Same (`oversees()` in `canCancel`) | **Int:** Any request in college<br>**Act:** Any stage (`canDecide` -> `overseer` true for all known stages), **same-day post-submission risk (H-04)** | **Int:** Whole college<br>**Act:** Whole college (`listForOversight`) | **Int:** Whole college + delegation toggles<br>**Act:** Same (must withdraw HOD delegation before overriding a delegated dept) |
| **College Office (`COLLEGE_OFFICE`)** | **Int:** No<br>**Act:** `401` | **Int:** No<br>**Act:** `401` | **Int:** Never<br>**Act:** `401` (`PATCH` excludes `COLLEGE_VIEW_ROLES`) | **Int:** Never<br>**Act:** `401` | **Int:** No<br>**Act:** `401` | **Int:** No<br>**Act:** `401` | **Int:** Whole college view-only<br>**Act:** Whole college (`oversight` + `[id] GET`); note UI hides `RETRY` | **Int:** No<br>**Act:** `401` |

### Explicit Answers Required by the Audit
1. **Can an HOD give a permission?** **Yes** — when the request is waiting at `"HOD"` (or `"DELEGATED_FACULTY"`), `headsRequest` confirms the HOD heads/manages that department & year (`directory.ts:80-84`), and `actor.uid !== req.requesterUid` (`decisionRules.ts:23, 29-30`). Because `completesAllOnApprove` returns `true` (`kind.ts:83`), the HOD's `APPROVE` immediately transitions the request to `APPROVED` and writes On Duty coverage. *(However, if `CLASS_INCHARGE` sits before `HOD` in `chain`, the Incharge's approval closes the request before the HOD sees it — **H-02**.)*
2. **Can an HOD revoke one?** **Only conditionally — YES if `chain[chain.length - 1] === "HOD"` (the default route), and NO (`403 FORBIDDEN`) whenever a higher stage such as `VICE_PRINCIPAL` or `PRINCIPAL` sits at the end of `chain`!** Because `engine.ts:145` authorizes revocation solely against `last = current.chain[current.chain.length - 1]`, configuring an escalation ladder `["HOD", "VICE_PRINCIPAL"]` locks the HOD out of revoking an approval *they themselves just granted* (`Repro 2`, **Proven**). Even when allowed, same-day revocation (`fromDate === istDateKey()`) can retroactively flip already-submitted morning attendance entries to `ABSENT` (**H-04**).

---

## 4. End-to-End User Flows

### 4.1 Student Request Flow
```mermaid
flowchart TD
    S["Student opens /student/permissions"] --> Opt["GET /options (reads config, section, periods)"]
    Opt --> Up["Optional/Required: POST /api/upload/student-permission-proof (4MB, public permanent token - C-03)"]
    Up --> Sub["POST /api/college/student-permissions"]
    Sub --> Val{"Validate REGULAR, config.enabled, limits, isOwnProofUrl"}
    Val -->|Fail| Err["400 INVALID"]
    Val -->|Pass| Cal["getClassDays(fromDate, toDate) - omits year/dept scope (H-05)"]
    Cal --> Clash{"findOnDutyClash (serial day loop - H-06) + listByScope limit 300 (H-01)"}
    Clash -->|Overlap found| Err
    Clash -->|Clear| Chain["buildChain (drops self-held roles, drops unreachable CLASS_INCHARGE/DELEGATED_FACULTY)"]
    Chain --> Save["Write approvalRequests (status=PENDING, pendingKey='STAGE|scope')"]
    Save --> Race{"Re-check limit 300 hasEarlierPendingOverlap (H-01)"}
    Race -->|Lost race| AutoCancel["Cancel self + 400"]
    Race -->|Winner| Notify["Notify Stage-0 approver + await decision"]
```

### 4.2 Faculty Group Request (Department / Year-Owner Splitting)
```mermaid
flowchart TD
    F["Faculty/HOD/VP/Principal picks 1..500 students (/panel/student-permissions)"] --> Look["GET /student-lookup (unbounded sections read, 20-doc search limit before REGULAR filter - M-02)"]
    Look --> Sub["POST /api/college/student-permissions"]
    Sub --> Group["Group picked students by (sectionOwner.department, yearOwnerOf)"]
    Group --> Loop["Validate ALL groups before creating any"]
    Loop -->|Any group fails clash/limit| FailAll["400 INVALID (zero requests created)"]
    Loop -->|All valid| Create["Create 1 approvalRequest per group (FACULTY route; no inchargeUid)"]
    Create --> Approve["Stage approver clicks APPROVE"]
    Approve --> Tx["Transaction: status=APPROVED, effectStatus=PENDING, addOnDutyInTx -> onDutyDays/{date} (H-06)"]
    Tx --> Retro["Post-tx: applyOnDutyToExistingSessions (sequential runTransaction loop - H-06)"]
    Retro -->|Success| Done["effectStatus=APPLIED + 1..500 sequential notifications (M-04)"]
    Retro -->|Throws| FailEff["effectStatus=FAILED (visible in Oversight; cron retries)"]
    Retro -->|Serverless crash/timeout| HangEff["effectStatus stays PENDING forever (H-03)"]
```

### 4.3 Escalation Flow
```mermaid
flowchart LR
    Cron["Cloud Scheduler (every 15m IST, functions/src/index.ts:90)"] --> Endpoint["POST /api/cron/permission-escalation (Bearer CRON_SECRET)"]
    Endpoint --> Colleges["Loop colleges sequentially (M-03)"]
    Colleges --> Overdue["listOverdue: escalateAt <= now, limit 100 (post-filtered by kind - M-03)"]
    Overdue --> TxEsc["Per request tx: escalate() moves stageIndex+1, sets next pendingKey & deadline; skipUnactionable"]
    TxEsc --> Ev["Notify next stage approvers"]
    Colleges --> Retry["listEffectFailed: effectStatus == 'FAILED', limit 20 (misses 'PENDING' crashes - H-03)"]
    Retry --> Rerun["Re-run afterApproved or afterRevoked -> set APPLIED/FAILED"]
```

### 4.4 Proof-After-Event Flow (Specified vs Implemented State)
```mermaid
flowchart TD
    Spec["Prompt/Release Spec: Approve -> ON_DUTY -> Student uploads proof later -> HOD/VP/Principal VERIFY/RETURN/REJECT_PROOF"] -.->|"MISSING IN WORKING TREE (C-01)"| Gap["proofAfter.ts & design doc do not exist"]
    Actual["Current Working Tree Behavior"] --> PreCheck["Proof checked ONLY upfront at POST create (resolveProofRequired)"]
    PreCheck --> Reject["PATCH [id] only handles APPROVE, REJECT, CANCEL, REVOKE, RETRY; SUBMIT_PROOF / VERIFY_PROOF -> 400 Unknown action"]
```

### 4.5 Cancel (Withdraw) & Revoke Flow
```mermaid
flowchart TD
    Act["Actor sends PATCH /api/college/student-permissions/[id]"] --> Branch{"Action"}
    Branch -->|CANCEL| CheckC{"Requester (no remark needed) OR canCancel: oversees/headsRequest (remark required)"}
    CheckC -->|PENDING| CancelDone["Tx: status=CANCELLED, pendingKey=null, escalateAt=null (no attendance changes)"]
    Branch -->|REVOKE| CheckR{"status==APPROVED & canDecide(lastStage) (HOD blocked if VP/Principal follows - H-02)"}
    CheckR -->|Blocked date < today| BlockRev["409 Already started - use College Office correction"]
    CheckR -->|fromDate >= todayIST (allows mid-day same-day revoke - H-04)| TxRev["Tx: status=REVOKED, effectStatus=PENDING, removeOnDutyInTx -> onDutyDays/{date}"]
    TxRev --> Rel["Post-tx: releaseOnDutyFromSessions (queries snapshot section only - misses transfers - M-01)"]
    Rel --> Restore["releaseEntry(): previousStatus ?? (SUBMITTED ? 'ABSENT' : null) -> same-day unmarked turns ABSENT (H-04)"]
```

---

## 5. User Stories & Edge Cases

| User Story | Edge Case | Expected Result | Status | Details (`file:line`) |
|---|---|---|---|---|
| **US-1:** Student requests event OD | Spans Sunday / college-wide holiday / winter/summer break | Non-class days omitted; all-holiday range rejected | **Handled** | `create.ts:83-84`, `classDay.ts:32-119` (`noClassReason` + `getClassDays` handle compensatory Sundays too) |
| **US-2:** Student requests OD on branch/year holiday | Holiday applies only to Year 3 or CSE (`Holiday.years` / `departments`) | Request rejected or excludes that date for CSE Year 3 | **Gap (H-05)** | `create.ts:83` omits `who` when calling `getClassDays` (`Repro 5`) |
| **US-3:** Mid-semester lateral-entry student | Request before student's `dateOfJoining` / attendance % calculation | Attendance before DOJ excluded from % denominator | **Partial** | `counting.ts:60` excludes `< joinedOn` from held/attended, though `create.ts` allows creating requests before DOJ |
| **US-4:** Detained / discontinued / promoted student | Student no longer `REGULAR` | Cannot raise or be included in new permissions | **Handled** | `create.ts:60-61` rejects any student with `status !== "REGULAR"` (detention *after* approval does not auto-revoke) |
| **US-5:** Student transfers section after approval | Approved in 3-A, moved to 3-B, then revoked | Future 3-B sessions lose OD and existing 3-B sessions revert | **Gap (M-01)** | `kind.ts:104` uses submission snapshot `(section, year)` only (`Repro 5`) |
| **US-6:** Section with no Class Incharge assigned | Route starts with `["CLASS_INCHARGE", "HOD"]` | Stage auto-skipped so request reaches HOD | **Handled** | `create.ts:110` filters out `CLASS_INCHARGE` if `!g.inchargeUid`, `kind.ts:86` skips at runtime |
| **US-7:** Department with no HOD / HOD on leave | HOD absent (`hodUid` empty) or replaced by stand-in / `DEPARTMENT_OFFICE` / Sub-HOD | Delegation works via seats/Dept Office; unreachable stages don't strand | **Handled** | `directory.ts:80-100` uses `getHodDepartmentScope(..., { activeOnly: false })`; if *no* HOD exists, escalation moves to VP/Principal if configured (default `["HOD"]` has no fallback if HOD vacant) |
| **US-8:** College renames a department | `"CSE"` renamed to `"CSSE"` via `cascadeDepartmentRename` | Pending/historical requests & config follow `"CSSE"` | **Gap (H-07)** | `refFields.ts` omits `approvalRequests` and `studentPermissionConfig` (`Repro 5`) |
| **US-9:** Permission category disabled mid-flight | Category disabled in Routing after student already submitted | Existing `PENDING` decision still completes cleanly or warns; new requests blocked | **Handled** | Disabled check runs at `create.ts:99` only (`options/route.ts:72` hides disabled types in UI) |
| **US-10:** Year-long internship (366 days) | Student requests 366 calendar days (~314 class days) | Succeeds cleanly with low latency | **Gap (H-06)** | Accepted up to 366 days (`categories.ts:34`), but causes **314 serial clash RPCs** + **316 tx writes** (`Repro 6`) |
| **US-11:** College fest with 500 students | Faculty picks max 500 students across departments | Splits cleanly; approves & marks sessions reliably | **Gap (H-06, M-04)** | Splits per `(dept, yearOwner)` cleanly, **but** sequential session txs risk Vercel timeout and 500 sequential `notify()` calls slow response |
| **US-12:** Request around IST midnight (23:55–00:05) | Backdate check & same-day revoke run near midnight IST | Server consistently uses `Asia/Kolkata` dates | **Handled** | `istDateKey()` (`istTime.ts`) used across `create.ts`, `kind.ts`, `rules.ts`, `classDay.ts` (`RequestForm.tsx:45` also formats `Asia/Kolkata`) |
| **US-13:** Multi-role user (College Admin / HOD+Principal) | Raises a request for students in their dept/college | Must not self-approve; must have valid higher approver | **Partial (M-04)** | `buildChain` strips self-held stages & `decisionRules.ts:23` blocks `actorUid === requesterUid`, **but** Principal+VP falls back to `["VICE_PRINCIPAL"]` which deadlocks if no distinct VP exists |
| **US-14:** Class Rep views Section Feed | Student CR opens CR tab | Sees approved absent/OD schedule of own section without private attachments | **Gap (C-02)** | `section-approved` returns private `description` and `proof[].url`, and `limit: 50` before filtering drops older active permissions (**H-01**) |
| **US-15:** Faculty views another section's approved ODs | Mechanical faculty inspects CSE 3-A approved requests | Denied unless teaching/incharge/HOD of CSE 3-A or overseer | **Gap (C-02)** | `section-approved/route.ts:30-35` permits any non-student (`PANEL_MEMBER`) with any query params |

---

## 6. Database, Index, and Cache Plan

### 6.1 Current Queries & Exact Missing Indexes
Existing `firestore.indexes.json:1159-1184` defines **only** three indexes on `colleges/{collegeId}/approvalRequests`:
1. `(kind ASC, pendingKey ASC, createdAt DESC)`
2. `(kind ASC, requesterUid ASC, createdAt DESC)`
3. `(kind ASC, scope ASC, createdAt DESC)`

**Exact Composite Indexes to Add to `firestore.indexes.json` (`collectionGroup: "approvalRequests"`, `queryScope: "COLLECTION"`):**
1. **Overseer Pending Inbox (`listInbox` for VP / Principal / College Admin):**
   `kind ASC, status ASC, createdAt DESC`
2. **Scoped Status Queries (`findClash` pending-only, `hasEarlierPendingOverlap`, `Oversight` status filter):**
   `kind ASC, scope ASC, status ASC, createdAt DESC`
3. **Section Feed (`listSectionApproved` without post-limit starvation):**
   Add indexed field `payload.sectionKeys` (array of `"${year}|${section}"`) on `ApprovalRequest`, then create composite index:
   `kind ASC, scope ASC, status ASC, payload.sectionKeys CONTAINS, createdAt DESC` (or array-contains + equality with `createdAt DESC`).
4. **Escalation & Effect Retry Isolation (`listOverdue`, `listEffectFailed`):**
   - `kind ASC, status ASC, escalateAt ASC`
   - `kind ASC, effectStatus ASC, updatedAt ASC`
5. **Student Search Status Filter (`student-lookup?mode=search` on `students`):**
   `status ASC, rollNumber ASC` (so `.where("status", "==", "REGULAR")` runs before `.limit(20)`).

*(Note: Verify `firestore.indexes.json` against the existing single-field auto-indexes on `escalateAt` and `effectStatus` — composite indexes are required as soon as `kind == PERMISSION_KIND` is added to the query.)*

### 6.2 `onDutyDays` Storage & Query Redesign
- **Problem:** Storing one document per college per day (`colleges/{collegeId}/onDutyDays/{date}`) couples all 20,000 students and both Student Permissions + Day Scholar Gate Passes into a single contended document approaching 1 MiB.
- **Recommended Design:**
  1. Partition `onDutyDays` by **section or deterministic shard** (`onDutyDays/{date}__s${hash(studentId) % 16}` for gate passes/general lookups, or `onDutySections/{date}__{departmentId}_{year}_{section}` for attendance roster opens) — reducing each attendance open read to `< 5 KB` and increasing write throughput 16×+.
  2. For `findOnDutyClash`, batch `db.getAll` in chunks of 100 dates (replacing the `for (const d of dates)` 314-RPC serial loop in `create.ts:154-156`), and check `periodsOn(mine, d)` per snapshot in memory.
  3. On `student-lookup?mode=sections`, cache `{ id, department, courseId, courseName, year, name, batch }` per college with 60s TTL.

### 6.3 Caching Strategy
| Artifact | Current Caching | Recommendation |
|---|---|---|
| `colleges/{id}/settings/studentPermissionConfig` | Uncached (`configStore.ts:15` reads on every `/options`, `POST create`, `GET/PUT /config`) | **Cache 30s (`cachedValue`)** per `collegeId`; keep `writeConfig` performing a fresh non-cached read before save & invalidate local cache on write |
| `departments` & `courses` (`directory.ts:54`) | Cached 20s via `cachedCollectionDocs` | Retain 20s cache (`notifications.ts` and `config/route.ts` should reuse `cachedCollectionDocs` too); **never** use cached copy for rename cascade writes |
| `loadClassCalendar` (`classDay.ts:63`) | Only `getNoClassReasonCached` caches single-day checks; multi-day `getClassDays` (`create.ts:83`) reads 5 collections every submit | **Cache `loadClassCalendar(collegeId, todayISO..+366)` or `timetableRules` + `holidays` snapshot per college for 60s** (`cachedValue`) when `toDate` falls in normal range |
| `sections` list (`student-lookup?mode=sections`) | Uncached full-collection read | **Cache 60s** via `cachedValue` |
| `approvalRequests`, `onDutyDays/{date}`, `studentAttendance/{session}`, authorization `roles` | Uncached (transactions / live reads) | **NEVER cache** — state transitions, clash detection, and attendance locks require strong consistency |

---

## 7. Scale Assessment (20,000 Students, 2,000 Faculty, 4 Campuses)

> **Explicit Assumptions:**
> - **Campuses:** Either 4 colleges (~5,000 students, ~500 faculty, ~80 sections each) or 1 multi-campus college (20,000 students, ~330 sections, ~2,000 faculty). Single-college peak bounds are noted separately where tighter (e.g., `onDutyDays/{date}` size).
> - **School Day:** ~7 periods/day across ~80 sections/campus (`~560` sessions/campus/day; `~2,240` sessions/day across 4 campuses).

### Scenario A — 9:00 AM Normal Day (Morning Spike)
- **Workload:** Period 1 opens across ~2,240 sections (08:55–09:15) + ~150 new morning permission submissions + ~100 HOD/Incharge approvals + CR/student checks.
- **Reads:**
  - Opening 2,240 attendance sessions reads `onDutyDays/{today}` **2,240 times** (1 doc each) — total `2,240` reads, cheap if doc is small (<50 KB).
  - 150 permission submissions (avg 2 class days): ~`150 × (1 user + 1 student + 1 section + 2 depts/courses cached + 5 calendar reads + 1 config + 2 clash getAll + 2×`listByScope(..., 300)` queries)` ≈ **~1,500–45,000 doc reads** (depending heavily on whether `listByScope(300)` hits 300 docs twice per create!).
- **Writes:** ~150 creates (`150`) + 100 approves (`100 × 2 + 100 × ~1-2 onDutyDays + notifications`) ≈ **~600 writes**.
- **What Breaks First:** `listByScope(300)` twice per submission (`findClash` + post-submit duplicate guard) reads up to **600 documents per request**; during a 9:00 AM burst across large departments, read amplification spikes billing and latency (~90,000 extra Firestore reads in 15 minutes).

### Scenario B — College Fest with 500 Students On Duty
- **Workload:** Faculty submits 1 fest request for **500 students** across e.g. 6 departments, 10 sections, 2 days (or students individually submit ~500 requests).
- **Bulk Faculty Route (1–6 split requests):**
  - **Submission:** `loadStudentsByIds` (1 `getAll` of 500 docs), section lookups (~20–30 cached/distinct queries), 6× `listByScope(300)` clash + 6× `listByScope(300)` post-submit race check (~3,600 reads). **Writes:** 6 `approvalRequests` docs (up to **~82 KB** per doc if 500 students are in 1 dept — Repro 6 `81,860 B`).
  - **Approval:** Writing `onDutyDays/{d1}` and `{d2}` adds `24.4 KB` (`Repro 6`) per day. If **P1–P4 are already opened/submitted** across 10 sections × 2 days (up to 70–140 existing sessions), `applyOnDutyToExistingSessions` queries sessions and executes **~70–140 sequential `runTransaction` loops** + **500 sequential `notify()` writes**.
- **What Breaks First:**
  1. **Vercel Function Timeout on `PATCH [id] APPROVE`:** Running 70–140 sequential `runTransaction` calls + **500 sequential `notify()` writes** inside a single HTTP `PATCH` handler exceeds typical 10s–60s serverless timeouts -> crashes mid-flight with **`effectStatus: "PENDING"` orphaned forever (H-03)**.
  2. **Single-document `onDutyDays/{date}` Write Contention & 1 MiB Limit:** Concurrent approvals, same-day gate passes, or multiple 500-student events writing to the same `onDutyDays/{date}` doc serialize on Firestore optimistic concurrency (1 write/s sustained per doc) and risk `FAILED_PRECONDITION` / transaction abort storms, or 1 MiB failure in single-campus 20k deployments.
  3. **Individual Fest Submissions (500 students raising 1 each):** Same-minute `findOnDutyClash` + duplicate `listByScope(300)` causes read spikes (~300,000 reads) and `H-01` **300-doc inbox truncation** hides the last 200+ fest requests from VP/Principal inbox.

### Scenario C — End of Semester
- **Workload:** High cumulative `approvalRequests` count per department (2,000–5,000 historical docs per large dept / college), 366-day internships submitted/approved, CRs & office auditing attendance percentages & `section-approved` feeds.
- **What Breaks First:**
  1. **Query Starvation (`H-01`) hits 100% of large departments:** Every department easily exceeds `300` historical docs (`APPROVED`/`REJECTED`/`CANCELLED`), so `listInbox` (VP/Principal), `findClash` / `hasEarlierPendingOverlap`, and `listSectionApproved` (`limit: 50`) **silently return missing/empty results** across the board!
  2. **366-Day Internship Latency & Contention (`H-06`):** Each internship create executes **~314 serial `db.getAll` RPCs**, and approval locks **~314 distinct `onDutyDays/{date}` documents** in one giant transaction, colliding with daily fest/gate-pass writes across all future dates.
  3. **Pagination Blindness (`L-01`):** End-of-semester `oversight` reviews are cut off at the newest 100 rows.

---

## 8. Prioritized Fix Plan

> **Protected Files Check:** Fixes below are designed to avoid modifying `verifySession.ts`, `scope.ts`, `navConfig.ts`, `DataTable.tsx`, and `firestore.rules`. Any **optional** defense-in-depth rule hardening touching protected files is explicitly marked **`[PROTECTED FILE]`**.

### Phase 1 — Before Launch (Must-Fix Blockers)

1. **Resolve Proof-After-Event Delivery Scope (`C-01`)**
   - *Action:* Either confirm proof-after-event is deferred post-launch (remove from release scope/checklist) OR implement `proofAfter.ts` + `[id]/route.ts` actions *before launch* incorporating Leads 7/8/9/12 safeguards (`effectIntent`, stale-`PENDING` retry, `proofDueAt` auto-revoke SLA, no client `proofRequired` bypass).
   - *Regression Test:* Integration/route test verifying every configured action in `RequestAction` is accepted cleanly, `REJECT_PROOF` releases OD (`effectIntent: "RELEASE"`), and overdue unsubmitted proof expires/revokes.
2. **Lock Down `section-approved` Authorization & Strip Sensitive Fields (`C-02`)**
   - *Files:* `src/app/api/college/student-permissions/section-approved/route.ts`, `src/lib/studentPermissions/queries.ts`, `src/components/studentPermissions/SectionPermissionsFeed.tsx`.
   - *Action:* Require section ownership/teaching/HOD check for non-overseers (`PANEL_MEMBER`, `HOD`) and return a stripped public-safe DTO without `description`, `venue`, `proof`, or `history`.
   - *Regression Test:* Unrelated `PANEL_MEMBER` receives `403`; CR receives `200` with `proof === undefined` and `description === undefined`.
3. **Eliminate Public Permanent Storage Tokens on Proof Uploads (`C-03`, `L-03`)**
   - *Files:* `src/app/api/upload/student-permission-proof/route.ts`, `src/lib/studentPermissions/rules.ts`, new `src/app/api/college/student-permissions/[id]/proof/route.ts`.
   - *Action:* Upload without `firebaseStorageDownloadTokens` and with `cacheControl: "private, no-store"`; bind `isOwnProofUrl`/storagePath to `${collegeId}/${user.uid}/`; proxy reads through `[id]/proof` enforcing `canView` (excluding CR-only access). *(Optional `[PROTECTED FILE]`: Storage rules remain admin-only; `firestore.rules` untouched.)*
   - *Regression Test:* Unauthenticated or unrelated user GET to `/proof` returns `401`/`404`; uploaded metadata contains no public `firebaseStorageDownloadTokens`.
4. **Fix Limit-Before-Filter Query Starvation & Add Missing Composite Indexes (`H-01`, `M-03`)**
   - *Files:* `src/lib/approvals/ports.ts`, `src/lib/approvals/firestoreStore.ts`, `src/lib/studentPermissions/queries.ts`, `src/lib/studentPermissions/create.ts`, `src/lib/studentPermissions/types.ts`, `firestore.indexes.json`.
   - *Action:* Add status/kind-scoped Firestore queries backed by the indexes in §6.1; stop calling `listByScope(..., 300)` across closed docs for pending inbox, duplicate/clash detection, and section-approved feeds; add `payload.sectionKeys` for `section-approved`. *(Optional `[PROTECTED FILE]`: optionally add explicit `allow read, write: if false;` blocks for `approvalRequests` and `onDutyDays` in `firestore.rules`, though unmatched-path default-deny already blocks client access.)*
   - *Regression Test:* With 350 newer `REJECTED` requests seeded, `listInbox` (VP), `createStudentRequest` (clash/duplicate check), and `listSectionApproved` still find the older `PENDING`/`APPROVED` matching request.
5. **Fix Multi-Stage Approval Bypass & HOD Revoke Lockout (`H-02`)**
   - *Files:* `src/lib/studentPermissions/kind.ts`, `src/lib/approvals/ports.ts`, `src/lib/approvals/engine.ts`, `src/components/studentPermissions/RequestList.tsx`.
   - *Action:* Make `completesAllOnApprove` return `oversees(ctx.actorRoles)` (or explicitly document escalation-only semantics), record `SKIP` events when overseers fast-close, and add `canRevoke` allowing HODs/approving-stage deciders to revoke within scope regardless of later escalation stages.
   - *Regression Test:* Route `["CLASS_INCHARGE", "HOD"]` stays `PENDING` at `HOD` after Incharge approves; route `["HOD", "VICE_PRINCIPAL"]` lets the HOD revoke their own approval same-day/prior to start.
6. **Prevent Mid-Day Attendance Corruption on Same-Day `REVOKE` (`H-04`)**
   - *Files:* `src/lib/studentPermissions/kind.ts`, `src/lib/studentAttendance/onDuty.ts`.
   - *Action:* Block `REVOKE` if any covered student already has a `SUBMITTED` session on `dates <= today` with `ON_DUTY` and `previousStatus == null` (or check earliest covered period status/start time in IST), directing the actor to College Office attendance correction.
   - *Regression Test:* Approving today's P1 permission, submitting P1 attendance (`ON_DUTY`, `previousStatus: null`), and calling `REVOKE` returns `409` without flipping P1 to `ABSENT`.
7. **Recover Crashed `effectStatus === "PENDING"` & Fix Scoped Holidays (`H-03`, `H-05`)**
   - *Files:* `src/lib/approvals/firestoreStore.ts`, `src/lib/studentPermissions/create.ts`, `src/components/studentPermissions/RequestList.tsx`.
   - *Action:* Sweep stale `effectStatus == "PENDING"` (> 2 min old) alongside `"FAILED"` in cron; pass student `{ departments, year }` scope into `getClassDays` in `create.ts`.
   - *Regression Test:* Mocked crashed request with `effectStatus: "PENDING"` and `updatedAt` 5m ago is retried by `retryFailedEffects`; Year-3 CSE holiday excludes that date for Year-3 CSE student requests.

### Phase 2 — Before All 4 Campuses (20k Scale & Reliability)

1. **Shard `onDutyDays` + Batch Clash Reads + Bound `afterApproved` Concurrency (`H-06`)**
   - *Files:* `src/lib/studentAttendance/onDuty.ts`, `src/lib/studentPermissions/create.ts`, `src/lib/studentPermissions/notifications.ts` (plus Day Scholar Gate Pass callers reading `onDutyDays`).
   - *Action:* Shard `onDutyDays` (per section or 16 hash buckets), batch `findOnDutyClash` with chunked 100-date `db.getAll`, run `applyOnDutyToExistingSessions` / `releaseOnDutyFromSessions` via `mapLimit(..., 5)` skipping unmodified sessions, and parallelize `notify()` batches via `mapLimit(..., 20)` with `console.warn` on errors.
   - *Regression Test:* 366-day internship runs `<= 4` `db.getAll` clash calls; 500-student fest approval updates 50 existing sessions under bounded concurrency and stays well below serverless timeouts.
2. **Department Rename Integrity & Post-Transfer Revoke Release (`H-07`, `M-01`)**
   - *Files:* `src/lib/departments/refFields.ts`, `src/lib/departments/renameCascade.ts`, `src/lib/studentPermissions/create.ts`, `src/lib/studentPermissions/queries.ts`, `src/lib/studentAttendance/onDuty.ts`.
   - *Action:* Add `approvalRequests` (`scope`, `pendingKey`, `payload.students[].department`) and `studentPermissionConfig` key migration to `cascadeDepartmentRename` (or migrate `scope` to `departmentId`), and merge live student `(section, year)` into `releaseOnDutyFromSessions` targets.
   - *Regression Test:* Renaming `"CSE"` -> `"CSSE"` keeps open requests visible in CSSE HOD inbox; revoking after `3-A` -> `3-B` section move clears `ON_DUTY` in `3-B`.
3. **Configuration Caching & Multi-College Cron Hardening (`M-02`, `M-03`, `M-04`)**
   - *Files:* `src/lib/studentPermissions/configStore.ts`, `src/lib/studentAttendance/classDay.ts`, `src/app/api/college/student-permissions/student-lookup/route.ts`, `src/lib/studentPermissions/escalation.ts`, `src/lib/studentPermissions/create.ts`.
   - *Action:* Cache `studentPermissionConfig` (30s) and `sections` lookup (60s); filter `student-lookup?mode=search` by `status == "REGULAR"`; parallelize `escalation.ts` across campuses (`mapLimit(..., 4)`) and paginate `listOverdue`; handle Principal self-request fallback when no distinct VP account exists.
   - *Regression Test:* Search prefix with 20 leading non-regular roll numbers still finds regular students; `loadPermissionConfig` hits cache on repeated `/options` calls.

### Phase 3 — After Launch (UX & Hardening)

1. **Cursor Pagination in UI (`L-01`)**: Return `nextCursor` from `GET /api/college/student-permissions` and wire a `"Load more"` control into `RequestList.tsx` (removing silent 100-item ceiling).
2. **UI Clarity & Helper Copy (`L-02`)**: Clarify `effectStatus === "FAILED"` / stale-`PENDING` copy in `RequestList.tsx:293` and explain the 60-day cap on per-day period selection in `RequestForm.tsx:125`.
3. **Observability Metrics**: Emit structured counters/logs for escalation sweep durations, `effectStatus: "FAILED"` alerts, notification dispatch failures, and 300+ doc fest approvals.

---

## 9. Not Covered

The following areas were **not** verified at runtime or remain out of scope for this read-only audit:
1. **Live Firestore Emulator Execution:** The 3 existing integration test files (`hodYear.integration.test.ts`, `hierarchy.integration.test.ts`, `service.integration.test.ts` — **29 tests**) were **skipped** because no local Firebase Firestore Emulator was running (unit/API suite passed `111/111` tests across 8 files).
2. **Production / Staging Firebase Data & Indexes:** No live Firebase project was read or written; whether all indexes in `firestore.indexes.json` are actually deployed on production was not checked.
3. **Firebase Storage Rules & CORS / IAM:** Live Storage bucket ACLs, CORS configuration, and Storage lifecycle rules were not inspected outside `src/app/api/upload/student-permission-proof/route.ts`.
4. **Notification Delivery Channels:** Downstream push/FCM/WhatsApp delivery inside `src/lib/notify` was not audited beyond verifying that `createPermissionEventSink` invokes `notify` per recipient.
5. **Browser / Visual / End-to-End UI Testing:** React components (`PermissionsWorkspace.tsx`, `RequestForm.tsx`, `RequestList.tsx`, `ConfigPanel.tsx`, `StudentPicker.tsx`, `SectionPermissionsFeed.tsx`) were audited by code reading; no live Playwright/Chrome rendering or mobile viewport tests were run.
6. **External Coupled Modules Beyond `onDutyDays` Contract:** Day Scholar Gate Pass (`src/lib/gatePassAttendance`), Fee Permissions, Faculty Leave, Faculty Attendance Permissions, and historical Attendance Percentage reports outside `counting.ts` / `onDuty.ts` were not audited.

