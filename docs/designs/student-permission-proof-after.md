# Student Permissions: Proof After the Event

*   **Status:** Draft, not built
*   **Date:** 2026-12-14

## 1. Problem

A student goes to a 3-day hackathon. The HOD approves the request. The certificate only exists after the event. Today the approval marks the periods **On Duty** at once, and nothing ever checks that the student attended.

## 2. Today

*   A permission type has a **Proof required** switch (`proofRequired` / `proofByType`, college and department level). It only controls whether a file must be attached when the request is raised ([rules.ts](../../src/lib/studentPermissions/rules.ts)).
*   Approval writes On Duty coverage in the same transaction and updates sessions already taken ([kind.ts](../../src/lib/studentPermissions/kind.ts), [onDuty.ts](../../src/lib/studentAttendance/onDuty.ts)).
*   An On Duty class counts as neither held nor attended.
*   An approved request can be revoked only before its first day.
*   A partial test describes this feature: [proofLater.integration.test.ts](../../src/lib/studentPermissions/proofLater.integration.test.ts). None of it is implemented.

## 3. Requirements

1.  A student raises a request with or without proof. The HOD approves it.
2.  A permission type can be set to **Proof After the Event** in the permission settings.
3.  When approving, the approver can set or clear it for that one request.
4.  While proof is outstanding, no attendance is given.
5.  After the event the student uploads proof (certificate etc.) and the HOD accepts or returns it. Only accepting gives attendance.
6.  The HOD can also close it by marking the documents as received, without an upload.

Out of scope: due dates, reminders, automatic rejection, per-student verification inside a group request.

## 4. Design

### 4.1 Setting

`PermissionLimits.proofLaterByType` (type or group id to true / false), resolved like `proofByType`: department before college, item before group. Missing = off, so current behaviour is unchanged. In [ConfigPanel.tsx](../../src/components/studentPermissions/ConfigPanel.tsx), a **Proof After the Event** switch sits beside **Proof required**. With it on, attaching a file when raising is optional.

### 4.2 The request

`payload.proofLater: boolean` is copied from the setting when the request is raised. The final approval may send `proofLater: true | false`, which replaces it.

`payload.afterProof`: `{ status: "PENDING" | "SUBMITTED" | "RETURNED" | "VERIFIED", files[], submittedAt, decidedBy, decidedAt, remark }`, present once an approved request has `proofLater`.

The request's status stays `APPROVED`. The approvals engine's statuses are not changed.

### 4.3 Flow

| Step | Who | Attendance |
| --- | --- | --- |
| Approve (proof later) | Approver | Nothing written. Classes stay as faculty mark them. |
| Upload proof | Requester | Nothing |
| Return, with a remark | HOD of the department, Principal, Vice Principal | Nothing. Student uploads again. |
| Accept proof, or Mark Documents Received | Same | Covered periods given (4.4) |
| Cancel or revoke while outstanding | Requester cancels; HOD revokes | Nothing to undo; allowed after the first day |

### 4.4 What is given

Accepted proof marks the covered periods **Present**.

This differs from a normal approved permission, which marks **On Duty**. It needs a second kind of coverage in `onDuty.ts`: submitted sessions change Absent to Present and their present counts and attendance tally are rebuilt; sessions marked later for those dates are pre-marked Present. See open question O1.

### 4.5 While proof is outstanding

*   Another request by the same student for the same periods is refused. The check today reads On Duty coverage and pending requests, so it must also read approved requests awaiting proof.
*   The class feed and lists show **Proof Pending**, not On Duty, so faculty mark attendance normally.
*   The HOD inbox lists requests whose proof is submitted, and has a list of those still waiting.
*   The student sees **Upload Proof** on their request.

### 4.6 Guards

*   Upload: the requester only, files from this module's own upload, approved request with `proofLater`, status PENDING or RETURNED.
*   Accept, Return, Mark Received: never the requester. Accept is once only; a second call is refused.
*   Accept applies attendance after the transaction and can be retried, as approval does today (`effectStatus`).
*   Audit and notify: submitted, returned, accepted, marked received.

## 5. Risks

*   Parent WhatsApp absence alerts will report these students absent during the event.
*   A student who never uploads stays Absent with no deadline.
*   Low attendance figures, detention lists and fee or exam checks count them as absent until accepted.

## 6. Open Questions

*   **O1:** Present (as written in 4.4, counts towards the percentage) or On Duty (not counted, reuses today's code, and matches the existing test)?
*   **O2:** Does a group request raised by faculty need proof per student?

## 7. Detailed Implementation Plan

1.  `types.ts`, `rules.ts`, `ruleSetOps.ts`: `proofLaterByType`, resolver, clamp, tests.
2.  `create.ts`: set `payload.proofLater`; do not require a file; extend the clash check.
3.  `kind.ts`, `service.ts`, approvals decide call: per-request override; skip coverage when `proofLater`; `submitProof`, `reviewProof` (VERIFY, RETURN, RECEIVED); revoke rule.
4.  `onDuty.ts`: Present coverage (only if O1 = Present).
5.  `api/college/student-permissions/[id]`: new actions.
6.  `ConfigPanel.tsx`, `RequestForm.tsx`, `RequestList.tsx`: switch, approve checkbox, upload and review controls.
7.  Make `proofLater.integration.test.ts` pass on the emulator; adjust it if O1 = Present.
