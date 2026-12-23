---
paths:
  - "src/lib/studentPermissions/**"
  - "src/lib/approvals/**"
  - "src/components/studentPermissions/**"
  - "src/app/api/college/student-permissions/**"
---

# Student permissions (On Duty)

- Lists are query specs (`specs.ts`, `scoping.ts`), never load-then-filter. A new filter shape needs a composite index in `firestore.indexes.json`.
- New requests must carry `buildIndexFields` output; old ones get it from `scripts/backfill-permission-index-fields.mts`.
- Every HOD change and revoke writes `permissionAudit` (create-only) in the same transaction.
- Revoking after a covered day has arrived needs KEEP or REMOVE.
- The first approval closes the request; later stages are escalation levels.
- Proof files are opened by their stored download link (a token link: anyone holding it can open the file, no sign-in). Create / edit / submit-proof accept only files in the ACTING user's own upload folder (`isOwnProofUrl(url, college, uid, ownProofBucket())`).
- A verified permission's Present (a `present:` cover) keeps the mark held before it in `previousStatus` and is locked like On Duty (`isPresentFromCover`, `mergeMarkUpdates`). A rejected proof's retry RELEASES the sessions (`afterApproved`), it never re-applies the duty; `scripts/repair-rejected-proof-on-duty.mts` repairs any left On Duty.
- A department rename moves permissions too (`renameDepartment.ts`, a step of `cascadeDepartmentRename`): request `scope`, `pendingKey`, `payload.ownerDepartment`, `payload.students[].department`, and the config `departments` row (kept, not merged, if the new name already has one). Exact old-name match only; idempotent. For departments renamed earlier: `scripts/repair-renamed-department-permissions.mts` (dry run lists scopes matching no department).
- Integration tests (`*.integration.test.ts`) run on the Firestore emulator in CI (job `emulator`); their dates are relative to today (a request may not start more than 7 days back) and go through `proofUploader.testutil.ts`.
- Full note: `docs/student-permission-overhaul.md`.
- **On Duty COUNTS as held AND attended** (decided 22/12/2026; it used to be left out of both): being away on approved duty must never lower a percentage, and a pending proof must not freeze one. The mark stays "On Duty" for display only. One helper for every report: `isAttendedMark` (`lib/studentAttendance/counting.ts`); never compare `=== "PRESENT"` to decide "attended". The stored tally (`studentAttendanceTally`) counted the old rule, so after deploying run its backfill (`scripts/attendance-tally.mjs backfill ... --apply`) before the figures there agree.
- **Proof due date + reminders** (proof-after-event only): `limits.proofDue` (general) and `proofDueByType` (`{days, remind}`; item, then group, then the level's general rule; department before college, so an HOD the college allows to configure can set their own - same `ConfigPanel`, `setProofDueForType`, `resolveProofDue`). `days` = after the LAST covered day, 0 = no deadline, default 7 + reminders on; the rule is stamped on the request (`payload.proofDue`) when raised, and approval sets `afterProof.dueDate` and `payload.proofOpen = true` (cleared on verify / reject / revoke / withdraw; a RETURN keeps it). The 15-minute `permission-escalation` sweep calls `sendProofReminders` (one equality query per college on `proofOpen`): requester 2 days before, on the day, after (each once); HOD once after (`STUDENT_PERMISSION_PROOF_OVERDUE`). Dedupe = create-only `permissionReminders/{request}_{kind}`. **Never auto-rejects** - the HOD decides. Requests approved before this: `scripts/backfill-proof-due.mts` (dry run first).
- **States and transitions are pure** (`lib/studentPermissions/lifecycle.ts`): `lifecycleOf(request)` gives one of 11 states; `TRANSITIONS` says which action may happen in which state (WHEN); `BUTTONS` / `actionsFor` say which viewer sees which button (WHO). Screens and the server's own "is proof open?" checks (`isProofOpen`) ask this file - never re-derive `status === "APPROVED" && proofLater && afterProof.status ...` inline. A new state or action = one row in `TRANSITIONS` and one in `BUTTONS`, plus a test.
- **UI state lives in hooks**: `useRequestList` (paged query, filters; "Load More", 50 a page; tab badges read 21 and show "20+") and `useRequestActionDialog` (the act-on-a-request dialog); the dialog's wording is `requestActionCopy.ts`.
- **Shared helpers are not in this module**: route plumbing `lib/http/collegeRoute.ts`, `lib/students/loadStudents.ts`, year owners and a HOD's departments `lib/departments/yearOwnership.ts`. Other features (event requests, certificates) import those, never `lib/studentPermissions`.
