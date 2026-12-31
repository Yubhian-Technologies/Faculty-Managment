# Daily College Operations: Production Readiness Audit

Date: 26/12/2026. Branch: `feat/budget-incharge-and-wip` at `246e12b8c`. Paths are under `src/` unless they start with another folder.

## Scope and limits

**Covered:** faculty check-in / check-out, attendance correction and import, student class attendance, leave and substitution, permissions, timetable writes, gate passes, scheduled jobs.

**Depth is not equal.** This is a large part of the application and not every file was read.

| Depth | Areas |
|---|---|
| Read closely | check-in, check-out, proof verification, passkeys, manual mark, attendance import, class attendance open / submit, leave apply / substitute response / HOD and final decisions, attendance sync, late-attendance penalty, permission decision, live roles and session guard, scheduler |
| Write paths checked for concurrency only | leave `[id]` actions, timetable pin / publish, office correction, class adjustments, gate passes, check-in permission, holidays |
| Not reviewed | timetable draft / reset / unpin, attendance permissions, student permissions (audited separately today), most read-only views, the screens |

**Not done:** no route was called, no load test, no emulator tests, no production data or logs read. Each finding comes from reading code and **none was reproduced**. Read volumes in section 4 are quoted from `api-production-readiness-2026-12-26.md`, not measured again.

**Tests run** (attendance, leave, student attendance, timetable, gate pass, student permission folders and the route guard test): 1,364 passed, **1 failed**, 101 skipped. The failure is `lib/timetable/facultySlotsWriters.inventory.test.ts`: `app/api/leave/applications/[id]/report/route.ts` and `lib/studentAttendance/subjectRegisterServer.ts` are not classified. Both only read timetable slots, so it is a bookkeeping gap, but it fails the test job.

## 1. Module Architecture & Execution Flow

### Core purpose

Record who was present (faculty, supporting staff, students), who is away and who covers their classes, against the published timetable.

### End-to-end flow

| Operation | Entry | Validation | Logic and persistence | Side effects |
|---|---|---|---|---|
| Check-in | `POST api/college/attendance/check-in` | session, Sunday / holiday / leave, forgot check-out reasons, face or passkey proof, campus area | transaction on `attendanceRecords/{uid}_{date}` | late penalty, forgot check-out notices |
| Check-out | `POST .../check-out` | early check-out, classes marked, proof, area | merge write | none |
| Correct / import | `POST .../manual`, `.../import` | role and department, edit window, leave | read then write; import uses chunked batches | late penalty, audit, notification |
| Class attendance | `POST`, then `PATCH api/college/student-attendance/[id]` | period window, check-in gate, roster | transaction on `studentAttendance/{assignment}_{date}_{period}`, attendance tally | late-mark notice |
| Leave | `POST api/leave/applications` | type, dates, balance rules, substitutes | guarded transaction | notifications, audit |
| Substitute response | `POST .../[id]/adjustment-response` | is the named person, clash re-check | read then update | notifications |
| Decision | `PATCH .../[id]` | role, stage, department | transaction for status and balance | notify, attendance sync |
| Timetable | `timetable/publish`, `timetable-slots` | owner of the section, rules, clashes | transaction with guard documents | audit |
| Jobs | `functions/src/index.ts` -> `api/cron/*` | `CRON_SECRET` | per college | notifications, messages, archives |

### External dependencies

- Firestore (all state), Firebase Auth and Storage.
- Firebase Cloud Functions as the only scheduler; Vercel as host.
- `face-api.js` (browser), `@simplewebauthn/server`, Treeex (WhatsApp), CCAvenue (payment status job).
- Internal: `lib/auth/verifySession`, `liveRoles`, `lib/departments/scope`, `lib/leave/*`, `lib/notify`.
- In-process caches per server instance (roles 20 s, settings 60 s, rosters). There is no shared cache or message queue.

## 2. Component & File Breakdown

| File / component | Responsibility | Inputs / outputs | State / side effects | Readiness |
|---|---|---|---|---|
| `attendance/check-in/route.ts` | Self check-in | proof, location -> time | transaction, penalty | Ready |
| `attendance/check-out/route.ts` | Self check-out | proof, location -> time | merge write | Ready |
| `lib/attendance/attendanceProof.ts`, `passkeys.ts` | Identity proof | descriptor or signature -> verdict | one-time challenge | Needs Work (S2) |
| `attendance/manual/route.ts`, `lib/attendance/manualMark.ts` | Correct attendance | times, reason -> record | overwrite, audit | **Blocker** (S1, R5) |
| `attendance/import/route.ts` | Historical import | up to 500 rows | batch, penalties | Needs Work (R8) |
| `lib/attendance/closeMissedCheckouts.ts` | Closes days with no check-out | records -> records | writes while reading | Ready |
| `student-attendance/route.ts` | Opens a class sheet | period -> session | transaction | Needs Work (R6, S3) |
| `student-attendance/[id]/route.ts` | Saves / submits marks | marks -> session | transaction, version check, tally | Ready |
| `student-attendance/office-correction/*` | Office correction | marks | transaction, audit | Ready |
| `leave/applications/route.ts` | Apply, list | dates -> request | guarded transaction | Needs Work (P3) |
| `leave/applications/[id]/adjustment-response/route.ts` | Substitute accepts / declines | response | plain update | **Blocker** (R1) |
| `leave/applications/[id]/route.ts` | Cancel, edit, revoke, proofs, decide | action | mixed: transactions and plain updates | **Blocker** (R2) |
| `lib/leave/decisionTx.ts`, `submissionGuard.ts` | Atomic decision and create | - | transaction | Ready |
| `lib/leave/hodStageDecision.ts`, `decideFinalStage.ts`, `attendanceSync.ts` | Effects of a decision | request | writes after commit | Needs Work (R3) |
| `lib/leave/lateAttendancePenalty.ts` | Late count and CL deduction | date | transaction | Needs Work (R7) |
| `leave/permissions/[id]/route.ts` | Decide a short permission | action | plain update | Needs Work (R4) |
| `timetable/publish`, `timetable-slots`, `lib/classAdjustments/server.ts`, `lib/gatePasses/firestoreStore.ts` | Timetable, swaps, gate passes | - | transactions with locks | Ready (concurrency only) |
| `functions/src/index.ts`, `api/cron/*` | Schedules | secret -> report | per-college writes | Needs Work (R9) |

## 3. Single Points of Failure & Reliability Risks

| # | Failure scenario | File and line | Impact | Severity | Concrete fix |
|---|---|---|---|---|---|
| R1 | Two substitutes answer at about the same time. Each rewrites the whole `adjustmentRequests` list from its own earlier read. A cancel in the same gap can also be overwritten, because the response sets `status` again. | `app/api/leave/applications/[id]/adjustment-response/route.ts:50`, `:170` | Silent bug: an acceptance is lost and the leave stays waiting; a cancelled leave can return to pending | High | Read, check status and write in one transaction |
| R2 | The requester edits a leave while the approver approves it. The edit writes `status` back to pending with no check, after the balance was already charged. The substitute and coverage updates are unguarded too. | `app/api/leave/applications/[id]/route.ts:658` (also `:448`, `:769`) | Data corruption: balance charged on a request that looks undecided, and it can be charged again | High | Do each in a transaction that checks `status` and `updatedAt`, as `decisionTx.ts` does |
| R3 | The approval commits, then notifying substitutes or the attendance sync fails or the function times out. A retry gets "already decided". | `lib/leave/hodStageDecision.ts:126`, `lib/leave/decideFinalStage.ts:117` | Silent bug: approved leave with no On Leave days, so reports show Absent | High | Mark the request `attendanceSynced`, and let a scheduled job redo any that are missing (the sync only adds missing days, so repeating it is safe) |
| R4 | Approve, reject and cancel of one permission arrive together. The status check and the update are separate. | `app/api/leave/permissions/[id]/route.ts:49`, `:93` | Silent bug: last writer wins, both people told different results | Medium | Transaction with the status check |
| R5 | A person checks in while their HOD marks the same day. The mark read "no record" earlier and then writes without merge. | `lib/attendance/manualMark.ts:42`, `:86` | Data loss: the verified check-in and its proof are replaced | Medium | `create()` in a transaction, falling back to update |
| R6 | Two faculty who share a class open it at the same moment. The "already open" and lab clash checks run before the transaction, which locks only their own sheet. | `app/api/college/student-attendance/route.ts:272`, `:287` | Data: the period is counted twice for students | Medium | A guard document per section, date, period and lab batch, read and written in the transaction |
| R7 | Late penalty dates depend on who wrote them. Self check-in passes a date at local midnight; correction and import pass IST midnight, which is the previous day on a UTC server. | `lib/leave/lateAttendancePenalty.ts:11`, `:35` | Silent bug: a late mark on 01/01 counts in the previous year; reversal can pick the wrong deduction | Medium | Derive year and day key with `istDateKey`, and normalise existing records |
| R8 | A 500-row import times out during the late-penalty loop. A re-run skips the existing records. | `app/api/college/attendance/import/route.ts:258` | Silent bug: CL deductions never applied | Medium | Record "penalty applied" per row and make the re-run finish them |
| R9 | A college fails in the semester-close job: the route still answers 200. The payment status, proof reminder, WhatsApp and sports jobs only log their failures. | `app/api/cron/semester-close/route.ts:37`, `functions/src/index.ts:76`, `:127` | Silent bug: nobody learns that the job failed | Medium | Answer 500 when `failed > 0`, and throw from each job as the attendance sweep does |
| R10 | A notification write fails and the error is discarded without a log. | `lib/notify.ts:33` | Silent bug: an approver never hears of a request | Medium | Log it with type and recipient, and count it |

## 4. Performance & Scalability Bottlenecks

Behaviour under load is estimated from the code. No load test was run, so no figure for 10,000 concurrent users is given.

| # | Type | Location | Behaviour under high load | Optimisation |
|---|---|---|---|---|
| P1 | Unbounded read | `app/api/college/attendance/report/route.ts:204`, `:207` | A unit's report reads that unit's whole history; the all-staff report reads every record when date keys are not stamped. Cost grows every day. | Filter by `dateKey`; confirm the date-key backfill has run everywhere |
| P2 | Heavy per-request work | `student-attendance/late-mark`, principal and HOD dashboards, `attendance/report` | The earlier audit measured 228, 2,411, 1,313 and 1,387 reads per request | Cache per person or college, expire on write |
| P3 | Unbounded read | `app/api/leave/applications/route.ts:152`, `:308` | All approved leave of the college, forever | Add a date floor and page |
| P4 | Whole collection | `app/api/college/attendance/import/route.ts:109` | Every user document, students included, read per import | Query the importable roles only |
| P5 | Repeated calls | `hooks/useAuth.ts` | The earlier audit counted 45,398 `POST api/auth/session` calls in 3 hours | One shared listener |
| P6 | Per-instance cache and limits | `lib/security/rateLimit.ts`, role and settings caches | Limits and caches do not hold across instances. Check-in, marking and leave routes have no limit. | A firewall limit at the host; a shared cache for the heaviest reads |
| P7 | Sequential loop | `api/cron/semester-close` and similar | Colleges run one after another with the platform's default time limit | Set `maxDuration`, or run one college per call |

## 5. Security & Compliance Gaps

| # | Gap | Location | How it could be abused | Remediation |
|---|---|---|---|---|
| S1 | **Self-correction.** The correction route never checks that the target is not the caller. An HOD who holds the seat on a faculty login passes as "faculty in my department". | `app/api/college/attendance/manual/route.ts:124` | An HOD marks their own check-in and check-out for today from anywhere, with no face, phone or location check. The audit log records it. | Refuse `facultyId === session.uid`; the Principal / VP corrects an HOD. Decide the same for past-date self-import. |
| S2 | Face proof can be replayed, and location is what the browser reports. The code says so itself. | `lib/attendance/attendanceProof.ts:20` | A script posts a saved descriptor and campus coordinates | Require the passkey method where this matters |
| S3 | "Marked offline" is a claim from the browser and extends the marking window to midnight. | `lib/studentAttendance/offlineMark.ts:14`, `app/api/college/student-attendance/route.ts:204` | Faculty mark a missed class later by adding the `offline` field, without the late-marking reason | Require `markedAt` inside the period window, and list these for the HOD |
| S4 | Any staff member of a college can read every attendance record and student session directly with the browser SDK, if the deployed rules match the file. | `firestore.rules:475`, `:599` | Colleagues' check-in locations and reasons are readable outside the app's role checks | Make both server-only after checking no screen reads them directly |

No secret exposure or personal data in logs was found in the files read. That is not a full search.

## 6. Production Readiness Scorecard & Sign-Off

**Overall status: CONDITIONAL.** The normal flows are well guarded: check-in, marking, decisions, timetable pinning and gate passes use transactions. The risks are in the paths that were left without one, and in one authorisation gap.

### Top 3 blockers

1. **R1 and R2:** leave requests can be overwritten by concurrent actions.
2. **S1:** an HOD can write their own attendance without proof.
3. **R3:** an approval can leave attendance unrecorded with no retry.

Also fix the failing test before the next merge.

### Missing observability

- No error tracking service was found; failures go to `console.error` only.
- No alert for a failed or missed scheduled job (`payment-status`, `od-proof-reminders`, `whatsapp`, `sports-reminders`, `semester-close`).
- No counter for: failed notifications, failed attendance sync, failed late-penalty writes, 409 conflicts, refused proofs.
- No structured request log with college, route, user id and duration. Only read counts are logged today.
- No reconciliation reports for: approved leave without On Leave days, two sessions for one section and period, leave balance against approved requests.
