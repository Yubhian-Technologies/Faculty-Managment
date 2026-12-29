# Day Scholar Gate Pass (Out Permission)

*   **Author:** GurunadaRao
*   **Status:** Draft
*   **Date:** 2026-12-06

> **Update (2026-12-07):** this design was written for a pass with no attendance effect and a
> free time window. That has changed. A pass is now for a continuous stretch of the class's
> **periods**, and while it is approved those periods are **locked Absent** on the student's
> attendance (counted as missed, not changeable); if it is withdrawn or revoked part-way
> through, the periods that have started stay locked Absent and the rest are released. Where this document says a pass never touches attendance or uses Leave At /
> Valid Until, read `.claude/rules/day-scholar-gate-pass.md` instead.
>
> **Update (2026-12-28):** an approved Student Permission decides the attendance of the periods it
> covers; a request nobody decides is stored as Expired; only a student whose Hosteller is No may ask.

--------------------------------------------------------------------------------

## Overview

A Day Scholar who needs to leave college during working hours asks the HOD for an
out permission. The student's HOD, class in-charge (class teacher) or mentor can
approve it. Once one of them approves, the student gets a gate pass inside the app.
At the gate, the student shows the pass and the gate staff let them out.

The check at the gate is done by eye, outside the app. There is no gate login, and
the app does not record when or whether the student left. A pass does not change
attendance: the periods the student misses stay Absent.

## The Problem

Today a Day Scholar who wants to go home during the day has no recorded approval.
The gate has nothing reliable to check, so either anyone can walk out or the gate
relies on a handwritten slip that is easy to copy. Nobody has a record of who was
allowed to leave, when, why, or who approved it.

The existing Student Permissions module cannot be reused as it stands. Approving a
request there marks the students On Duty in attendance. A student who goes home is
not on duty, so using that module would wrongly credit them with attendance.

The proposed solution is a small request-and-approve flow for Day Scholars. The HOD,
class in-charge or mentor decides, and an approved request becomes a pass the student shows on their phone or
as a printout. The pass carries enough detail that gate staff can tell a real one
from a screenshot or an old pass without any system lookup.

## Goals

*   A Day Scholar can ask their HOD for permission to leave during college hours,
    giving a reason and the time they want to leave.
*   Any one of three people can decide the request: the HOD of the student's
    department, the student's class in-charge (class teacher), or the student's
    mentor. They can approve or reject it, with a remark on rejection. The first
    decision settles the request.
*   The student's approvers are worked out from the college's own records (the
    student's department, the section's class in-charge and the student's mentor),
    never picked by the student.
*   An approved request becomes a gate pass the student can show on their phone or
    print. It shows the student's name, photo, Regd. No, department and section, the
    date, the time window it is valid for, the reason, a pass number, and the
    approving HOD's name.
*   Only Day Scholars can request a pass. Hostellers cannot.
*   A pass has no effect on attendance. The student's missed periods stay Absent.
*   Every request, decision and cancellation is kept in an audit trail.

## Non-Goals

*   No gate or security login, and no scanning, verifying or check-out recording at
    the gate. The gate check is manual and outside the app.
*   No record of whether the student actually left or came back.
*   No On Duty credit, no attendance marks and no change to attendance percentages.
*   No hostel outing. Hostellers keep their existing process.
*   No change to the existing Student Permissions module or its On Duty effect.
*   No fees, fines or reports for late return.

## Open Questions

*   **Eligibility rule**: Is a Day Scholar exactly a student whose `hosteller` flag
    is not set, or does the college keep that status somewhere else?
*   **Approvers**: HOD, class in-charge and mentor are decided. Should the Vice
    Principal or Principal also be able to approve? A student may have no mentor, or
    a section may have no class in-charge: is the request then routed to the others
    only? If one approver rejects and another has not answered, is the rejection
    final? Should the request go to all three at once, with the first decision
    winning? What happens when none of them answers? The existing
    permission-escalation job is one option.
*   **Approver is also the requester's relation**: Can a mentor approve a pass for a
    student who is in a different department from them?
*   **Pass validity**: One use only, for one date and one time window? Can the student
    come back the same day without a new pass?
*   **Same-day timing**: Can a student request a pass for a future date, or only for
    today? Can a pass be requested after the student has left the building?
*   **What faculty see**: Should the faculty marking attendance, and the class
    in-charge, be told a student holds a pass for that period, even though the
    period stays Absent?
*   **Forgery**: With no system check, how should the pass look so gate staff can
    tell it is real (for example a live clock on screen, or a code that changes each
    day)? A printed copy cannot have a live clock.
*   **Print**: Does the college want a printable pass, or only an on-screen one?
*   **Cancellation**: Can a student cancel an approved pass before using it? Can the
    HOD revoke it? (The plan below assumes yes to both; see "Revoke has a limit".)

## User Stories

### US-1: Day Scholar asks to leave

As a **Day Scholar**, I want to ask for permission to go home during college hours,
so that I can leave through the gate with an approved pass.

*   I can pick a reason, write a short note and choose the time I want to leave.
*   Only Day Scholars see and can use Gate Pass. Hostellers do not.
*   I can see whether my request is waiting, approved or rejected, and the remark if
    it was rejected.
*   I can have only one open request for the day.

### US-2: Day Scholar shows the pass at the gate

As a **Day Scholar**, I want to open my approved pass on my phone, so that gate staff
can see I have permission to leave.

*   The pass shows my name, photo, Regd. No, department and section, the date, the
    time it is valid, the reason, the pass number, the approver's name and a live
    clock.
*   If the pass is not approved or is outside its time, the screen says "Not valid".

### US-3: HOD, class in-charge or mentor decides

As an **HOD, class in-charge or mentor** of the student, I want to see the requests
waiting for me and approve or reject them, so that students leave only with
someone's approval.

*   I see a request if I am the student's HOD, class in-charge or mentor.
*   One decision from any of us settles the request; the others no longer see it as
    waiting.
*   A rejection needs a remark.
*   I can revoke an approved pass until its time ends, with a remark.

### US-4: Student's attendance stays as it is

As a **class teacher marking attendance**, I want a gate pass to leave attendance
alone, so that a student who goes home is not counted as On Duty.

*   Periods the student misses stay Absent.
*   Attendance percentages do not change because of a pass.

### US-5: Gate staff check the pass

As **gate staff**, I want to look at the pass and let the student out, so that only
students with a current approval leave.

*   This happens outside the app. The app has no gate login and does not record the
    exit.

## Critical User Journeys (CUJs)

### CUJ 1: Student gets a pass and leaves

*   **Given**: A Day Scholar (`hosteller` not set) with a login, on a working day,
    during college hours. The student's section has a class in-charge, and the
    student has a mentor.
*   **When**: The student opens Gate Pass, picks a reason and the time they want to
    leave, and submits. The mentor opens the request and approves it.
*   **Then**: The request becomes Approved with a pass number and the name of the
    mentor as the approver. The student sees the pass and shows it at the gate. The
    HOD and class in-charge no longer see the request waiting for them. The
    student's attendance is unchanged: the periods they miss stay Absent.

### CUJ 2: Request is rejected

*   **Given**: A pending request.
*   **When**: The HOD (or class in-charge or mentor) rejects it with a remark.
*   **Then**: The request is Rejected, the student is told with the remark, and no
    pass exists. The student may raise a new request for the same day.

### CUJ 3: Nobody can approve

*   **Given**: A student whose section has no class in-charge and who has no mentor.
*   **When**: The student submits a request.
*   **Then**: The request goes to the HOD of the student's department only. If the
    department has no HOD login, the request is refused at submit time with a
    message to contact the College Office. A request is never left with nobody who
    can decide it.

### CUJ 4: Hosteller or ineligible student tries to request

*   **Given**: A hosteller, or a student who is not Regular (detained, discontinued,
    graduated).
*   **When**: They open Gate Pass or submit a request.
*   **Then**: They get a plain message that Gate Pass is for Day Scholars, and
    nothing is saved.

## Technical Plan (Architecture)

### Decision: standalone collection

Gate passes live in their own collection, `colleges/{collegeId}/gatePasses/{id}`,
with a small state machine in this module. The approvals engine
(`src/lib/approvals`) and the Student Permissions module are not touched. The
author chose this over a new engine kind and over a new Student Permissions
category (see Alternatives Considered). Consequence: this module writes its own
history, concurrency check and notifications.

### Data

One document per request. Server-only: all reads and writes go through API routes
using `getAdminDb()`.

```text
gatePasses/{id}
  studentId, studentUid, studentName, rollNumber, photoUrl?
  department        # the department that owns the student's section (ownershipOf)
  courseName?, year, section
  reason            # free text, 3-300 characters
  passDate          # YYYY-MM-DD (IST), today only in the first version
  fromTime, toTime  # "HH:MM" (IST); fromTime = when the student wants to leave
  status            # PENDING | APPROVED | REJECTED | CANCELLED | REVOKED
  approverUids[]    # login uids of the class in-charge and the mentor, when they exist
  passNumber?       # set on approval, e.g. "GP-20261206-014"
  decidedBy?        # { uid, name, capacity: "HOD" | "CLASS_INCHARGE" | "MENTOR" }
  decidedAt?, remark?
  history[]         # { action, at (ISO), actorUid, actorName, remark? }
  version           # bumped on every write (a stale write is refused with 409)
  createdAt, updatedAt

gatePassLocks/{studentId}__{passDate}
  passId            # exists while that student has a PENDING or APPROVED pass that day
```

The HOD is not stored on the document. "Is this actor the HOD of this request" is
asked at decision time with the same check Student Permissions uses
(`getHodDepartmentScope` + `canHodEditDepartment` from `src/lib/departments/scope.ts`),
so a change of HOD is followed at once. This module calls those shared libraries
itself and does not import from `src/lib/studentPermissions/`.
The class in-charge is a faculty id on the section (`facultyInchargeUid`); it is
turned into a login uid with `resolveLoginUidForFacultyMember` when the request is
raised. The mentor is `StudentRecord.mentorUid`, already a login uid.

### Rules (pure, unit-tested in `rules.ts`)

*   **Eligible student**: the login maps to a student record (`loadStudentByUid`),
    `status === "REGULAR"`, and `hosteller !== true`.
*   **When**: `passDate` is today (IST, through `istDateKey`), today is a class day
    (`getClassDays`), `fromTime` is not earlier than now minus a small grace, and
    `toTime` is later than `fromTime` and not later than 23:59.
*   **One pass per student per day** at a time: `gatePassLocks` is claimed in the
    same transaction that creates the request, so a double click or two tabs cannot
    create two. The lock is deleted when the request is rejected, cancelled or
    revoked, so the student can ask again.
*   **Who may decide**: the HOD of `department`, or a login whose uid is in
    `approverUids`. Nobody decides their own request. The first decision settles the
    request; a second decision on a settled request is refused with 409.
*   **Who may cancel**: the student while it is PENDING or APPROVED and the window
    has not ended. **Who may revoke** an APPROVED pass: any of the people who may
    decide it, with a remark, until `toTime`.

### Flow

```text
Student            API                         Firestore             Approvers
  | POST gate-passes |                              |                    |
  |----------------->| check eligibility + times    |                    |
  |                  | tx: claim lock + create doc  |                    |
  |                  |----------------------------->|                    |
  |                  | notify HOD(s), class in-charge, mentor ---------->|
  |                  |                              |  GET inbox          |
  |                  |                              |<--------------------|
  |                  | POST gate-passes/{id} {APPROVE|REJECT}
  |                  |<---------------------------------------------------|
  |                  | tx: read doc, check PENDING + actor, write decision,
  |                  |     passNumber, history, version+1
  |<-- notify student|                              |                    |
  | GET gate-passes/{id}: shows the pass on screen   |                    |
```

### Pass number

`GP-YYYYMMDD-NNN`, where NNN counts passes approved that day in that college. The
counter is a document updated in the same transaction as the approval, so two
approvals cannot take the same number.

### Inbox (who sees what)

*   **HOD**: `where department in <departments the HOD may edit>` and
    `status == PENDING`. Same department list as the Student Permissions HOD inbox
    (`editableDepartmentsOf`).
*   **Class in-charge and mentor**: `where approverUids array-contains <login uid>`
    and `status == PENDING`. One query for both roles, because both are stored in
    the same array.
*   **Student**: `where studentUid == <own uid>`, newest first.
*   Every query uses equality, `in` or `array-contains` filters only, with no
    `orderBy`. Results are sorted by `createdAt` in memory and capped at 200, so no
    new composite index is needed (indexes are deployed by hand, so avoiding one
    removes a deploy step).

### The pass screen

A page the student opens on their phone. It reads the pass from the API on every
open and shows, in large type: name, photo, Regd. No, department and section,
date, "Valid from HH:MM to HH:MM", reason, pass number, "Approved by <name>
(HOD / Class In-charge / Mentor)", and a live IST clock. While the status is not
APPROVED, or the time is outside the window, the screen shows a clear
"Not valid" banner instead of the pass. The live clock and the server-checked
status are what gate staff can use to tell a real pass from an old screenshot.

### Attendance

This module does not read or write attendance, On Duty (`studentAttendance/onDuty`)
or student attendance sessions. A test asserts that approving, revoking and
cancelling a pass leave the on-duty data and attendance unchanged.

### Revoke has a limit

The gate does not use the app. A revoked or cancelled pass stops showing as valid
inside the app, but a printed copy or a screenshot still looks the same to gate
staff. The only protection is the live clock and the "Not valid" banner on a live
screen. This is accepted for the first version; see Future Improvements.

### Access and safety

*   Every new route guards itself through `verifySession.ts`: students for create,
    cancel and view-own; HOD and faculty roles for the inbox and decisions. The
    suite in `src/app/api/routeGuards.inventory.test.ts` requires a role guard on
    every mutating route, which also means a RESIGNED or RETIRED faculty login is
    refused for approvals.
*   A DETAINED student's login is read-only already (`liveRoles`), so a detained
    student cannot raise a pass; the eligibility rule refuses them first.
*   Hiding a menu item is not security. Each action checks the actor on the server.
*   Errors and messages follow the UI language guide ("Unable to ...", Title Case
    titles, dates as DD/MM/YYYY, times shown in IST).
*   No change to `verifySession.ts`, `scope.ts` or `firestore.rules`. The collection
    is server-only, so the client rules need no entry.

### Notifications and audit

*   On submit: the HOD(s) of the department, the class in-charge and the mentor are
    told (new notification type `GATE_PASS_PENDING`). On approve, reject, cancel
    and revoke: the student is told (`GATE_PASS_APPROVED`, `_REJECTED`,
    `_CANCELLED`, `_REVOKED`). Notifications go through `lib/notify.ts`, and the
    new types are added to the `AppNotification` union in `src/types/core.ts`.
*   Each of those actions also writes an audit log entry (new actions added to the
    `AuditLog` union).
*   Sending a notification is best effort: if it fails, the decision still stands.

### Code structure (SOLID) and quality bar

The module lives in `src/lib/gatePasses/`, laid out like `src/lib/studentPermissions/`
so the next developer finds the same shape. Each file has one job, and the
use-cases depend on four small interfaces instead of on Firestore directly.

| File | One job |
|------|---------|
| `types.ts` | Types, status values, labels. No logic. |
| `rules.ts` | Pure functions: eligibility, time-window checks, "may this actor decide / cancel / revoke". No I/O, no clock calls (the time is passed in). |
| `ports.ts` | The four interfaces below. |
| `firestoreStore.ts` | The Firestore implementation of the store: transactions, lock claim, pass counter. |
| `directory.ts` | The Firestore implementation of the approver directory (student, section in-charge, mentor, HOD of a department). |
| `notifications.ts` | The notifier implementation over `lib/notify.ts`. |
| `service.ts` | The use-cases: `createPass`, `decide`, `cancel`, `revoke`. Orchestration only. |
| `queries.ts` | Read use-cases: student's own, HOD inbox, approver inbox, one pass with its access check. |
| `wiring.ts` | The only place that builds the Firestore implementations and hands them to `service.ts`. |
| `http.ts` | Maps `GatePassError` to a status code and the fixed messages. The only place that knows HTTP. |

The four interfaces (`ports.ts`), each with a Firestore implementation and an
in-memory one used by tests:

*   `GatePassStore`: create with lock, read, update with version check, list by
    student / department / approver uid, next pass number.
*   `ApproverDirectory`: load the student by login uid, who owns their section,
    who their class in-charge and mentor are, and whether a login heads a
    department.
*   `Notifier`: tell people about an event. Best effort.
*   `Clock`: current time, so rules and tests do not call `new Date()`.

How each SOLID principle applies, and where it stops:

*   **Single responsibility**: rules, storage, notification, orchestration and HTTP
    mapping are separate files, as in the table. A route handler only parses the
    request, calls one use-case and returns the result.
*   **Open/closed**: who may decide is a list of approver capacities (`HOD`,
    `CLASS_INCHARGE`, `MENTOR`), each with a label and a `canDecide` check. Adding
    another capacity later (for example the Vice Principal) is one new entry, not an
    edit to `decide`.
*   **Liskov substitution**: the in-memory store and the Firestore store must give
    the same results. One shared contract test runs against both (the Firestore
    run uses the emulator, like the existing `*.emulator.test.ts` files).
*   **Interface segregation**: `queries.ts` depends on the read part of the store
    only, and the notifier is separate from the store, so a reader never has to
    know how to write.
*   **Dependency inversion**: `service.ts` imports `ports.ts`, never
    `firebase-admin`. Only `wiring.ts` and the `firestore*` files do.
*   **Where it stops**: there is no base class, no generic "approval framework" and
    no plug-in registry. The four interfaces exist because each one already has two
    real implementations (Firestore and the test fake). Anything with one
    implementation stays a plain function.

Production-grade requirements:

*   **Validation at the edge**: request bodies are parsed with zod (reason length,
    `HH:MM` times, an action of `APPROVE | REJECT | CANCEL | REVOKE`). Parsed data
    is typed; no `any` and no unchecked casts in the module.
*   **Errors**: one `GatePassError` with a code (`INVALID`, `NOT_ELIGIBLE`,
    `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `NO_APPROVER`) mapped to a status code in
    `http.ts` (400, 400, 401/403, 404, 409, 400). Unknown errors are logged with
    `console.error("[gate-passes]", err)` and return the fixed 500 message. A
    stranger's request id returns the same 404 as a missing one, so ids cannot be
    probed.
*   **Concurrency**: create and decide run in transactions. A decision checks the
    stored `version` and `status`, so two approvers acting at the same moment give
    one winner and one 409. Create is safe against double clicks through the lock
    document.
*   **Time**: all dates and times come from `lib/attendance/istTime.ts`
    (`istDateKey`, `getISTParts`), never from ambient `Date` getters.
*   **Tests**: unit tests for every rule (boundaries: the minute a window starts
    and ends, a hosteller, a detained student, no mentor, no in-charge, own
    request); service tests on the in-memory store (create, approve by each of the
    three capacities, reject, cancel, revoke, second decision refused); an emulator
    test for the double-click lock and for two approvers racing; the route-guard
    inventory test; and the test that attendance and On Duty are untouched.
*   **Static checks**: `npx tsc --noEmit` and `npm run lint` pass with zero errors;
    `npm test` passes.

## Alternatives Considered

### Alternative A: New `GATE_PASS` kind on the approvals engine

One stage that any of the three approvers can decide. The class in-charge and
mentor uids sit in the request payload, and the inbox uses `listByPayloadArray`.

*   **Pros**: Reuses the request lifecycle, audit history, cancel and revoke, and
    the version check. Same pattern as Student Permissions.
*   **Cons**: The engine waits at one stage with one inbox key
    (`"<stage>|<scope>"`) and times each stage for escalation. One stage with three
    parallel approvers works against both, so the inbox and the escalation sweep
    would need custom code. A change to the engine could also affect Student
    Permissions.
*   **Reason for Rejection**: Rejected by author: a standalone collection keeps this
    module independent of the engine and of Student Permissions. The cost is that
    history, concurrency checks and notifications are written again here.

### Alternative B: A "Gate Pass" category inside Student Permissions

A new permission type in the existing module, with a flag so approval skips the On
Duty write.

*   **Pros**: Reuses the whole student form, HOD inbox, configuration screen and
    notifications.
*   **Cons**: That module routes in a sequential chain (class in-charge, then HOD),
    so the mentor cannot be a parallel approver without changing the chain rules.
    Its requests are built around date ranges, periods and groups of students. If
    the "no attendance" flag were missed on one path, students who went home would
    be credited On Duty.
*   **Reason for Rejection**: Rejected by author: the On Duty risk and the chain
    rules do not fit a same-day, single-student pass.

### Alternative C: Gate login that scans or checks the pass and records the exit

A new Security role. Gate staff look up or scan the pass and mark "Checked Out".

*   **Pros**: A real record of who left and when. A revoked or cancelled pass can be
    refused at the gate. Screenshots and old passes stop working.
*   **Cons**: A new role and login type in `src/types/core.ts`, a gate screen, and a
    device at the gate. Gate staff need training and a working network connection.
*   **Reason for Rejection**: Rejected by author: the gate check stays manual and
    outside the app, with no security login.

### Alternative D: QR code on the pass that opens a public verify page

The pass carries a QR code. Anyone with a phone can scan it and see whether the pass
is valid right now.

*   **Pros**: No gate login. Fixes the revoke limit, because the verify page shows
    the live status. A screenshot of a revoked pass is caught if someone scans it.
*   **Cons**: A new public page and endpoint (an exception to the guarded-API rule,
    like the certificate verify page). Gate staff would have to scan every pass.
    The public page must not leak student details.
*   **Reason for Rejection**: Rejected by author: no system check at the gate. Kept
    in Future Improvements as the first step if forged passes become a problem.

### Alternative E: Approvals in sequence (class in-charge, then mentor, then HOD)

*   **Pros**: Clear order and a clear owner at each step.
*   **Cons**: A student who needs to leave within the hour waits for each level in
    turn. A missing mentor or in-charge needs a skip rule.
*   **Reason for Rejection**: Rejected by author: any one of the HOD, class
    in-charge or mentor can approve, and the first decision settles the request.

--------------------------------------------------------------------------------

### Future Improvements

*   **Live verify page**: Alternative D. A QR code on the pass opening a page that
    shows the pass's current status, so a revoked pass is caught when scanned.
*   **Gate record**: Alternative C. A gate login that marks the exit, giving a real
    record of who left and when.
*   **Oversight**: A read-only list for the Principal, Vice Principal and College
    Office, and a monthly count of passes per student, to spot repeat requests.
*   **Future-dated passes**: Allow a request for a later day, if the college asks.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Nothing here is built yet. Every path is relative to the repository root. Names of
files follow the Student Permissions module so the two read alike.

### State machine (what `service.ts` enforces)

| From | Action | By | To | Needs |
|------|--------|----|----|-------|
| (none) | create | the student | PENDING | eligible student, today is a class day, valid times, no open pass today, at least one person who can decide |
| PENDING | APPROVE | HOD of the department, or a uid in `approverUids` (not the student) | APPROVED | the window has not ended; assigns `passNumber`, sets `decidedBy` |
| PENDING | REJECT | same as APPROVE | REJECTED | a remark; releases the day lock |
| PENDING or APPROVED | CANCEL | the student | CANCELLED | the window has not ended; releases the day lock |
| APPROVED | REVOKE | same as APPROVE | REVOKED | a remark; the window has not ended; releases the day lock |

Every other combination is refused: 409 for a status that does not allow the action,
403 for a person who may not do it. A request whose `toTime` has passed is shown as
Expired (worked out from the time, not stored) and refuses every action.
`decidedBy.capacity` is the first match of HOD, then CLASS_INCHARGE, then MENTOR, so
a person who is both mentor and HOD is recorded as HOD. If the class in-charge and
the mentor are the same login, `approverUids` holds that uid once.

### API contract

All routes live under `/api/college/gate-passes` and use `export const dynamic =
"force-dynamic"`.

| Route | Who | Body / query | Answer |
|-------|-----|--------------|--------|
| `GET /` `?view=mine` | STUDENT | none | `{ passes }` the student's own, newest first |
| `GET /` `?view=inbox` | HOD, PANEL_MEMBER | none | `{ passes }` PENDING passes this login can decide |
| `GET /` `?view=department` | HOD | none | `{ passes }` every status, today and the last 7 days, for the HOD's departments |
| `POST /` | STUDENT | `{ reason, fromTime, toTime }` | 201 `{ pass }` |
| `GET /[id]` | owner, anyone in `approverUids`, the department's HOD | none | `{ pass }`; the same 404 for "missing" and "not yours" |
| `POST /[id]` | STUDENT, HOD, PANEL_MEMBER | `{ action: "APPROVE"\|"REJECT"\|"CANCEL"\|"REVOKE", remark? }` | `{ pass }` |

`passDate` is not sent by the client: the server always uses today (IST). A pass
returned to the student includes `isValidNow` and `serverTime`, computed on the
server, so the pass screen does not trust the phone's clock for the "Not valid"
banner. The live clock on screen is for the gate staff to read, and it is seeded
from `serverTime` and kept running with the phone's elapsed time.

### Fixed values (so nobody has to decide them while building)

*   Reason: trimmed, 3 to 300 characters.
*   `fromTime` may be at most 5 minutes before now (clock drift); `toTime` must be
    later than `fromTime`, on the same day, and no later than 23:59.
*   Remark on reject or revoke: trimmed, 3 to 300 characters, required.
*   Lists are capped at 200 items, sorted newest first in memory.
*   Pass number: `GP-YYYYMMDD-NNN`, NNN zero-padded to three digits, from the counter
    document `colleges/{c}/gatePassCounters/{YYYYMMDD}` (`{ count }`), incremented in
    the approval transaction.
*   Notification types: `GATE_PASS_PENDING`, `GATE_PASS_APPROVED`,
    `GATE_PASS_REJECTED`, `GATE_PASS_CANCELLED`, `GATE_PASS_REVOKED`. Audit actions:
    `GATE_PASS_REQUESTED`, `GATE_PASS_APPROVED`, `GATE_PASS_REJECTED`,
    `GATE_PASS_CANCELLED`, `GATE_PASS_REVOKED` (`targetId` is the pass id, `details`
    holds the student id, date and time window, never the free-text reason).
*   Notification links: the student goes to `/student/gate-pass/{id}`; an approver
    in the HOD capacity goes to `/hod/gate-passes`, the others to
    `/panel/gate-passes`.
*   Fixed error messages (the UI language guide): "Gate Pass is for Day Scholars.",
    "Unable to raise a gate pass: no approver is available. Contact the College
    Office.", "You already have a gate pass request for today.", "This request has
    already been decided.", "This pass has expired.", and the three standard server
    messages (401, 404, 500) from the guide.

### Target Files to Create/Modify

#### Module: `src/lib/gatePasses/` (all Create)

##### 1. `src/lib/gatePasses/types.ts` (Create)

*   **Type / Scope**: TypeScript types only.
*   **Proposed Changes**: `GatePassStatus`, `GatePassCapacity`
    (`HOD | CLASS_INCHARGE | MENTOR`), `GatePassAction`, `GatePass` (the document
    in "Data"), `GatePassEvent` (history entry), `NewGatePass` (what create needs),
    `ActingUser` (`uid, name, collegeId, roles`), `StudentView` (the fields read from
    the student: id, uid, name, rollNumber, photoUrl, department, year, section,
    hosteller, status, mentorUid). `GATE_PASS_STATUS_LABELS` in Title Case. No
    logic.

##### 2. `src/lib/gatePasses/errors.ts` (Create)

*   **Type / Scope**: One error class.
*   **Proposed Changes**: `GatePassError(code, message, status)` with codes
    `INVALID | NOT_ELIGIBLE | NO_APPROVER | FORBIDDEN | NOT_FOUND | CONFLICT |
    EXPIRED`, so `http.ts` is the only place that picks a status code.

##### 3. `src/lib/gatePasses/rules.ts` (Create)

*   **Type / Scope**: Pure functions. No I/O, no `Date` calls.
*   **Proposed Changes**: `gatePassInputSchema` (zod: reason, `HH:MM` times);
    `checkEligibility(student)` (REGULAR and `hosteller !== true`);
    `checkWindow(passDate, fromTime, toTime, now)` using `istDateKey` and
    `getISTParts` values passed in; `isExpired(pass, now)`; `isValidNow(pass, now)`;
    `CAPACITIES` (ordered list: HOD, CLASS_INCHARGE, MENTOR, each `{ id, label,
    holds(ctx) }`); `capacityOf(pass, actor, facts)` (first match, or null);
    `nextStatus(status, action)` (the table above, throwing `GatePassError`);
    `mayCancel`, `needsRemark(action)`.

##### 4. `src/lib/gatePasses/rules.test.ts` (Create)

*   **Type / Scope**: Vitest unit test.
*   **Proposed Changes**: Every rule at its boundaries: a hosteller; DETAINED and
    DISCONTINUED students; `fromTime` 5 minutes before now and 6 minutes before;
    `toTime` equal to `fromTime`; 23:59 and 24:00; a window that ends this minute;
    each capacity alone; the same person as mentor and HOD; the student acting on
    their own request; every row of the state table, allowed and refused.

##### 5. `src/lib/gatePasses/ports.ts` (Create)

*   **Type / Scope**: Interfaces only.
*   **Proposed Changes**: `GatePassStore` (`createWithLock`, `get`, `update` with
    version check, `release lock`, `nextPassNumber` used inside `update`, `listByStudent`,
    `listByDepartments`, `listByApprover`); `ApproverDirectory`
    (`studentByUid`, `ownerOfSection`, `approverLoginUids`, `heads(user, department)`,
    `hodUidsOf(department)`); `Notifier` (`passRaised`, `passDecided`);
    `Clock` (`now(): Date`). Split into read and write parts where `queries.ts`
    needs only the read part.

##### 6. `src/lib/gatePasses/memoryStore.ts` (Create)

*   **Type / Scope**: In-memory implementations used by tests (and nothing else).
*   **Proposed Changes**: `MemoryGatePassStore`, `MemoryDirectory`,
    `RecordingNotifier`, `FixedClock`. Same behaviour as the Firestore versions,
    including the day lock and version conflict.

##### 7. `src/lib/gatePasses/storeContract.ts` (Create)

*   **Type / Scope**: A shared test body, not a test file itself.
*   **Proposed Changes**: `runStoreContract(makeStore)` defines the tests every
    store must pass: create claims the lock, a second create the same day for the
    same student is refused, a terminal status frees the lock, a stale version is
    refused, pass numbers increase and never repeat, list filters return the right
    sets.

##### 8. `src/lib/gatePasses/firestoreStore.ts` (Create)

*   **Type / Scope**: Firestore implementation of `GatePassStore`.
*   **Proposed Changes**: Collections `colleges/{c}/gatePasses`,
    `.../gatePassLocks/{studentId}__{passDate}`, `.../gatePassCounters/{YYYYMMDD}`.
    `createWithLock` and `update` use `db.runTransaction` (reads before writes). All
    list queries are equality, `in` or `array-contains` filters, sorted in memory,
    capped at 200. `in` with more than 30 departments is split into chunks of 30.
    Timestamps are stored as ISO strings like the approvals engine does.

##### 9. `src/lib/gatePasses/firestoreStore.emulator.test.ts` (Create)

*   **Type / Scope**: Emulator test, skipped unless `FIRESTORE_EMULATOR_HOST` is set.
*   **Proposed Changes**: Runs `runStoreContract` against the real store. Adds two
    race tests: ten simultaneous creates for the same student and day give exactly
    one pass; two simultaneous approvals give one winner and one conflict, and one
    pass number.

##### 10. `src/lib/gatePasses/directory.ts` (Create)

*   **Type / Scope**: Firestore implementation of `ApproverDirectory`.
*   **Proposed Changes**: `studentByUid` (the `students` collection by `uid`);
    `ownerOfSection` (via `findCurrentSectionDoc`: department and
    `facultyInchargeUid`); `approverLoginUids` (in-charge faculty id turned into a login
    uid with `resolveLoginUidForFacultyMember`, plus `mentorUid`, deduplicated,
    never the student); `heads` (`getHodDepartmentScope` with `activeOnly: false`,
    then `canHodEditDepartment`); `hodUidsOf` (the department document's `hodUid` plus
    users with role HOD or DEPARTMENT_OFFICE in that department, found with
    `findUsersByRoles`).

##### 11. `src/lib/gatePasses/notifications.ts` (Create)

*   **Type / Scope**: `Notifier` over `lib/notify.ts`.
*   **Proposed Changes**: `passRaised` notifies every `hodUidsOf` login and every
    `approverUids` login (type `GATE_PASS_PENDING`); `passDecided` notifies the
    student (approved, rejected, cancelled, revoked). Never throws (the `notify`
    helper already swallows write errors; a lookup error is caught and logged).

##### 12. `src/lib/gatePasses/service.ts` (Create)

*   **Type / Scope**: Use-cases. Imports only `ports`, `rules`, `types`, `errors`.
*   **Proposed Changes**: `createPass(deps, user, raw)`, `decide(deps, user, id,
    raw)` (APPROVE / REJECT / CANCEL / REVOKE through `nextStatus`), each returning
    the saved pass. Create order: parse, load student, check eligibility, check
    window, resolve approvers and refuse with `NO_APPROVER` if there are none,
    then `createWithLock`. Decide order: load, check actor capacity (or owner for
    CANCEL), check not expired, `nextStatus`, then `update` with the version read;
    a conflict is retried once on a fresh read, then returned as 409. Audit entries
    are written after the commit through `writeAuditLogSafe`; notifications after
    that.

##### 13. `src/lib/gatePasses/service.test.ts` (Create)

*   **Type / Scope**: Vitest, using the in-memory fakes.
*   **Proposed Changes**: Create, then approve by each of HOD, class in-charge and
    mentor, each recording the right capacity; reject needs a remark; cancel by the
    student; revoke by an approver; second decision refused; student cannot decide
    their own pass; a stranger gets 404; no approver available; same-day second
    request refused and allowed again after a rejection; expiry; the audit and
    notifier calls happen once per action; a failing notifier does not undo the
    decision.

##### 14. `src/lib/gatePasses/queries.ts` (Create)

*   **Type / Scope**: Read use-cases, depending on the read part of the ports only.
*   **Proposed Changes**: `listMine`, `listInbox` (HOD departments through the
    directory plus the approver array, merged and deduplicated, PENDING and not
    expired), `listForDepartment`, `getPass` (access check: owner, approver, or the
    department's HOD; otherwise the same 404), and `toView(pass, now)` which adds
    `isValidNow`, `isExpired` and `serverTime`.

##### 15. `src/lib/gatePasses/wiring.ts` (Create)

*   **Type / Scope**: The only file that builds real dependencies.
*   **Proposed Changes**: `depsOf(db)` returns the Firestore store, directory,
    notifier and a system clock.

##### 16. `src/lib/gatePasses/http.ts` (Create)

*   **Type / Scope**: Route plumbing.
*   **Proposed Changes**: `authenticate(...roles)` (wraps `requireCollegeMember`, so
    the route-guard inventory test recognises it), `actingUser(db, session)` (name
    from the user document), `readJson`, `failure(err, tag)` (maps `GatePassError`
    to its status, the two guard sentinels to the fixed 401, anything else to
    `console.error("[tag]", err)` and the fixed 500).

##### 17. `src/lib/gatePasses/noAttendance.test.ts` (Create)

*   **Type / Scope**: Vitest source-scan test.
*   **Proposed Changes**: Reads every non-test file in `src/lib/gatePasses/` and in
    the two route folders and fails if one imports from `studentAttendance`,
    `attendance`, `approvals` or `studentPermissions`. This keeps "a pass never
    touches attendance or On Duty" true as the code changes.

#### API routes (all Create)

##### 18. `src/app/api/college/gate-passes/route.ts` (Create)

*   **Type / Scope**: Next.js route handlers GET and POST.
*   **Proposed Changes**: GET: `authenticate("STUDENT", "HOD", "PANEL_MEMBER")`,
    then the `view` as in the contract (a STUDENT may only use `mine`; `inbox` and
    `department` refuse a STUDENT with 403; `department` refuses a non-HOD with
    403). POST: `authenticate("STUDENT")`, `readJson`, `createPass`, 201.

##### 19. `src/app/api/college/gate-passes/[id]/route.ts` (Create)

*   **Type / Scope**: Next.js route handlers GET and POST. `params` is a
    `Promise<{ id: string }>`.
*   **Proposed Changes**: GET: `authenticate("STUDENT", "HOD", "PANEL_MEMBER")`,
    `getPass`. POST: the same guard, `readJson`, `decide`.

##### 20. `src/app/api/college/gate-passes/gatePasses.route.emulator.test.ts` (Create)

*   **Type / Scope**: Emulator test of the real routes, like
    `studentPermissions.route.test.ts`.
*   **Proposed Changes**: Student creates; mentor approves; the HOD and class
    in-charge inboxes no longer list it; the student's `onDuty` and student
    attendance data for that day are unchanged; a hosteller gets 400; a DETAINED
    student gets 401; a faculty login with RESIGNED status cannot approve.

#### Pages and components (all Create)

##### 21. `src/components/gatePasses/api.ts` (Create)

*   **Type / Scope**: Client fetch helpers and view types.
*   **Proposed Changes**: `fetchMine`, `fetchInbox`, `fetchDepartment`, `fetchPass`,
    `raisePass`, `actOnPass`, each returning typed data or throwing a message taken
    from the server's `error` field.

##### 22. `src/components/gatePasses/RequestForm.tsx` (Create)

*   **Type / Scope**: Client component (react-hook-form with the zod schema from
    `rules.ts`).
*   **Proposed Changes**: Reason (textarea), then "Leave At" and "Valid Until" time inputs. Shows the "for Day Scholars only" message and
    hides the form for a hosteller or a student with an open pass today. Title Case
    labels; toasts through `useToast()`.

##### 23. `src/components/gatePasses/PassView.tsx` (Create)

*   **Type / Scope**: Client component, the pass screen.
*   **Proposed Changes**: Large-type pass with photo, name, Regd. No, department and
    section, date as DD/MM/YYYY, validity window, reason, pass number, approver and
    capacity, status badge, live IST clock seeded from `serverTime`. Shows a "Not
    Valid" banner and hides the pass number unless `isValidNow`. Refetches every 30
    seconds and when the tab becomes visible. Cancel button for the student.

##### 24. `src/components/gatePasses/MyPasses.tsx` (Create)

*   **Type / Scope**: Client component.
*   **Proposed Changes**: The student's list with status badges, linking to the pass
    screen.

##### 25. `src/components/gatePasses/ApproverInbox.tsx` (Create)

*   **Type / Scope**: Client component shared by the HOD and faculty pages.
*   **Proposed Changes**: Table of waiting requests (student, Regd. No, section,
    time window, reason, "You are: HOD / Class In-charge / Mentor"), Approve, Reject
    and Revoke actions with a remark dialog (remark required for Reject and Revoke),
    and, for the HOD, a second tab with the department's recent passes.

##### 26. `src/app/(dashboard)/student/gate-pass/page.tsx` (Create)

*   **Type / Scope**: Page.
*   **Proposed Changes**: `RequestForm` above `MyPasses`.

##### 27. `src/app/(dashboard)/student/gate-pass/[id]/page.tsx` (Create)

*   **Type / Scope**: Page.
*   **Proposed Changes**: `PassView` for one pass.

##### 28. `src/app/(dashboard)/hod/gate-passes/page.tsx` (Create)

*   **Type / Scope**: Page.
*   **Proposed Changes**: `ApproverInbox` with the department tab on.

##### 29. `src/app/(dashboard)/panel/gate-passes/page.tsx` (Create)

*   **Type / Scope**: Page.
*   **Proposed Changes**: `ApproverInbox` without the department tab (class
    in-charge and mentor).

#### Existing files (Modify)

##### 30. `src/types/core.ts` (Modify)

*   **Type / Scope**: Shared unions. Not a protected file for this change: only
    `ROLE_SCOPE` is protected and it is not touched.
*   **Proposed Changes**: Add the five `GATE_PASS_*` audit actions to `AuditAction`
    and the five notification types to the `AppNotification` union.

##### 31. `src/components/layout/navConfig.ts` (Modify, needs your permission)

*   **Type / Scope**: Menu config. **This is one of the files the project says not to
    change without permission** (item placement affects the Super Admin visibility
    mapping), so I will not edit it until you say so.
*   **Proposed Changes**: Three items: "Gate Pass" for STUDENT
    (`/student/gate-pass`, next to "Permissions"), "Gate Passes" for HOD
    (`/hod/gate-passes`, after "Student Permissions") and "Gate Passes" for
    PANEL_MEMBER (`/panel/gate-passes`, after "Student Permissions"). Menu entries
    are not security; the API guards are.

##### 32. `src/components/layout/navRegroup.test.ts` (Modify, only if it lists items)

*   **Type / Scope**: Existing test that mentions Student Permissions.
*   **Proposed Changes**: Check after the nav change; add the new items only if the
    test enumerates every item.

##### 33. `CLAUDE.md` (Modify)

*   **Type / Scope**: Project guidance.
*   **Proposed Changes**: Add a "Day Scholar Gate Pass" section with the same shape
    as the other feature sections: who, flow, data, "no attendance effect", the
    manual gate check and the revoke limit.

#### Files checked and deliberately not changed

*   `src/proxy.ts`: page access is by role prefix (`/student`, `/hod`, `/panel`), so
    the new pages are already allowed.
*   `src/lib/auth/verifySession.ts`, `src/lib/departments/scope.ts`,
    `src/lib/auth/readOnlyAccess.ts`: unchanged. A RESIGNED or RETIRED faculty login
    and a DETAINED student login are refused writes by the existing guards.
*   `firestore.rules`, `firestore.indexes.json`: unchanged. The collections are
    server-only and every query avoids a composite index.
*   `src/app/api/routeGuards.inventory.test.ts`: unchanged. It finds the new routes
    by itself, and both use `authenticate(`, which it recognises as a guard.
*   `src/lib/approvals/`, `src/lib/studentPermissions/`: unchanged.

### Verification Plan

*   **Compilation/Build**: `npx tsc --noEmit`; `npm run build` before release.
*   **Unit Tests**: `npm test`, including `rules.test.ts`, `service.test.ts`,
    `noAttendance.test.ts` and the in-memory run of the store contract.
*   **Emulator tests**: `firebase emulators:exec --only firestore --project demo-ys
    "npx vitest run src/lib/gatePasses src/app/api/college/gate-passes"`.
*   **Static Analysis & Linting**: `npm run lint` with zero errors.
*   **Route guards**: `npx vitest run src/app/api/routeGuards.inventory.test.ts`
    must pass without edits.
*   **Test Coverage Requirement**: every branch in `rules.ts` and `service.ts` is
    covered by the unit tests above.
*   **Manual check on a phone**: a Day Scholar raises a request; the mentor approves
    on a second login; the pass screen shows the live clock and flips to "Not Valid"
    after the window ends; the HOD revokes a pass and the student's screen shows
    "Not Valid" within the refresh time; a hosteller sees the Day Scholars message;
    attendance for that day shows the student Absent for the missed periods.
*   **Rollout**: no data migration and no setting. Menu entries are added last, so
    the feature stays hidden until the pages and routes are in place. To switch it
    off, remove the three menu items; stored passes are not deleted by anything.

--------------------------------------------------------------------------------

<!-- Provenance: Indicates initial structural drafting via EGM. -->

*Drafted with EGM*
