# Student Permissions (On Duty) — Production Readiness Audit

**Scope:** the Student Permissions module of the FMS (branch `semester-flow`, working tree as-is). No source code was changed, no production data was read or written, no tests were run. Every finding below is labeled **READ** (code reading only, no runtime confirmation) unless explicitly noted. Emulator-only integration tests exist (`service.integration.test.ts`, `hierarchy.integration.test.ts`, `proofLater.integration.test.ts`, `hodYear.integration.test.ts`) but were **not** executed in this audit.

**Method:** read every file in the module (`src/lib/studentPermissions/*`, `src/lib/approvals/*`, `src/lib/studentAttendance/onDuty.ts`, the five API routes + proof upload route, the UI in `src/components/studentPermissions/*`), then traced each intended-behaviour claim from `docs/prompts/student-permission-audit-prompt.md` against it.

---

## 1. Verdict

**GO WITH CONDITIONS.** The module's architecture is sound (thin routes, a single approvals engine, atomic in-transaction attendance writes, auto-indexed queries, an escalation sweep) and its happy paths are careful. Three problems block an unconditional GO: the `REJECT_PROOF` failure/retry path runs the wrong effect, the `section-approved` endpoint leaks approved requests — including proof URLs and names — to any faculty login in the college, and proof documents are permanently link-accessible with public caching. Fix those and extend the proof flow's retry semantics, then it is ready to ship.

**Counts by severity (all READ):** 0 P0 · 2 P1 · 11 P2 · 5 P3 = 18 findings.

**Top 5 risks (≤10 lines):**
1. `REJECT_PROOF` after-commit failure is unrepairable — the retry sweep re-runs the *approve* effect (`applyOnDutyToExistingSessions`), never the release; rejected sessions stay ON_DUTY forever (F-01).
2. `section-approved` lets any faculty login read any section's approved requests, with proof URLs, descriptions and rosters (F-02).
3. Medical proof documents are served from a permanent download token with `public` cache headers — a leaked link stays readable indefinitely (F-04).
4. An approver's `proofLater` override (client-controlled) can convert an in-advance-proof request into proof-after-event, flipping the documented policy at approval time (F-05).
5. Duplicate/coverage detection reads at most 300 requests and inboxes filter after limited fetches — requests go silently invisible in a busy department (F-06, F-07).

---

## 2. Findings table

| ID | Severity | One-line problem | Real-world example | Proven |
|---|---|---|---|---|
| F-01 | P1 | `REJECT_PROOF` failure retries run the wrong effect | Reject an internship's proof → release fails → RETRY "succeeds" doing nothing → ON_DUTY stays | Read |
| F-02 | P1 | `section-approved` scope unchecked for non-students | Any HOD in the college reads any section's approved requests + proof URLs | Read |
| F-03 | P2 | CR student receives full request objects (proof URLs, other students' names/rolls) | CR opens section feed → network payload contains every student's roll + proof URL | Read |
| F-04 | P2 | Permanent storage token + `public` cache; `isOwnProofUrl` without uid at raise time | Leaked proof link stays readable forever; any student can attach another student's proof | Read |
| F-05 | P2 | `APPROVE` accepts a client `proofLater` override for any stage approver | Incharge approves a proof-required request with `proofLater:true` → post-proof flow begins | Read |
| F-06 | P2 | Clash/duplicate checks read only 300 requests | >300 open requests in a dept → overlapping request slips through | Read |
| F-07 | P2 | Inbox / section feeds filter after limited fetches | Principal's inbox shows only newest 50/100/300 requests; oldest pending never appear | Read |
| F-08 | P2 | No deadline/reminder for proof-after-event; students stay ON_DUTY | Approved proof-later request, student forgets to upload → On Duty indefinitely | Read |
| F-09 | P2 | Same-day REVOKE rewrites submitted attendance | Revoking an approval on the day it started un-marks submitted marks | Read |
| F-10 | P2 | `cancelApprovedAwaitingProof` after-commit release has no retry path | Release fails → request CANCELLED, sessions stuck ON_DUTY, no FAILED marker | Read |
| F-11 | P2 | 366-day internship: per-date clash loop + single-transaction write budget | Internship request: 366 sequential day reads, ~260+ transaction writes | Read |
| F-12 | P2 | Request scope is a department **name** | Rename a department → open requests invisible to the HOD | Read |
| F-13 | P2 | `effectStatus: "PENDING"` never retried by the sweep | Crash between PENDING and after-commit → request stuck, not picked up | Read |
| F-14 | P3 | `skipUnactionable` can auto-APPROVE with no human approval | Final stage unactionable → request auto-approved (currently unreachable via create path) | Read |
| F-15 | P3 | Multi-stage routes never walk stage by stage | Configured `CLASS_INCHARGE → HOD` closes on incharge approval; HOD never sees it (matches intended design, but confirm) | Read |
| F-16 | P3 | `student-lookup` lists any section's roster for any faculty | By design (route comment); exposes id/roll/name only | Read |
| F-17 | P3 | Config/proof rules unenforced after submission (type disabled mid-request) | Type disabled in dept after raise → request proceeds | Read |
| F-18 | P3 | Department scope naming breaks on rename also affects oversight lists for Principal/College Office | Rename → oversight list uses old names; new list uses new names | Read |

### F-01 — `REJECT_PROOF` retries the wrong effect (P1)

- **Location:** `src/lib/studentPermissions/proofAfter.ts:171-216`, `src/lib/approvals/engine.ts:193-202`, `src/lib/studentPermissions/kind.ts:113-119`, `src/lib/approvals/firestoreStore.ts:119-122`.
- **Cause:** `reviewProof` with decision `REJECT` runs `removeOnDutyInTx` in the tx, sets `effectStatus: "PENDING"` (line 185), then after commit tries `releaseOnDutyFromSessions` (line 200). If that throws, the request is left at `effectStatus: "FAILED"` with `status: "APPROVED"`. The manual RETRY action and the cron sweep both dispatch on `status` (`APPROVED` → `afterApproved` → `applyOnDutyToExistingSessions`), never on the recorded proof-review decision. `kind.ts:afterRevoked` early-returns for `proofLater + REJECTED`, so even if the engine ran the *release* effect it would silently do nothing for this case. The result: a failed release leaves already-marked sessions ON_DUTY and looks repaired once RETRY "succeeds" (it re-applies the approve effect, which — because the day docs no longer cover the students — is a no-op, and the failure is recorded as `APPLIED`).
- **Real-world example:** HOD rejects a proof for an internship; the retro-apply/release fails on one session (e.g. Firestore blip); sweep retries later → marks `APPLIED`; the only affected session stays ON_DUTY; the students show as on-duty months later.
- **Fix:** persist the post-commit effect kind on the document (e.g. `payload.afterProofEffect: "RELEASE" | "APPLY"`), dispatch the retry on that, and let the sweep handle `PENDING` as well as `FAILED`. Regression test: force `releaseOnDutyFromSessions` to throw in a test, verify the retry path actually re-runs the release.

### F-02 — `section-approved` lets any faculty read any section (P1)

- **Location:** `src/app/api/college/student-permissions/section-approved/route.ts:30-32`, `src/lib/studentPermissions/queries.ts:70-75`.
- **Cause:** for non-students, `department`/`section`/`year` come straight from the query string — no check that the caller teaches or heads the section. `listSectionApproved` then lists the department's requests (limited) and filters in memory. The intended matrix (faculty: own + as recorded class incharge) is unenforced for this endpoint.
- **Real-world example:** a PANEL_MEMBER in Chemistry queries `?department=Engineering&section=B.Tech&year=3` and receives every approved request — title, description, venue, roster (names + rolls) and `payload.proof` URLs (medical documents) — for students they have no relationship with.
- **Fix:** for non-student callers, verify the caller teaches or heads the section (via `fetchCurrentSectionDoc` / incharge resolution) before returning; or restrict the feed to the CR/student role path and College Office. Regression test: faculty login + another section's query → 403.

### F-03 — CR student receives full request objects (P2)

- **Location:** `src/app/api/college/student-permissions/section-approved/route.ts:34-35`, `src/lib/studentPermissions/queries.ts:70-75`, `src/components/studentPermissions/SectionPermissionsFeed.tsx`.
- **Cause:** for a STUDENT role the route forces the CR's own section (good), but the response is the same full `PermissionRequest` objects returned to everyone — `payload.proof` URLs, `payload.afterProof.files` URLs, `payload.students` (roll + name of every covered student), `payload.description`, `payload.venue`. The UI renders only a subset; the network payload is what a curious user reads.
- **Fix:** return a trimmed view model for the CR (id, title, dates, periods, venue, student rolls — nothing else), or exclude proof URLs from the CR response entirely. Regression test: assert the CR response contains no proof URLs.

### F-04 — Proof documents: permanent token + public cache (P2)

- **Location:** `src/app/api/upload/student-permission-proof/route.ts:42-47`, `src/lib/studentPermissions/rules.ts:80-88` (`isOwnProofUrl`).
- **Cause:** the uploaded file's download token is stored in metadata and never expires; the object is saved with `cacheControl: "public, max-age=604800"`, and the URL is returned in the API. One copy of the link (in a request payload visible to the CR/faculty/HOD listings, in a share, in an email) stays readable for as long as the file exists. Additionally, the raise-time check `isOwnProofUrl(f.url, collegeId)` (`create.ts:69`) does not pass the uploader uid, so any student in the college can attach a proof file that belongs to another student's path (e.g. a medical document of a classmate) — the uid-scoped prefix check only runs at submit time (`proofAfter.ts:91`).
- **Fix:** (a) short-lived signed URLs issued server-side on read (`getSignedUrl` with expiry) instead of permanent tokens; (b) `cacheControl: private` + no public max-age; (c) pass `user.uid` at raise time and in `isOwnProofUrl` in `create.ts`. Flag: changing the upload path touches `src/app/api/upload/student-permission-proof/route.ts` — protected pattern, needs explicit product decision.

### F-05 — `APPROVE` accepts a client `proofLater` override (P2)

- **Location:** `src/app/api/college/student-permissions/[id]/route.ts:37,40`, `src/lib/studentPermissions/service.ts:31-34`, `src/lib/studentPermissions/wiring.ts:11-13`, `src/lib/studentPermissions/kind.ts:96-105`, `src/components/studentPermissions/RequestList.tsx:661,702,785,813`.
- **Cause:** the PATCH body's `proofLater` boolean flows through `ctxOf` into `applyInTransaction`, which replaces `payload.proofLater` regardless of who decided — an incharge, a HOD, an overseer, or a VP all can flip a request from normal approval to proof-after-event (or back). The design doc (`docs/designs/student-permission-proof-after.md` line 37) says “the final approval may send `proofLater: true | false`, which replaces it” — so this is *designed*, but the engine has exactly one approval (`completesAllOnApprove: () => true`), so “final approval” = the approval that closes the request, and any stage approver can pass the override.
- **Consequence:** a type that requires in-advance proof can be approved proof-later; students then stay ON_DUTY until proof is submitted and verified (or the request is revoked) with no reminder loop (F-08). A type configured as proof-later can be turned off at approval, skipping the post-event verification stage entirely.
- **Fix:** restrict the override to the oversight roles (PRINCIPAL/VICE_PRINCIPAL) or remove it and make proof-later purely config-driven; require it to be a deliberate, recorded part of the approval (write it into history). Regression test: incharge-approve with `proofLater:true` on a proof-required type → expect 403 or honour config.

### F-06 — Clash/duplicate detection misses requests beyond the 300-limit (P2)

- **Location:** `src/lib/studentPermissions/create.ts:163` (`listByScope` with `{ limit: 300 }` in `findClash`), `src/lib/studentPermissions/create.ts:138` (post-submit re-check), `src/lib/approvals/firestoreStore.ts:59-70`.
- **Cause:** both the clash check and the double-submit re-check read at most 300 requests, newest first. In a busy department with >300 open requests, older overlapping requests are invisible to both checks, so two overlapping requests can coexist.
- **Fix:** query by date/scope narrowly (`escalateAt` or `coverageDates` array-contains, or index `(scope, fromDate)`) instead of a newest-first 300 window; or accept the limitation and surface it in the UI.

### F-07 — Inboxes and feeds filter after limited fetches (P2)

- **Location:** `src/lib/studentPermissions/queries.ts:31-47` (`listInbox` overseer path: `listForOversight` with `limit: 300` then `.filter(...)` then `.slice(0, opts?.limit ?? 50)`), `src/lib/studentPermissions/queries.ts:36-37` (`listByPendingKeys` with `pageOptions` ≤100), `src/lib/studentPermissions/queries.ts:70-75` (`listSectionApproved` after `listByScope`), `src/lib/studentPermissions/http.ts:40-44` (`pageOptions` caps at 100).
- **Cause:** the server fetches N (50–300) newest requests, then filters by status/section in memory. Requests older than the window never appear. The HOD inbox additionally fetches 300 dept requests just to collect awaiting-proof-review items.
- **Fix:** filter server-side (e.g. `where("status","==","PENDING")` + the pendingKey set, or store an `inScope` marker) and paginate; for HOD, join the pending-key fetch with the proof-review fetch instead of re-reading 300 requests.

### F-08 — No deadline/reminder for proof-after-event (P2)

- **Location:** `src/lib/studentPermissions/proofAfter.ts` (no timestamp for `SUBMITTED/PENDING/RETURNED`), `src/lib/studentPermissions/escalation.ts` (silent for APPROVED requests), `src/app/api/cron/od-proof-reminders/route.ts` (leave-OD reminders, paused — does not cover permission requests), `src/lib/studentPermissions/types.ts:33` (`proofLaterByType` config).
- **Cause:** a request approved with proof-after-event writes ON_DUTY (mid-state) and waits. Nobody sends a reminder; nobody escalates a stale request; the request stays in the HOD's `isAwaitingProofReview` inbox only if the status is `SUBMITTED` (which means the student already uploaded). A `PENDING`/`RETURNED` state (student never uploaded) shows only in `my requests`/`oversight` — no view surfaces it to the approver. Students on those requests stay ON_DUTY indefinitely.
- **Fix:** add a `proofDeadlineAt` to the payload (e.g. first covered day + N hours), surface stale `PENDING/RETURNED` requests in the HOD inbox (or a dedicated sweep), and send a reminder to the requester with the deadline. Regression test: approve a proof-later request, advance the clock, sweep → reminder sent / request escalated.

### F-09 — Same-day REVOKE rewrites submitted attendance (P2)

- **Location:** `src/lib/studentPermissions/kind.ts:78-81` (`revokeBlockedReason` compares only `fromDate < istDateKey()`), `src/lib/approvals/engine.ts:141-157`, `src/lib/studentAttendance/onDuty.ts:325-361` (`releaseOnDutyFromSessions` restores `previousStatus` or `ABSENT`).
- **Cause:** the only block is `fromDate < istDateKey()`. On the day the request starts, a Principal/VP/HOD can revoke it; submitted sessions get their entries rewritten (ON_DUTY → ABSENT / previousStatus) with the revision recorded as a revoke of a “history” change. The intended rule states revoking is blocked once the first covered day has passed — “passed” means `fromDate <= today` would be the honest reading; the code only blocks strictly-past dates.
- **Fix:** change the comparison to `fromDate <= istDateKey()` for the first covered day (with an explicit escape hatch for the college office / Principal who owns the decision), and add a warning in the revoke UI when sessions are already submitted.

### F-10 — `cancelApprovedAwaitingProof` has no retry path (P2)

- **Location:** `src/lib/studentPermissions/proofAfter.ts:222-257`.
- **Cause:** after the in-tx CANCEL, the after-commit `releaseOnDutyFromSessions` runs; if it throws, the error propagates to the API (500) but the request is already CANCELLED and no `effectStatus`/`effectError` is recorded — nothing is retried by the sweep, nothing is surfaced in the UI, and sessions stay ON_DUTY until manually fixed.
- **Fix:** wrap the release in the same PENDING → FAILED → APPLIED pattern (or call `runAfter`), so the retry path can pick it up; or do the release inside the in-tx (at the cost of transaction length).

### F-11 — 366-day internship: latency + write budget (P2)

- **Location:** `src/lib/studentPermissions/categories.ts:34-37` (`INTERNSHIP_MAX_DAYS = 366`), `src/lib/studentPermissions/create.ts:156-159` (`findClash` per date), `src/lib/studentAttendance/onDuty.ts:166-175` (`addOnDutyInTx` per date), `src/lib/studentPermissions/kind.ts:104`.
- **Cause:** a 366-day internship covers up to ~260 class days. The clash check loops one `findOnDutyClash` per date (each does a `getAll` with one date) — hundreds of sequential round-trips. The approval transaction then writes one `onDutyDays` document per class day (~260 writes + the request doc) — under Firestore's 500-write transaction limit, but with `presentSourceId` for VERIFIED proofs the coverage path may double writes. A 500-student group multiplies `studentIds` inside each transaction document (one doc per date is one write, so group size is not the driver — day count is).
- **Fix:** widen `findClash` to one `getAll` across the date range (like `findOnDutyClash` does for `dates`), and reject internship requests over a sane write budget (> ~200 class days) with a clear message.

### F-12 — Department rename breaks scope (P2)

- **Location:** `src/lib/studentPermissions/create.ts:134` (`scope` = department name), `src/lib/studentPermissions/queries.ts:16,41-43,64-66`, `src/lib/studentPermissions/directory.ts:99-105`.
- **Cause:** every request stores `scope: <department name>`; inbox keys and department lists derive from the name. After a rename, open requests keep the old name → the HOD's inbox (`HOD|<new name>`) never shows them, `filterHodRequests` never matches them, and oversight lists (Principal/College Office) use the new names too. The requests are not lost — only invisible.
- **Fix:** store the department's stable id in the request scope (and keep the name for display); or add a rename-time migration that rewrites `scope`/`pendingKey`. Flag: migration is a data change — needs explicit product decision.

### F-13 — `effectStatus: "PENDING"` is never retried (P2)

- **Location:** `src/lib/studentPermissions/proofAfter.ts:185`, `src/lib/studentPermissions/kind.ts:115`, `src/lib/approvals/engine.ts:196` (`retryEffects` allows PENDING), `src/lib/approvals/engine.ts:187` + `src/lib/approvals/firestoreStore.ts:119-122` (`listEffectFailed` = FAILED only).
- **Cause:** a crash between the `effectStatus: "PENDING"` write and the after-commit work (engine's own after-commit step too) leaves the request at PENDING. The cron sweep and the manual retry both gate on the status: the sweep's `listEffectFailed` only matches FAILED. PENDING is only reachable via the manual RETRY action, which anyone with view access can trigger — but the sweep never picks it up.
- **Fix:** make `listEffectFailed` match both `FAILED` and `PENDING` older than N seconds, or make the engine's `runAfter` record PENDING inside the same atomic block and let the sweep use it.

### F-14 — `skipUnactionable` can auto-approve with no human approval (P3)

- **Location:** `src/lib/approvals/engine.ts:44-55`, `src/lib/approvals/stateMachine.ts:118-129`.
- **Cause:** if the only remaining stage is unactionable (e.g. a CLASS_INCHARGE with no recorded incharge, or DELEGATED_FACULTY with no designated faculty), the skip path finalises the request as APPROVED with the reason recorded. The `create.ts` route filter normally removes CLASS_INCHARGE/DELEGATED_FACULTY before the chain is built (`create.ts:110-111`), so this is not reachable through the normal create path — but it is unguarded in the engine and in `submit`/`decide`.
- **Fix:** refuse to auto-approve the last stage in `skipUnactionable` (skip only to the next stage, or move to a Principal fallback with a recorded skip), and assert the chain is non-empty in `create.ts`. Flag: engine change touches the approvals module — needs approval.

### F-15 — Multi-stage routes never walk stage by stage (P3)

- **Location:** `src/lib/studentPermissions/kind.ts:84` (`completesAllOnApprove: () => true`), `src/lib/approvals/stateMachine.ts:131-141` (`approveAndClose`), `src/lib/studentPermissions/create.ts:110-112`.
- **Cause:** the engine gives the *first* approval the power to close the whole request. A configured route `CLASS_INCHARGE → HOD` is walked only to the first stage; the HOD stage exists in the document but is never asked — the incharge's approval is recorded at the incharge stage and closes everything. This matches the intended design ("the first approval closes the whole request") but is easy to miss; the HOD never receives a notification or a request in their inbox, and the escalation sweep never sees the request after the first approval.
- **Fix:** keep the design (it is intended) but make it explicit in the config UI and the docs: a route with more than one stage is not a staged approval, it is a fallback chain. Alternatively implement staged approval properly and record it as a deliberate product decision.

### F-16 — `student-lookup` lists any section for any faculty (P3 — by design, confirm)

- **Location:** `src/app/api/college/student-permissions/student-lookup/route.ts` (whole file, `FACULTY_RAISER_ROLES`, `MAX_ROSTER = 300`, search limit 20).
- **Cause:** any teaching login can enumerate any section in the college (`?mode=sections`, `?mode=roster`, `?mode=search`). The route returns only what the request-picker needs (id, roll, name, dept, year, section, hasLogin) — never contact or documents. This is **intended** for raising group requests (an event can draw from several departments). Confirm the product is comfortable with every faculty reading the full roster of every section; if not, gate it to heads/incharge.

### F-17 — Type disabled mid-request (P3)

- **Location:** `src/lib/studentPermissions/create.ts:100` (`checkLimits` reads config at raise time), `src/lib/studentPermissions/kind.ts:104`.
- **Cause:** if a college/department disables a permission type after a request is raised, the request proceeds (the clash check, approval, and attendance writes all stay valid). Intended? Record the decision.

### F-18 — Scope naming also affects oversight lists (P3)

- **Location:** `src/lib/studentPermissions/queries.ts:62-67`, `src/lib/studentPermissions/directory.ts:103-105`.
- **Cause:** oversight lists (Principal/College Office) enumerate departments by name and re-read them on every call; a rename invalidates the `listByScope` semantics — Principal sees the post-rename list (good) but any request raised pre-rename is invisible to the renamed scope's `scope` key. Folds into F-12.

---

## 3. Permission matrix (actual vs intended)

Intended (from `docs/prompts/student-permission-audit-prompt.md`) vs actual (code):

| Actor | Raise | Decide | Review proof | Cancel/revoke | See | Configure |
|---|---|---|---|---|---|---|
| Student | Own only ✅ | Never ✅ | Never ✅ | Own, while open ✅ | Own + requests covering them ✅ | No ✅ |
| Class Representative | As a student ✅ | Never ✅ | Never ✅ | As a student ✅ | Own section's approved (but **full objects + proof URLs** — MISMATCH, F-03) | No ✅ |
| Faculty | Raise for any picked students ✅ (but **any faculty reads any section's approved feed + roster — MISMATCH, F-02/F-16**) | Only as the recorded Class Incharge ✅ | Never ✅ | Own only (+ others: no — incharge sees proofs in oversight, **never** reviewed for others — matches intended) | Own + as Class Incharge (but **feed unscoped — F-02**) | No ✅ |
| HOD | For students ✅ | Own departments / year scope, never own request ✅ (`canDecideStage` HOD branch + `filterHodRequests` year check — matches) | Own scope, not own request ✅ (`reviewProof` re-checks `headsRequest`) | Cancel in own scope ✅ (`canCancel` — not the requester → `headsRequest`) | Own scope ✅ (inbox + oversight) | Department overrides ✅ (HOD writes dept-level overrides; Principal/College writes college rules) |
| Principal / VP | For students ✅ | Any stage, not own request ✅ | Any, not own request ✅ (oversees) | Cancel any ✅ (`canCancel` → `oversees`) | Whole college ✅ | College rules ✅ |
| College Office | No ✅ | No ✅ | No ✅ | No ✅ | Whole college, view only ✅ (`viewsCollege` — sees everything **incl. proof URLs and full objects** — intended as view-only) | No ✅ |
| College Admin | Holds Principal+VP+every HOD role | | | | | |

**Explicit answers:**
- **Can an HOD give a permission?** **Yes** — HOD is in `FACULTY_RAISER_ROLES` and can raise for students (including students in departments they heads). They are *not* allowed to approve their own request (chain drops the own-stage; `canDecideStage` returns false for requesterUid).
- **Can an HOD revoke one?** **Yes** — `revoke` → `kind.canDecide(lastStage)` (HOD over own scope, or overseer) → final stage is usually HOD, so an HOD in scope can revoke. Same-day revoke is currently not blocked (F-09); from-date-past revocations are blocked by `revokeBlockedReason` (kind.ts:78-81).
- **Can an HOD review proof?** Yes — `reviewProof` requires `oversees(roles) || headsRequest(...)` (proofAfter.ts:133). An HOD outside the request's scope cannot review.
- **Can an HOD withdraw a pending request?** Yes — `canCancel` for a non-requester: `oversees` OR `headsRequest` (kind.ts:69-73). Note the in-tx silent path (F-10).

**Other mismatches:**
- The intended proof reviewer set excludes class incharge ("Never"), which the code honours — `reviewProof` is `isStudentOnly(roles)` or `headsRequest`/`oversees`; incharge alone cannot review. ✅
- VP is intended as an approver with inbox ("Vice Principal (like … inbox)") — the inbox keys include `VICE_PRINCIPAL|*` (queries.ts:17) and the engine completes the request on any overseer approval. ✅

---

## 4. End-to-end user flows (Mermaid)

### 4.1 Student request (own, no proof)

```mermaid
sequenceDiagram
  actor Stu as Student
  participant API as POST /student-permissions
  participant Engine as approvals engine
  participant Attend as on-duty bridge
  participant HOD as HOD inbox

  Stu->>API: raise (category, dates, periods, proof)
  API->>API: validate (zod, limits, clash, duplicate)
  API->>Engine: submit(chain, stageHours)
  Engine->>Attend: (waits for approval)
  Note over Engine: skipUnactionable auto-skips unactionable stages
  HOD->>API: APPROVE
  API->>Engine: decide(APPROVE)
  Engine->>Attend: applyInTransaction (write onDutyDays)
  Engine->>Attend: afterApproved (retro-apply existing sessions)
  Engine->>HOD: APPROVED + notification
```

### 4.2 Faculty group request (split by department/year owner)

```mermaid
sequenceDiagram
  actor F as Faculty
  participant API as POST /student-permissions
  participant Engine as approvals engine
  participant Attend as on-duty bridge

  F->>API: raise (studentIds, dates, periods)
  API->>API: load students, split by (dept, yearOwner)
  Note over API: validate every group BEFORE any submit
  loop per group
    API->>Engine: submit (chain = dept route)
    Note over Engine: stageHours per stage; skip unactionable
  end
  API->>API: post-submit re-check → cancel own loser if duplicate
  Engine->>Attend: applyInTransaction (per request)
```

### 4.3 Escalation

```mermaid
sequenceDiagram
  participant Cron as permission-escalation cron
  participant Sweep as runPermissionEscalation
  participant Engine as engine.escalateOverdue
  participant Inbox as HOD inbox

  every 15min
    Cron->>Sweep: POST /api/cron/permission-escalation (CRON_SECRET)
    Sweep->>Engine: listOverdue (escalateAt <= now)
    Engine->>Engine: escalate (in its own tx, re-validate stage)
    Engine->>Inbox: pendingKey changes to next stage
    Sweep->>Engine: retryFailedEffects (FAILED only)
```

### 4.4 Proof-after-event

```mermaid
sequenceDiagram
  actor Student as Student
  actor HOD as HOD / VP / Principal
  participant API as PATCH /student-permissions/[id]
  participant Engine as engine.decide
  participant Proof as proofAfter.ts
  participant Attend as on-duty bridge

  Student->>API: raise (proofLaterByType=true)
  API->>Engine: APPROVE (proofLater=true)
  Engine->>Attend: applyInTransaction (ON_DUTY mid-state)
  Engine->>Attend: afterApproved (retro-apply)
  Student->>API: SUBMIT_PROOF (files)
  API->>Proof: submitProof → afterProof SUBMITTED + notify HOD/VP
  HOD->>API: VERIFY_PROOF
  API->>Proof: reviewProof → tx: remove ON_DUTY, add PRESENT
  API->>Attend: after-commit: applyOnDutyToExistingSessions
  API->>Attend: effectStatus → APPLIED (or FAILED on error)
  Note over HOD: alternative: RETURN_PROOF (stay ON_DUTY, re-upload)
  Note over HOD: alternative: REJECT_PROOF (remove ON_DUTY, sessions → Absent)
```

### 4.5 Cancel and revoke

```mermaid
sequenceDiagram
  actor Actor as Student / HOD / Principal
  participant API as PATCH /student-permissions/[id]
  participant Engine as engine
  participant Attend as on-duty bridge

  rect rgb(230,240,255)
  Note over API,Attend: Cancel (pending)
    Actor->>API: CANCEL
    API->>Engine: cancel → status CANCELLED, no attendance effects
  end

  rect rgb(255,240,230)
  Note over API,Attend: Cancel (approved, awaiting proof)
    Actor->>API: CANCEL (approved + proofLater + not decided)
    API->>API: cancelApprovedAwaitingProof
    API->>Attend: tx: remove ON_DUTY; after-commit: release sessions
  end

  rect rgb(240,255,240)
  Note over API,Attend: Revoke (approved)
    Actor->>API: REVOKE (remark required)
    API->>Engine: revoke → status REVOKED
    Engine->>Attend: applyInTransaction (remove ON_DUTY)
    Engine->>Attend: afterRevoked (release sessions)
  end
```

---

## 5. User stories with edge cases

| Story | Edge case | Expected result | Handled or gap |
|---|---|---|---|
| Student raises an own request for a date with classes | Request before a class day | Validates, clash check, routes to HOD (or incharge) | ✅ |
| Student raises for a date with no classes | Clash check passes, but approval writes coverage | `getClassDays` empty → 400 ✅ | ✅ |
| Student raises for a past date | Backdated beyond `maxBackdateDays` | Blocked by checkLimits ✅ | ✅ |
| Student raises for a future date with a stageHours limit | Escalation moves request up | ✅ (sweep every 15min) | ✅ |
| Student raises a request that overlaps an existing one | Clash check + post-submit duplicate cancel | ✅ | ✅ (but only within the 300-request window — F-06) |
| Student raises a request where they are the class incharge | Chain drops CLASS_INCHARGE (recorded incharge) — wait: student can't be incharge of self; `buildChain` drops only HOD/VP/PRINCIPAL own stages | Request to HOD ✅ | ✅ |
| Faculty raises for 500 students in one department | `maxStudentsPerRequest=500` | Payload 500 students → per-group prepare, one submit per group | ⚠️ performance (F-11), ✅ by hard limits |
| Faculty raises for 500 students across departments | Split into per-dept groups — one request per approver; validation first for all groups ✅ | ✅ | ✅ |
| Faculty raises for a student whose section is now unassigned | `ownershipOf` falls back to `s.department` and logs a warning | Request goes to a department the student isn't in | ⚠️ not rejected at raise; flagged with a console warning (directory.ts:42-45) |
| HOD raises for their own students (HOD is the class incharge of the class) | `buildChain` drops CLASS_INCHARGE (recorded) only if inchargeUid is the HOD — chain keeps HOD stage | HOD can raise for the class; chain = [HOD] (HOD must not approve their own request — buildChain drops HOD own-stage → chain becomes [PRINCIPAL]!) | ⚠️ a genuine gap: HOD-as-incharge + HOD-as-dept-head → chain → [PRINCIPAL], which the HOD cannot decide |
| HOD creates a request for a student in a department they heads but the student is on leave | No special case — regular status gate only | Request proceeds ✅ | ✅ |
| College disabled the type after the raise | Type check happens at raise only | Request proceeds (F-17) | ⚠️ |
| HOD on leave with a stand-in | HOD role not transferred; `headsRequest` uses `getHodDepartmentScope` (live roles) | Stand-in doesn't see the request unless they have HOD roles | ✅ per design; confirm the stand-in flow exists outside this module |
| Department renamed after a request is pending | Scope = name ✅ (inboxKeys from live scope, F-12) | Request invisible to HOD | ❌ (F-12) |
| Internship spanning 366 days | 366 rows of `coverageDates`, `addOnDutyInTx` per date | Works, slow (F-11) | ⚠️ |
| Same student on duty in two overlapping requests (e.g. gate pass + permission) | `coversPeriod` flattens any source | Both stay; revoke of one leaves the other; sessions show ON_DUTY | ✅ |
| Attendance marked before the approval | `afterApproved` retro-applies to existing sessions | ✅ | ✅ |
| Attendance marked after the approval | onDutyDays coverage applies to roster build | ✅ | ✅ |
| Period already submitted when the request is approved | `applyOnDutyToEntries` sets ON_DUTY; ON_DUTY outranks gate-pass lock | ✅ | ✅ |
| Period submitted before approval and the request is revoked same-day | `releaseOnDutyFromSessions` restores previousStatus / ABSENT | History rewritten ⚠️ (F-09) | ❌ (F-09) |
| Proof-later request approved; student uploads proof late | No deadline, no reminder; students stay ON_DUTY | ❌ | ❌ (F-08) |
| Proof-later request approved; HOD reviews & rejects | tx: remove on-duty day coverage; after-commit: release sessions; effectStatus FAILED on error | ❌ (F-01 — the retry runs the wrong effect) | ❌ (F-01) |
| Cancel an approved proof-later request | tx: CANCELLED + remove on-duty; after-commit: release sessions | ⚠️ (F-10 — no retry path if release fails) | ⚠️ (F-10) |
| Principal revokes an approval for a date with submitted sessions | revoke rule blocks only strictly-past dates | Same-day revoke rewrites history | ⚠️ (F-09) |
| Escalation sweep runs while someone approves | Escalation → `skipUnactionable` → drains; approve → `decide` | Each in its own tx, re-validates; last-writer-wins on status; both idempotent | ✅ |
| Two reviewers review the same proof simultaneously | `reviewProof` in-tx: status changes to VERIFIED/REJECTED/RETURNED | Second reviewer sees “already decided” 400 | ✅ |
| After approval, a new session is opened for the covered period | Roster build reads onDutyDay; ON_DUTY entry locked | ✅ | ✅ |
| HOD approves a request from a department they heads but the year owner is a different HOD | `filterHodRequests` year check (`canHodEditDepartmentYear`) | HOD must not decide a request whose year-owner is another HOD | ✅ |
| Two requests for the same students on the same day | Clash check (pending) + post-submit re-check | One backs off | ✅ (within the 300 window — F-06) |
| Permission type disabled for the department | `isTypeDisabled` read at raise; `checkLimits` blocks | ✅ | ✅ |
| HOD reviews proof submitted by a student in a department they heads but the request was raised by a different HOD | `reviewProof` checks `headsRequest` (department + year) | ✅ | ✅ |

---

## 6. Database, index and cache plan

**Exact indexes (present in `firestore.indexes.json`, lines ~1159–1184):**
- `(kind, pendingKey, createdAt)` — required by `listByPendingKeys` / inbox. ✅ Present.
- `(kind, requesterUid, createdAt)` — required by `listByRequester` / listMine. ✅ Present.
- `(kind, scope, createdAt)` — required by `listByScope` / oversight lists. ✅ Present.
- Auto-indexed single-field: `escalateAt` (range), `effectStatus` (equality), `payload.studentUids` (array-contains). ✅ Covered.

**Indexes to add (P2 / P3, product decision):**
- `(kind, scope, status, createdAt)` — would let the HOD inbox and oversight lists filter PENDING server-side without post-fetch filtering (F-07). Optional.
- `(kind, coverageDates, students)` — would allow hard clash detection beyond 300 rows by date; alternatively denormalize `fromDate` into the request and query `(scope, fromDate)` — a data change, not a config.

**Queries today:**
- `listInbox`: overseer = `listForOversight(300)` + in-memory filter + `slice(50)` per request; HOD = `listByPendingKeys` (≤100) + filter + a `listByScope(300)` for awaiting-proof review. Not scalable (F-07).
- `listMine`: two `listByRequester`/`listByPayloadArray` (≤500/50) — fine.
- `findClash`: up to 366 sequential `getAll` single-day reads per request for an internship (F-11).
- `applyOnDutyToExistingSessions`: `sessionsFor` = one equality-only query per (date, target-section); a 500-student group × 1 date = 1 query per section per date — fine.
- `listEffectFailed`: equality + limit — cheap. ✅
- `listOverdue`: range on `escalateAt` — cheap. ✅

**Cache discipline:**
- Never cache: requests that are PENDING (inbox freshness), `onDutyDays` documents on submit/approve, session entries (rewritten by retro-apply), `effectStatus`.
- Could batch: `loadYearRules` (cached via `cachedCollectionDocs` ✅), `getFacultyIdCandidates` (called per request in `canDecide` and `canView` — could be cached per request), department names for inbox.
- The closed-date read `isOwnProofUrl` is pure — no cache needed.

**Firestore transaction write budget:** `addOnDutyInTx` writes one `onDutyDays` doc per class day in a single transaction. A 366-day internship ≈ 260 class days ≈ 260 writes + 1 (request doc) — under the 500-write limit but tight (F-11). A 500-student group does not multiply writes (group size lives in the same doc).

---

## 7. Scale assessment (20,000 students · 2,000 faculty · 4 campuses)

Assumptions: ~4,000 students/campus, ~250 class-student-sessions/day/campus, average request = 1 student × 1–3 class days, average 500 requests/college/month.

| Scenario | Reads | Writes | Notes |
|---|---|---|---|
| 9:00 on a normal day | ~2,000 student-requests read; 2,000 faculty logs inbox × 2–3 queries each (≈4,000–6,000); HOD 4–8 inboxes; Principal 1 inbox (300-row query) | ~20 approvals (each: tx = 1 request doc + ≤3 onDutyDays docs + retro-apply) | The Principal inbox is the one that hurts: `listForOversight` = one `listByScope` over **all** departments with a 300-row window → fine at 4,000 students but scales with the number of departments; HOD inbox is fine (pending-key query). **Breaks first:** the Principal's inbox window (F-07) and the HOD's proof-review fetch (F-07). |
| College fest, 500 students on duty | Clash check: 500 students × 1 date (or 1–3 dates) = ≤3 `getAll` calls per department group, `sessionsFor` per date per section — 1 query per section (≤ ~8 sections × 3 dates = 24) | One transaction per group (≤ 3), each writing ≤3 onDutyDays docs + 1 request doc; retro-apply: 1 query per (date × section) per group; sessionsFor = ≤24 queries, each transaction = 1 update | **Breaks first:** the retro-apply 409/500-student session loop (F-11-style: 24 queries × transactions). Acceptable; could batch. The 500-student group itself is fine (no per-student writes). |
| End of semester | ~500 requests per college; ~30 cancelled/revoked/approved; escalation sweep = 1 query per college (escalateAt + effectStatus) | ~30 approves (tx: ~3 docs + sessions) + ~30 revocations (tx: same) + 1 sweep | The sweep is cheap (2 empty queries per college). **Breaks first:** the retro-apply cascade after a mass approve — one transaction per (date, session), and each retro-apply triggers `expireAttendanceHistory`. |

---

## 8. Fix plan

### Before launch

| # | Fix | Regression test |
|---|---|---|
| 1 | F-01: persist the after-commit effect kind on the request (e.g. `payload.afterProofEffect`) and dispatch the retry on it; let the sweep retry PENDING+FAILED | Force `releaseOnDutyFromSessions` to throw in `reviewProof` → sweep retries **release**, not approve; assert sessions release |
| 2 | F-02: scope the non-student feed (teach-or-head check or student/College-Office only) | Faculty login + another section's query → 403; student CR + own section → 200 |
| 3 | F-04: short-lived signed URLs on read; `cacheControl: private`; pass uid in `isOwnProofUrl` at raise time | Upload proof → read via API → assert no permanent token in DB / response headers; student A cannot attach student B's proof URL |
| 4 | F-06: clash check narrowed to the day-range (date-scoped query or `fromDate` field) | 300+ open requests + overlapping request → rejected |
| 5 | F-10: wrap `cancelApprovedAwaitingProof` release in PENDING → FAILED → APPLIED and make the sweep retry both | Force failure → request CANCELLED + effectStatus FAILED → sweep repairs |

### Before all 4 campuses

| # | Fix | Regression test |
|---|---|---|
| 6 | F-05: restrict the `proofLater` override to oversight roles (or remove it) | Incharge-approve with `proofLater:true` on a proof-required type → 403 or honour config |
| 7 | F-07: server-side filters in `listInbox`/`listSectionApproved` (status filter + pagination) | 60 pending requests → all visible, oldest first |
| 8 | F-08: proof-after-event deadline + reminder sweep (or escalate stale requests) | Approve proof-later, advance clock → reminder sent / escalation recorded |
| 9 | F-09: block same-day revoke for sessions already submitted (`fromDate <= istDateKey()`) | Revoke on first covered day → 409 |
| 10 | F-04: permanent token → short-lived signed URLs (all surfaces incl. afterProof.files) | No permanent token in any payload; signed URL expires |
| 11 | F-12: store stable department id in scope (migration) or name-clash handling | Rename → open request visible to new HOD inbox |

### After launch

| # | Fix | Regression test |
|---|---|---|
| 12 | F-07: in-memory filters → server-side (F-07) | Same regression test as #7 |
| 13 | F-11: internship clash range (single pass) + write budget | 366-day internship → no N sequential DB reads; reject > N class days |
| 14 | F-13: sweep retry PENDING (older than N seconds) | Crash between PENDING and after-commit → sweep retries |
| 15 | F-15: clarify multi-stage semantics in config UI (fallback chain vs staged) | Config UI test |
| 16 | F-04: retention policy on proof files (e.g. 12 months) | Upload, age, verify deletion/retention job |

---

## 9. Not covered

- **No runtime execution.** No tests, no emulator, no live environment. Every claim is a code read. `service.integration.test.ts`, `hierarchy.integration.test.ts`, `proofLater.integration.test.ts`, `hodYear.integration.test.ts` were not run; their assertions could confirm or refute several findings.
- **No dependency on the actual current `firestore.indexes.json` deploy state.** The three required indexes are present in the file, but the deployed indexes in the production Firestore project were not verified (deployment is a separate operator step).
- **Production Firestore / Storage data** was never read or written.
- **The full FMS role system, dashboard pages, and the rest of the attendance module** are out of scope (audit only the module and its interactions).
- **UI behaviour** was read but not driven in a browser (no e2e).
- **Notification delivery** (email, in-app) was traced but not asserted (best-effort, fire-and-forget).
- **`docs/designs/student-permission-proof-after.md` claims the proof-after-event feature is partially implemented with no passing tests.** The code is implemented and active on this branch; the design doc is stale. No test run confirms correctness.
- **The `skipUnactionable` auto-approve path** was traced but not executed — it could not be reached through the create path and no integration test covers it.
