# Hiring Module: Production-Grade Redesign

*   **Author:** (draft for GurunadaRao)
*   **Status:** Draft for review, nothing built yet
*   **Date:** 2026-12-08
*   **Builds on:** `docs/hiring-module-report.md` (what exists today and the 7.x findings)
*   **Pattern to copy:** `src/lib/gatePasses/` (ports and adapters, pure rules, one store contract test, in-memory fake). See `docs/designs/day-scholar-gate-pass.md`.

--------------------------------------------------------------------------------

## 1. Verdict first

The module works end to end, but its rules live in 12 route files that each read Firestore, check roles, write, notify and audit in one function. That is why the same rule is enforced in one place and missed in another (report 7.1 to 7.6). The fix is not more checks in the routes. It is moving the rules into one tested domain layer and making the routes thin.

One honest caution on goal (a), "fully flexible": unlimited flexibility (a generic workflow builder) is the main way this rewrite could fail. It multiplies states, tests and edge cases. This design offers **bounded flexibility**: a per-college config for the things colleges actually differ on (section 5). Anything beyond that waits for a real second customer.

--------------------------------------------------------------------------------

## 2. Goals mapped to mechanisms

| Goal | Mechanism | Section |
|---|---|---|
| a. Flexible | Per-college `hiringConfig` (stages on/off, approvers, panel rules, offer expiry), snapshotted onto each request at creation | 5 |
| b. Reads and schema optimised | Indexed queries with cursors instead of full-collection reads, denormalised summaries, counters, PII split, claim docs for uniqueness | 6 |
| c. State management | One transition table per aggregate, optimistic `version`, transactions, idempotency keys. On the client: TanStack Query for server state, Zustand only for UI state | 4, 7 |
| d. SOLID | Pure `domain/`, `ports`, `adapters`, `service`, thin `http` | 3, 8 |
| e. Interoperable | Versioned zod DTOs shared by server and client, domain events, ports for email / storage / PDF / provisioning, Excel and CSV in and out | 9 |
| Edge cases | Failure catalogue with a decided behaviour for each | 10 |

--------------------------------------------------------------------------------

## 3. Target architecture

```
src/lib/hiring/
  domain/                 pure, no Firebase, no Next, no clock calls
    types.ts              entities and value objects
    transitions.ts        one table per aggregate: from, action, to, who, guards
    rules.ts              screening, shortlist, panel, offer, decision rules
    config.ts             HiringConfig + defaults + validate
    events.ts             domain event types
  ports.ts                VacancyStore, CandidateStore, ApplicationStore, BatchStore,
                          OfferStore, AccountRequestStore, Clock, Ids,
                          Notifier, Audit, Mailer, FileStore, PdfRenderer,
                          FacultyProvisioner, EventSink
  service/                use cases, one file per aggregate
    vacancyService.ts     raise, decide, cancel, reopen
    candidateService.ts   add, import, dedupe, merge
    applicationService.ts attach, screen, shortlist, decide
    batchService.ts       propose, decide, setup, advance, score
    offerService.ts       issue, respond, expire, withdraw
    onboardingService.ts  documents, joining letter, appointment, account request
  adapters/
    firestore/*Store.ts   transactions, locks, projections
    memory/*Store.ts      fakes for tests
    mailer, storage, pdf, provisioner adapters
  http/                   auth + zod parse + service call + error mapping
  wiring.ts               the only file that knows concrete adapters
src/app/api/college/...   each route becomes about 15 lines
```

The existing `facultyProvisioning.ts`, `offerLetterDecision.ts` and `candidateImport.ts` move behind these ports. They are good code; they just get called from one place.

Strangler approach: keep every current URL and response shape. Routes call the new services one aggregate at a time. Nothing in the UI changes until the last phase.

--------------------------------------------------------------------------------

## 4. State management (server)

### 4.1 One transition table per aggregate

Today statuses are scattered: application has `status` + `currentStage` + `isShortlisted` + `hasArrived` + `screening`, and the batch overloads `status` (approval decision, then COMPLETED). Proposed explicit machines:

**Vacancy:** `DRAFT? -> PENDING -> APPROVED | REJECTED | CHANGES_REQUESTED`, then `APPROVED -> FILLED | CANCELLED | ON_HOLD`. `FILLED` is derived from the counter (`openPosts == 0`), not set by hand. `MODIFIED` becomes `CHANGES_REQUESTED`, with an explicit resubmit action.

**Application (one field, `stage`):**
`APPLIED -> SCREENED_OUT | SHORTLISTED -> IN_BATCH -> ARRIVED -> INTERVIEWED -> SELECTED | REJECTED -> OFFERED -> ACCEPTED | DECLINED | EXPIRED | WITHDRAWN -> DOCS_VERIFIED -> APPOINTED -> ONBOARDED`.
`isShortlisted`, `hasArrived`, `currentStage` and `status` are kept as derived read-only fields for old readers during migration, then dropped.

**Batch:** the 7 phases as today, plus `CANCELLED`. `status` stops doubling as the phase.

**Offer:** `ISSUED -> ACCEPTED | DECLINED | EXPIRED | WITHDRAWN`. `DRAFT` and `GENERATED` are removed (nothing creates them).

Each transition row: `{ from, action, to, allowedRoles(config), guards[], effects[] }`. The service runs: load, `canTransition`, apply, write, emit events, in one transaction. Illegal transitions (report 7.2, 7.6) become impossible rather than checked ad hoc.

### 4.2 Concurrency and idempotency

- Every aggregate carries `version`. Writers send `expectedVersion`; a mismatch returns 409 (same convention as `studentFees`, `midMarksSheets`).
- Multi-document effects that must be atomic go in **one transaction**: decision + vacancy counter + batch completion check; offer response + application stage + faculty status.
- "At most one" rules use **lock docs** like `gatePassLocks`: `offerLocks/{applicationId}`, `appointmentLocks/{applicationId}`, `accountRequestLocks/{offerId}`, `candidateKeys/{emailLower}` and `candidateKeys/{phone}` (per college, same idea as `studentMobileKeys`).
- Create calls accept an `Idempotency-Key`; a retry returns the first result.
- Side effects that can fail (email, notification, audit) never run inside the transaction. They go to the event sink after commit (section 9), so a failed email cannot undo a decision and cannot be lost silently.

### 4.3 History

`history[]` is append-only per aggregate but capped (say 50) with older entries rolled into the audit log, so a document never nears the 1 MB limit.

--------------------------------------------------------------------------------

## 5. Flexibility: bounded per-college config

`colleges/{c}/settings/hiring` (same shape as `attendancePosting`: cached 60 s, missing means today's behaviour, so nothing changes until a college opts in):

| Setting | Default (today) | Why a college would change it |
|---|---|---|
| `requestApprovers` | Principal, VP, College Admin | A college where the VP does not approve |
| `requireScreening` | off (HR optional) | Colleges without an HR seat |
| `demoStage` | by category (teaching offline only) | Some colleges do no demo class |
| `studentFeedback` | on with demo | Turn off anonymous feedback |
| `panel` | min 2, HOD required, defaults Principal + VP | Min size, recusal rule |
| `scoringForm` | current `panelScores` set | Different criteria per college |
| `decisionBy` | Principal | Management sign-off above a salary |
| `requireNegotiation` | on | Fixed-scale colleges skip it |
| `offer.expiryDays` | none | Offers that lapse |
| `offer.requireBioData` | on | When bio-data is collected |
| `onboarding.documents` | per batch | Default checklist |
| `onboarding.requireJoiningLetter` | on | Skip the signed scan |
| `onboarding.accountRequestBy` | Office then Webmaster | Self-service college |

Rules:
- The config is **snapshotted onto the vacancy at creation** (`configSnapshot`, versioned). Editing the setting never changes an in-flight hiring, the same way certificate types snapshot their flow.
- The transition table reads the snapshot, so "flexible" is data, not new code paths.
- Config is validated by `validateHiringConfig` (pure, tested). It cannot be set to a combination that deadlocks (for example no one allowed to approve).

--------------------------------------------------------------------------------

## 6. Reads and schema

### 6.1 What is wrong today (measured by reading the routes)

| Read | Problem |
|---|---|
| `vacancy-requests` GET, `candidate-applications` GET, `hiring-batches` GET | Read the **whole collection** ordered by `createdAt`, then filter in memory. Cost grows with all history |
| `candidates` GET (HOD) | Reads all candidates **and** all applications to decide visibility |
| `hr/overview` | Reads 4 whole collections on every dashboard load |
| `offer-letters` GET | Fine, but the Office page then fetches all applications, candidates, batches, appointments and account requests to join them in the browser |
| Pipeline pages | N whole-collection fetches joined client-side |
| Candidate documents | `bioData` (Aadhaar, PAN) sits in the same document as list fields, so every list read carries PII |

### 6.2 Proposed changes

1. **Query by field, paginate.** Every list route takes filters and a cursor and uses an equality or `in` query (the repo already avoids composite indexes where it can). Default page 50. Indexes needed are listed per query in the implementation plan; existing `hiringBatches` and `candidateApplications` indexes are reused where they match.
2. **Denormalised summaries on the application** (written by the service in the same transaction as the source change): `candidateName`, `candidateEmail`, `candidatePhone`, `vacancyPosition`, `vacancyDepartment`, `hodUid`, `batchStatus`, `offerStatus`, `offerId`. This removes the browser-side joins for the pipeline and Office pages.
3. **Counters, not scans.** `vacancyRequests.counts = { applied, shortlisted, inBatch, selected, offered, accepted }` and `openPosts` maintained transactionally. `hr/overview`, the careers page and the Principal's "Waiting for You" read these.
4. **A small per-college `hiringSummary` document** (open requests, pending decisions, interviews this week, offers waiting) updated by the service after commit, with a 60 s cache as the other dashboards use. Dashboards stop reading collections.
5. **Split PII.** `candidates/{id}` keeps contact and resume. `candidates/{id}/private/bioData` holds bio-data and certificates. A separate guard (batch panelists, HOD of the request, HR, Principal, Office) governs the private doc. List reads never touch it.
6. **Uniqueness by claim docs** (section 4.2) so dedupe is a transaction, not a scan.
7. **Bounded arrays.** `batch.applicationIds` is kept (max about 60 per batch, enforced) but the source of truth for "who is in this batch" is the application's `batchId`, so edits cannot drift (report finding on sync).
8. **Field projection** (`select`) on list routes; detail routes return the full document.

### 6.3 Migration (additive first)

1. Add new fields and docs alongside the old ones; the services write both.
2. `scripts/backfill-hiring-v2.mjs`: dry run by default, writes a backup row per document, idempotent, reports duplicates (candidates with the same email or phone), orphans and impossible states. Same conventions as `backfill-student-mobile-keys.mjs`.
3. Readers switch per college behind an env list (like `FACULTY_SINGLE_SOURCE_COLLEGES`); empty means old behaviour.
4. Drop old fields only after a release with no readers (grep-verified).
5. `firestore.rules` and indexes are deployed by hand; the plan lists each rule and index change separately so they can be reviewed and deployed first.

--------------------------------------------------------------------------------

## 7. State management (client)

Today the pages fetch in `useEffect`, hold copies in `useState`, and re-join data by hand. Proposed:

- **TanStack Query for all server state**, one hook file per aggregate: `useVacancies(filters)`, `useApplication(id)`, `useBatch(id)`, `useOffer(id)`. Query keys come from one `hiringKeys` factory.
- **Mutations invalidate by key** and return the new `version`, so a stale form shows "changed by someone else" on a 409 instead of overwriting.
- **No optimistic updates** on approvals, decisions and offers (money and legal effect). Optimistic only for harmless toggles (shortlist).
- **Zustand only for UI state**: table filters, wizard drafts (new request, new batch), selected rows. Wizard drafts persist to `localStorage` keyed by user so a refresh does not lose a long form.
- **One status presenter** (`stageLabel`, `stageColor`, `nextActionFor(role, aggregate)`) used by every board, replacing `getDetailedHiringStatus` re-derivation in each page.
- **Shared components** for what is duplicated today across HOD / Principal / Office / Accounts boards: one `PipelineBoard` that takes a role view config instead of 4 near copies.
- **Errors:** one mapper from the API's error code to the UI message (the repo's "Unable to ..." wording), so pages stop swallowing `res.ok` failures with a generic toast.

--------------------------------------------------------------------------------

## 8. SOLID, concretely

| Principle | Today | After |
|---|---|---|
| Single responsibility | A route validates, authorises, reads, writes, notifies and audits | `http` parses and authorises, `service` decides, `store` persists, `notifier` and `audit` react to events |
| Open / closed | A new stage means editing several routes and pages | A new stage is a row in the transition table plus a config key |
| Liskov | Not applicable to the routes; stores have no common contract | Memory and Firestore stores pass the same `storeContract` test, so one can replace the other |
| Interface segregation | Routes import `firebase-admin` directly | Services depend on narrow ports (`Notifier`, `Mailer`, `FacultyProvisioner`), not on the SDK |
| Dependency inversion | Concrete Firestore and SMTP everywhere | `wiring.ts` is the only place that picks adapters; tests wire fakes |

--------------------------------------------------------------------------------

## 9. Interoperability

- **Typed contract:** zod schemas in `domain/dto.ts` for every request and response. The client types are `z.infer` of the same schemas. One source, no drift (today `FacultyAccountRequest` already drifts from what the route stores).
- **Response envelope and error codes:** `{ data }` or `{ error: { code, message } }` with stable codes (`ILLEGAL_TRANSITION`, `STALE_VERSION`, `DUPLICATE_CANDIDATE`, `OFFER_EXISTS`). Existing messages stay for current clients.
- **Domain events** (`VacancyApproved`, `CandidateShortlisted`, `BatchApproved`, `InterviewRescheduled`, `CandidateSelected`, `OfferIssued`, `OfferResponded`, `HireCompleted`) written to `hiringEvents/{id}` in the same transaction as the change (transactional outbox). A small dispatcher (the existing cron pattern: `api/cron/hiring-events`, Bearer `CRON_SECRET`) delivers them to adapters: in-app notifications, email, audit, and optional webhook. Failed deliveries retry with backoff and show on an admin view, so nothing is silently lost.
- **Integration seams with the rest of the app:**
  - `FacultyProvisioner` port: today's `provisionFacultyFromOffer` and `linkFacultyToExistingAccount`, so a different identity provider is a new adapter.
  - Payroll: on `HireCompleted`, an optional adapter seeds `employeePay` from the accepted CTC (off by default).
  - Teaching: `pendingTeachingPreference` already exists; keep it as the hand-off.
  - Roles: approver roles come from the config and `activeDelegatedRoles`, so College Admin and delegation keep working.
- **Import and export:** candidate Excel import stays; add export of the pipeline and the candidate pool (CSV and Excel) through `lib/attendance/tableExport`, so HR can use external tools.
- **Public links:** replace bare `collegeId/offerId` URLs with signed, expiring tokens (section 10, rows P1 to P4).

--------------------------------------------------------------------------------

## 10. Edge cases and failure modes

Each row names a failure and the behaviour the design commits to. "Today" is from the code review; "?" means I did not verify it.

### A. Concurrency and duplicates

| # | Failure | Today | Decision |
|---|---|---|---|
| A1 | Two users send an offer for the same candidate at once, or one double-clicks | Two `SENT` offers | `offerLocks/{applicationId}`; second call returns the first offer (idempotent) |
| A2 | Principal approves while HOD edits the batch panel | Last write wins | `version` check; the loser gets 409 and the fresh data |
| A3 | Two decisions on the last open post | Counter read then written separately, can go below zero or double-count | Transaction: decision and counter together; approving beyond `openPosts` is refused unless the Principal chooses "over-hire" with a reason |
| A4 | Same person added twice (email case, spaces, second phone) | No check on manual add or careers | Normalised `candidateKeys` claim on email and phone; duplicates offer "use existing" or "merge" |
| A5 | Candidate applies on careers to 3 posts | Each creates a new candidate | One candidate, three applications; the one-active-application rule then decides which proceed |
| A6 | HR and HOD both schedule the same candidate | Handled by batch transaction | Keep; add the same check on `applicationIds` edits |
| A7 | Stale tab resubmits an old decision | Terminal-state check only | `expectedVersion` on every write |

### B. Partial failure and atomicity

| # | Failure | Decision |
|---|---|---|
| B1 | Decision saved, vacancy counter update fails | Same transaction (A3) |
| B2 | Firebase Auth user created, Firestore batch fails | Already compensated by `withAuthUser`; keep and add a test that injects the failure |
| B3 | Login created, `facultyAccountRequests` update fails | The request stays `SUBMITTED` while a login exists; a retry finds `facultyMembers.candidateId` and reports `already_exists` (works today). Add a reconcile job that lists such cases |
| B4 | Email provider down during invitations | Today stops reporting after a partial send, and every re-send emails everyone again. Track per-candidate `invitedAt`; "Resend" targets only the failed |
| B5 | Notification or audit write fails | `writeAuditLogSafe` swallows it. Move both to the event dispatcher with retry and a dead-letter view |
| B6 | PDF or upload succeeds, record write fails (or the reverse) | Write the record first with `fileStatus: PENDING`, then confirm; sweep PENDING files older than a day |
| B7 | Serverless timeout during a bulk import | Chunk server side (already 100 rows for students); store progress per chunk with a run id |

### C. State and process

| # | Failure | Decision |
|---|---|---|
| C1 | Candidate declines or never answers the offer | Offer `EXPIRED` after `expiryDays` (cron). The post reopens (`openPosts + 1`) and the next shortlisted candidate can be promoted (waitlist) |
| C2 | Selected candidate withdraws before the offer | `WITHDRAWN` stage with a reason; the post reopens |
| C3 | Offer accepted, candidate never joins | `NO_SHOW` action by the Office after the joining date; the faculty record (status set to `ACTIVE` on acceptance) must go back to a non-active state so they do not show in attendance. Today nothing handles it |
| C4 | Request cancelled or put on hold while batches and offers exist | Cancel is refused with a list of what is open, or cascades with explicit confirmation (withdraw offers, notify candidates) |
| C5 | Batch rejected or the last candidate removed | Batch moves to `CANCELLED`; candidates return to `SHORTLISTED` |
| C6 | Interview rescheduled after invitations | Mark `invitationsStale`; one click re-sends; panel and HOD notified (partly done for HR) |
| C7 | Interview date passes with no one opening the session | Nightly flag "interview overdue" on the HR and HOD dashboards |
| C8 | Panel member resigns, goes on leave, or conflicts (related to a candidate) | Recusal action per candidate; minimum panel size re-checked; scoring excludes recused panelists |
| C9 | HOD changes mid-cycle | Ownership by department scope, not login id (report 7.5); open batches follow the department |
| C10 | A candidate is a former or current employee | Provisioning already offers `LINK_EXISTING_ACCOUNT`; add a lookup at candidate creation that warns when the email or phone matches a faculty or staff record |
| C11 | Joining date earlier than the acceptance date, or already past | Server rule using IST (`istDateKey`), not UTC; the Principal can extend with a reason |
| C12 | Offer CTC differs from the negotiated salary | The offer pre-fills from the application snapshot; a different value needs a reason and is flagged to the Principal |
| C13 | Principal unavailable | Delegation already covers VP and College Admin; the config's `decisionBy` must always include a fallback role |
| C14 | Re-hire after rejection or after leaving | A new application is allowed (rejected ones do not block); history of the earlier attempts is shown on the candidate page |

### D. Security and privacy

| # | Failure | Decision |
|---|---|---|
| D1 | Every faculty login can list candidates and read bio-data | Candidate and application reads limited by role and relationship (panelist of that batch, HOD of that department, HR, Principal, Office); PII in the private sub-document |
| D2 | Public offer link guessable or shareable | Signed token with expiry (JWT or HMAC like `sessionToken.ts`), one use for the decision; GET shows no CTC until the token is valid |
| D3 | Public form accepts oversized or unexpected JSON | zod schema with max lengths and allowed keys; reject unknown fields; cap certificate count and verify URLs point into the college's storage folder (as careers already does for resumes) |
| D4 | Rate limiting is per server instance (in-memory) | On Vercel each instance has its own counter, so the limit is weak. Move to a Firestore or edge counter for the public routes |
| D5 | Student feedback stuffing | Per-candidate rotating QR token (valid while the demo is open), one submission per device cookie, per-batch cap |
| D6 | Storage download tokens never expire (resumes, joining letters) | Serve files through an authenticated route that issues short-lived signed URLs |
| D7 | File type spoofing on upload | Check magic bytes, not only `file.type`; size caps already exist |
| D8 | Initial password stored in plaintext until revealed | Prefer a set-password email link; if the reveal flow stays, encrypt at rest (as `workingKeyEnc` does) and expire after 24 h |
| D9 | Data retention | Config `retentionMonths` for rejected candidates; a cron anonymises bio-data and resume. India's DPDP Act is the likely driver: confirm with the college's counsel |
| D10 | Audit gaps | Offer send, offer status change and application create have no audit row; the event dispatcher writes one per domain event |

### E. Scale and platform limits

| # | Limit | Decision |
|---|---|---|
| E1 | Firestore batch cap 500, `in` cap 30, document 1 MB | `ChunkedBatch` for fan-out; chunk `in` lists; cap arrays and `history`; large attachments stay in Storage |
| E2 | Notification fan-out to all Principals per event | Resolve recipients once per event; use the summary doc for counts |
| E3 | Cold-start cost on whole-collection reads | Removed by section 6 |
| E4 | `new Date()` and UTC date strings | All business dates through `istDateKey` / `nowInIndia`; stored as `YYYY-MM-DD` strings plus Timestamp where an instant matters |
| E5 | Employee ID allocation race | `nextEmployeeId` must be transactional; add a test with concurrent calls (I did not read its implementation) |
| E6 | Emulator and production behave differently (indexes, rules) | Store contract test runs on the emulator in CI for the new stores |
| E7 | Multiple colleges, TEST vs MAIN category | All queries scoped by college; candidate pools never cross colleges; uniqueness claims per college (not global, unlike student mobile numbers) |

--------------------------------------------------------------------------------

## 11. Test strategy

1. **Pure tests** for `transitions`, `rules`, `config` (table-driven; every illegal transition asserted).
2. **Store contract test** (`storeContract.ts` style) run against the memory fake and the Firestore emulator.
3. **Service tests** on fakes: each use case, plus **fault injection** (store throws after N writes, mailer fails, clock at 00:30 IST) for section 10's B and C rows.
4. **Route tests** per route: role matrix, the 401, 403, 404, 409 paths, and response shape parity with today's routes (golden files recorded before the refactor).
5. **Guard inventory:** `routeGuards.inventory.test.ts` already proves every mutating route has a role guard; keep it green.
6. **Concurrency tests** on the emulator: parallel offers, parallel decisions on the last post, parallel candidate adds with the same email.
7. **Characterisation tests first** (Phase 0), so the refactor is checked against current behaviour, including the buggy cases we decide to keep or change on purpose.
8. One Playwright journey: request, approve, candidate, batch, decision, offer, accept, account (needs the seeded non-prod environment).

--------------------------------------------------------------------------------

## 12. Rollout plan

| Phase | Content | Risk | Exit check |
|---|---|---|---|
| 0 | Characterisation and golden tests on the current routes | Low | Tests pass on current code |
| 1 | `domain/`, `ports`, memory store, services for offer and appointment first (highest-risk findings 7.1, 7.2), Firestore adapter, routes become thin | Medium | Golden tests unchanged; new rules tests green |
| 2 | Vacancy, application, batch services; uniqueness locks; counters; backfill script (dry run) | Medium | Backfill report reviewed; counters match a full recount |
| 3 | Read optimisation: paginated queries, summaries, PII split, indexes and rules (deployed first) | Medium to high | Read counts per page down (measure before and after) |
| 4 | Per-college config and snapshot; transition table reads it | Medium | Default config reproduces today's behaviour exactly |
| 5 | Events, dispatcher, webhook adapter, signed public tokens | Medium | Fault-injection tests green |
| 6 | Client: query hooks, one board component, error mapper | Low to medium | Pages visually unchanged; fewer requests |

Every phase ships behind a per-college env list (empty means the old path) so each can be turned off by removing an id and restarting. Phases 1 to 2 are enough to close every data-integrity finding in the report.

**Protected files** (CLAUDE.md): this plan does not require changing `verifySession.ts`, `scope.ts`, `DataTable.tsx` or `academicStructure.ts`. It does need `firestore.rules` and `firestore.indexes.json` changes (deployed by hand) and new `navConfig.ts` entries only if a new page is added. Those need your approval when we get there.

--------------------------------------------------------------------------------

## 13. Decisions I need from you

1. **Flexibility ceiling:** is the config list in section 5 enough, or does a college really need to define its own stages? (I recommend the bounded list.)
2. **Rewrite style:** strangler (recommended, route by route) or a parallel new module `hiring-v2` with a cutover? The strangler is safer for live colleges; the parallel one is cleaner but doubles the surface.
3. **Over-hiring:** may the Principal select more candidates than open posts? (A3)
4. **Waitlist:** should a declined or expired offer auto-offer the next shortlisted candidate, or only notify HR? (C1)
5. **Retention:** is there a retention period for rejected candidates' data? (D9)
6. **Email password hand-off:** keep the one-time reveal, or move to a set-password link? (D8)
7. **Scope:** college hiring only, or also the unused location-level hiring screens (`/hr-admin`, `/administration`)? I assumed college only.
8. **Where to start:** I suggest Phase 0 plus Phase 1 for offers and appointment letters, since those hold the worst gaps.
