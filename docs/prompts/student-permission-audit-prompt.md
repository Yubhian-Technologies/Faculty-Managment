# Task: production-readiness audit of the Student Permissions module

You are a senior solution architect auditing the **Student Permissions** module of FMS (a multi-college faculty management system). It must be ready for **20,000 students and 2,000 faculty across 4 campuses**.

This module is only about students' permission / on-duty requests. Do not audit the general role system, the Day Scholar Gate Pass, Fee Permissions, staff leave permissions or faculty Attendance Permissions, except where they interact with it.

## Context

Stack: Next.js 16 App Router, TypeScript strict, Firebase Auth, Firestore and Storage through `firebase-admin` on the server, Vercel hosting. All dates of record are IST. Read `CLAUDE.md` before starting.

### What the module does

1. A **student** asks for permission to miss classes for themselves, or a **teacher** (Faculty, HOD, VP, Principal) raises one for a group of up to N students. A group that spans departments or year owners is split into one request per approver.
2. The request picks a category, dates, periods (whole day, chosen periods, or different periods per day) and proof files.
3. It follows a configurable route: Class Incharge, HOD, Vice Principal, Principal. Default is HOD. **The first approval closes the whole request** (`completesAllOnApprove`). Unanswered stages escalate on a timer.
4. Approval writes **On Duty** for those students, dates and periods in the same transaction, then updates attendance sessions that already exist.
5. Some types are **proof-after-event**: approval gives On Duty first, the requester uploads proof later, and an HOD / VP / Principal verifies it (becomes Present), returns it, rejects it (On Duty removed) or marks documents as received.

### Who can do what (intended)

| Actor | Raise | Decide | Review proof | Cancel / revoke | See | Configure |
|---|---|---|---|---|---|---|
| Student | Own only | Never | Never | Own, while open | Own + requests covering them | No |
| Class Representative | As a student | Never | Never | As a student | + approved requests of own section | No |
| Faculty | For any picked students | Only as the recorded Class Incharge | Never | Own | Own + as Class Incharge | No |
| HOD | For students | Own departments / year scope, never own request | Own scope, not own request | Cancel in own scope | Own scope | Department overrides |
| Principal / VP | For students | Any stage, not own request | Any, not own request | Cancel any | Whole college | College rules |
| College Office | No | No | No | No | Whole college, view only | No |
| College Admin | Holds Principal, VP and every HOD role | | | | | |

Revoking an approved request is blocked once its first covered day has passed, except proof-after-event requests whose proof is not decided yet.

### Code map

| Concern | Location |
|---|---|
| Use-case facade | `src/lib/studentPermissions/service.ts` |
| Create, split, clash check, duplicate check | `src/lib/studentPermissions/create.ts` |
| Stages, decision effects, revoke rule | `src/lib/studentPermissions/kind.ts` |
| Who may decide (pure) | `src/lib/studentPermissions/decisionRules.ts` |
| Role constants | `src/lib/studentPermissions/roles.ts` |
| Inbox, lists, visibility | `src/lib/studentPermissions/queries.ts` |
| HOD / year / incharge ownership | `src/lib/studentPermissions/directory.ts` |
| Limits, proof rules, date and period rules | `src/lib/studentPermissions/rules.ts`, `categories.ts` |
| Proof-after-event flow | `src/lib/studentPermissions/proofAfter.ts` |
| Escalation | `src/lib/studentPermissions/escalation.ts`, `src/app/api/cron/permission-escalation/route.ts`, `functions/src/index.ts` |
| Notifications | `src/lib/studentPermissions/notifications.ts` |
| Configuration | `configService.ts`, `configStore.ts`, `ruleSetOps.ts` in the same folder |
| Generic approvals engine + Firestore store | `src/lib/approvals/` |
| On Duty bridge into attendance | `src/lib/studentAttendance/onDuty.ts` |
| API | `src/app/api/college/student-permissions/**` (list, `[id]`, `config`, `options`, `student-lookup`, `section-approved`) |
| Proof upload | `src/app/api/upload/student-permission-proof/route.ts` |
| UI | `src/components/studentPermissions/*`, pages `/student/permissions`, `/panel/student-permissions`, `/hod/student-permissions`, `/principal/student-permissions` |
| Design note for proof-after-event | `docs/designs/student-permission-proof-after.md` |
| Existing tests | `*.test.ts` in `src/lib/studentPermissions/` and `src/lib/approvals/`, plus `src/app/api/college/student-permissions/studentPermissions.route.test.ts` |

API actions on `PATCH [id]`: `APPROVE`, `REJECT`, `CANCEL`, `REVOKE`, `RETRY`, `SUBMIT_PROOF`, `VERIFY_PROOF`, `RETURN_PROOF`, `REJECT_PROOF`, `MARK_DOCS_RECEIVED`.

State: the working tree on `semester-flow` has uncommitted changes to this module, including the new proof-after-event flow. Audit the working tree as it is. Do not stash, reset or discard anything.

## What to audit

1. **Authorization.** Build a matrix of every endpoint and action against every role and check what the server actually allows against the table above. Cover ownership, department and year scope, college and campus isolation, self-approval, and users holding several roles.
2. **State machine.** Every status, effect status and proof status, every legal and illegal transition, and concurrent actions (approve vs cancel, approve vs escalation, double submit, two reviewers).
3. **Attendance correctness.** For every path (approve, revoke, cancel, verify, return, reject, partial failure, retry), check that On Duty / Present / Absent end up right, both for periods already marked and for periods not opened yet. Check percentages and reports.
4. **Edge and base cases.** No class days, holidays for one year or branch only, date of joining, detained / discontinued / promoted students, a student who changes section after approval, no class incharge, no HOD, HOD on leave with a stand-in, department renamed, permission type disabled after submission, internships up to 366 days, groups of the maximum size, IST midnight.
5. **Fallbacks and failures.** What happens when Firestore, Storage or a notification fails at each step. Whether every failure is visible to someone and recoverable.
6. **Privacy and security.** Who can read proof documents (some are medical), who can read other students' requests, upload abuse, ID probing, input validation.
7. **Database.** For every query: index needed and present in `firestore.indexes.json`, documents read per call, unbounded reads, N+1 patterns, limits applied before an in-memory filter, Firestore transaction write limits.
8. **Cache.** What is read repeatedly and could be cached or batched, and what must never be cached.
9. **Scale.** Estimate reads and writes for: 9:00 on a normal day, a college fest with 500 students on duty, and end of semester. State your assumptions. Name what breaks first.
10. **Design quality.** SOLID, coupling to attendance and other modules, and whether a new permission type, approval stage or college policy can be added by configuration without editing code.
11. **UX completeness.** Every state has a screen or message, every actor knows what is waiting on them, nothing can get stuck with no one able to act.

## Leads to verify first

These come from a first read of the code. **None has been proven.** Confirm or refute each one before reporting it, and do not limit the audit to them.

1. `section-approved` GET appears to let any Faculty login pass any department, section and year, with no check that they teach or head it.
2. The same endpoint appears to return whole request objects, including description and proof URLs, to a student Class Representative.
3. Proof URLs carry a permanent download token and are stored with `cacheControl: public`, so a leaked link may stay readable forever.
4. `student-lookup` appears to let any Faculty login list the roster of any section in the college. Decide whether that is intended.
5. Clash and duplicate detection read `listByScope(..., { limit: 300 })`. In a busy department, older overlapping requests may be missed.
6. `listSectionApproved` and the Principal's inbox filter by status or section after a limited fetch, so matching or old pending requests may never appear.
7. If `REJECT_PROOF` succeeds but releasing the attendance sessions fails, the retry sweep may run the *approved* effect instead of the release.
8. `reviewProof` sets `effectStatus: "PENDING"` before running effects. If the function dies in between, the sweep (which looks for `FAILED`) may never pick it up.
9. A proof-after-event request whose proof is never uploaded may leave students On Duty indefinitely. Look for a deadline or reminder.
10. `REVOKE` compares only the date. A same-day revoke after periods have been marked may rewrite attendance already taken.
11. With a route of Class Incharge then HOD, the incharge's approval may complete the request without the HOD ever seeing it. Check against intended behavior.
12. `APPROVE` accepts a `proofLater` override from the client. Check whether a stage approver can use it to bypass a type that requires proof.
13. Clash checking loops day by day, and coverage is written in one transaction. Check a 366-day internship and a 500-student group against latency and Firestore write limits.
14. Request scope is a department **name**. Check what happens to open requests and HOD inboxes after a department rename.

## How to work

- Read the code before judging it. Every finding needs a `file:line` and a concrete failure scenario.
- For anything you rate Critical or High, reproduce it with a temporary test against the real code where feasible, then delete the test. Label each finding **Proven** (you ran it) or **Read** (code reading only).
- Actively try to refute each finding before including it. Drop what does not survive.
- Do not connect to or write to production data. Do not deploy anything.
- **This is an audit. Do not change source code.** Propose fixes; wait for approval to implement.
- `verifySession.ts`, `scope.ts`, `navConfig.ts`, `DataTable.tsx` and `firestore.rules` are protected files. Flag any fix that would need to touch them.

## Deliverable

Write `docs/student-permission-audit.md` containing, in this order:

1. **Verdict**: ready or not ready, in three sentences, with the count of findings by severity.
2. **Findings table**: ID, severity, one-line problem, real-world example, Proven or Read. Then a section per finding with location, cause and fix.
3. **Permission matrix**: role by action, marking where actual differs from intended. Answer explicitly: can an HOD give a permission, and can an HOD revoke one?
4. **End-to-end user flows** as Mermaid diagrams: student request, faculty group request, escalation, proof-after-event, cancel and revoke.
5. **User stories with edge cases**: story, edge case, expected result, handled or gap.
6. **Database, index and cache plan**: exact indexes to add and query changes.
7. **Scale assessment** for the three load scenarios.
8. **Fix plan**: before launch, before all 4 campuses, after launch. Each item with its regression test.
9. **Not covered**: anything you did not verify.
