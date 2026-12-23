# FMS Permission Management: Architecture Audit

Date: 17/12/2026. Branch: `semester-flow`.
Target load: 20,000 students, 2,000 faculty, 4 campuses.

## Contents

1. [Verdict](#1-verdict)
2. [How a permission is decided today](#2-how-a-permission-is-decided-today)
3. [Permission level of each role](#3-permission-level-of-each-role)
4. [Can the HOD give or revoke a permission?](#4-can-the-hod-give-or-revoke-a-permission)
5. [Findings](#5-findings)
6. [Database, indexes and cache](#6-database-indexes-and-cache)
7. [SOLID, loose coupling, plug and play](#7-solid-loose-coupling-plug-and-play)
8. [Target architecture](#8-target-architecture)
9. [End-to-end user flows](#9-end-to-end-user-flows)
10. [User stories and edge cases](#10-user-stories-and-edge-cases)
11. [Implementation plan](#11-implementation-plan)
12. [What this audit did not cover](#12-what-this-audit-did-not-cover)

## 1. Verdict

The foundation is good and does **not** need a rewrite: every check is server-side, roles are re-read from the database (not trusted from the cookie), lookups fail closed on a database error, and exited faculty and detained students are handled centrally.

It is **not yet production grade**. There are four defects that let someone keep or gain access they should not have, one that silently removes access someone should have, and the permission check itself will waste reads at peak load. All of them are fixable without changing the data model.

| Area | Grade | Reason |
|---|---|---|
| Authentication of each request | Good | Signed cookie, live role re-check |
| Authorization correctness | **Needs work** | P1 to P4 below |
| Grant / revoke lifecycle | **Needs work** | P3, P4, P5, P6 |
| Performance at scale | Fair | 4 reads per cold check, no request coalescing (P7) |
| Indexes | Fair | One query grows without limit (P8) |
| Maintainability / plug and play | **Weak** | Role names hard-coded in guards and 558 inline comparisons (P10) |
| Automated tests | Good | Route-guard inventory test, fail-closed tests |

## 2. How a permission is decided today

```mermaid
flowchart TD
    A[Request to /api/...] --> B{Valid signed cookie?}
    B -- No --> X[401]
    B -- Yes --> C[Read live roles<br/>20 s cache per server instance]
    C --> D[Primary role<br/>users.role]
    C --> E[Seats held<br/>users.seatRoles]
    C --> F[Leave handover<br/>approved leave, today in range]
    C --> G[College Admin powers<br/>every HOD + office roles]
    D & E & F & G --> H[Held roles]
    H --> I{Account inactive, signed out,<br/>exited or detained?}
    I -- Yes --> J[Remove roles or allow own reads only]
    I -- No --> K{Route's allowed roles<br/>contains a held role?}
    J --> K
    K -- No --> X
    K -- Yes --> L{Scope check<br/>college / location / department / own}
    L -- Outside --> Y[403]
    L -- Inside --> M[Allow]
```

There are five separate sources of authority:

| Source | Example | Stored in | Ends when |
|---|---|---|---|
| Primary role | Faculty | `users.role` | Account changed or deactivated |
| Seat | HOD of CSE | `roleSeats` + `users.seatRoles` | Seat reassigned or vacated |
| Direct seat flag | Department Office head | `users.seatRoles` only | HOD removes it, or the person exits |
| Temporary handover | Acting HOD during leave | `leaveRequests.roleHandover*` | Leave end date passes |
| Scoped duty | Timetable Incharge, Class In-charge, Counsellor | Its own collection or field | The assigner removes it |

## 3. Permission level of each role

Assessment of whether each role's reach is appropriate.

| Role | Data it can reach | Can grant access to others? | Assessment |
|---|---|---|---|
| Super Admin | Everything, all campuses | Yes, any role | Appropriate. Keep the number of accounts very small and add MFA |
| Management | All colleges, mostly read | Yes, college seats | Appropriate |
| Finance / Purchase | All colleges, their domain | No | Appropriate |
| Administration | One campus | Yes, location logins | Scope is right. **Revocation is broken on 11 routes (P4)** |
| HR Admin, Admin Office, Location Dept Head | One campus, hiring / staff | No | Same revocation gap (P4) |
| Accounts, Scholarship Cell | Colleges of one campus, money | No | Appropriate |
| Visitor Pass Admin, Wardens | One campus, one function | Deputy Chief Warden appoints wardens | Appropriate |
| Principal | One college | Yes, every college seat | Appropriate for the person. **Too much for a temporary stand-in (P3)** |
| Vice Principal | One college | Yes, every college seat, including Principal and College Admin | **Product decision needed**: should a VP be able to appoint a Principal? |
| College Admin | One college, every department and office role | Yes | Very broad by design. Treat as a privileged account: MFA, few holders, periodic review |
| HOD | Own departments and sub-departments | Yes, duties inside the department | Appropriate. See section 4 |
| Department Office | Same as its HOD, minus leadership actions | Should be none | **The "minus" is not enforced (P1)** |
| College Office | One college: own write areas, view of the rest | Faculty login email, staff logins | Appropriate |
| Academics, Exam Cell | One college, their domain | Exam Cell assigns duties | Appropriate |
| R&D | One college, research | R&D Coordinator seats only | Appropriate, correctly narrowed |
| R&D Coordinator | Own departments, research | No | Appropriate |
| HR, Webmaster | One college, their function | Webmaster creates logins and resets passwords | Webmaster is privileged: MFA recommended |
| T&P, Placement, Library, Hostel, PD, IQAC, Theatre, College Accounts | One college, their function | No | Appropriate |
| College Staff | Own records plus assigned duties | No | Appropriate |
| Faculty | Own records, own classes, assigned duties | No | Appropriate |
| Special Faculty | Own records, sports | No | Appropriate |
| Student | Own records only | No | Appropriate. Detained students become read-only |
| Class Leader | Own class timetable | No | Appropriate |

## 4. Can the HOD give or revoke a permission?

**Yes, for duties inside their own department. No, for roles and seats.**

| Permission | HOD can give? | HOD can revoke? | Notes |
|---|---|---|---|
| Department Office head | Yes | Yes | One per department, from own faculty or Technical staff |
| Which menu items the Department Office sees | Yes | **Menu only** | Unticking hides the page. The API still accepts the calls (P6) |
| Department Office may edit student attendance | Yes | Yes | Enforced by the API |
| Sub-HOD of a sub-department | Yes | Yes | |
| Timetable Incharge | Yes | Yes | Own departments only, checked on both give and revoke |
| Class In-charge of a section | Yes | Yes | By editing the section |
| Counsellor for students | Yes | Yes, by reassigning | |
| Subject allocation to faculty | Yes | Yes, until attendance or marks exist | |
| Mid paper setter | Yes, where "The HOD assigns" is on | Yes | Withdrawn work is kept |
| Standing attendance permission (late in / early out) | Yes | Yes | Own department's faculty, not themselves |
| Student gate pass | Approve | Yes | Periods already started stay locked |
| Acting HOD during their own leave | Yes, through leave handover | Yes, by cancelling the leave | Starts only when the leave is approved |
| HOD seat itself | **No** | **No** | Principal, VP, College Admin and above |
| Any other seat (Exam Cell, Academics, ...) | **No** | **No** | Same |
| Create a login with a higher role | **No** | **No** | |

## 5. Findings

How each was established:

- **Proven**: I ran the real code against a mocked database and observed the behavior.
- **Read**: confirmed by reading the code path, not executed.

| ID | Severity | Finding | How |
|---|---|---|---|
| P1 | Critical | Department Office head is treated as the real HOD | Proven |
| P2 | Critical | A deleted user keeps their roles for up to 24 hours | Proven |
| P3 | High | A temporary acting Principal can make permanent seat appointments | Proven (guard passes) |
| P4 | High | 11 campus-level write routes skip the live role check | Read |
| P5 | High | Acting role survives after the original holder loses the seat | Proven |
| P6 | Medium | Department Office post is silently deleted by an unrelated seat change; module revoke is menu-only | Proven (first part), Read (second) |
| P7 | Medium | Permission check costs 4 reads and is not coalesced | Proven (measured) |
| P8 | Medium | Delegate lookup reads every handover ever made | Read |
| P9 | Low | Guards reference a role that does not exist (`DEAN`) | Read |
| P10 | Low | No central permission registry | Read |

### P1. Department Office head is treated as the real HOD (Critical)

**Where:** `src/lib/auth/liveRoles.ts:85-86`, compared with `src/app/api/auth/session/route.ts:173`.

**Cause:** the sign-in route sets `realRole = "DEPARTMENT_OFFICE"` for someone holding that seat. The live re-check, which every API guard uses, only handles the College Admin seat and drops this case. `isDepartmentOffice(session)` is therefore `false` for every faculty or staff member appointed through the current flow. It still works for old standalone logins, which is probably why it was not noticed.

**What the appointee can do that they must not:**
- appoint or remove the Department Office head
- assign or remove a Sub-HOD
- rename a sub-department or change its short code
- change their own module access, including granting themselves student attendance editing
- manage a Department Office user account

**Fix:** mirror the sign-in rule in `liveRoles`: if `seatRoles` has `DEPARTMENT_OFFICE` and not `HOD`, and the HOD seat is not held through a delegation, `realRole` is `DEPARTMENT_OFFICE`. Better: move the derivation into one function both files call. Add a regression test.

### P2. A deleted user keeps their roles for up to 24 hours (Critical)

**Where:** `src/lib/auth/liveRoles.ts:73` and `:131`: `if (!snap.exists) return fallback;`

**Cause:** when the user document is missing, the check falls back to the roles stored in the cookie. A deactivated user is blocked, but a **deleted** one is not. At least seven routes delete user documents, including faculty delete and staff delete.

**Scenario:** an HOD is removed for misconduct and their faculty record is deleted. They keep HOD write access until their cookie expires.

**Fix:** a missing document means no roles. Before shipping, check in production data for any valid login with no profile document, since this change would sign those out.

### P3. A temporary acting Principal can make permanent appointments (High)

**Where:** `src/lib/roles/seatRoles.ts:69` (`canAssignSeat`), reached through `src/lib/roles/seatContext.ts`.

**Cause:** delegated roles are merged into held roles with no marker that they are temporary.

**Scenario:** the Principal takes two days of leave and hands over to a faculty member. During those two days that person can open Role Assignments and appoint themselves Principal or College Admin. The appointment does not end with the leave.

**Fix:** carry `via: "SEAT" | "DELEGATION" | "COLLEGE_ADMIN"` on each held role, and require a non-delegated role for seat assignment, user creation and settings changes. Also refuse self-appointment.

### P4. 11 campus-level write routes skip the live role check (High)

**Where:** the write handlers under `src/app/api/location/`: `users`, `offers`, `offers/[id]`, `interviews`, `interviews/[id]`, `candidates`, `candidates/[id]`, `departments`, `departments/[id]`, `vacancy-requests`, `vacancy-requests/[id]`. They are listed as exemptions in `routeGuards.inventory.test.ts:52-57`.

**Cause:** they call `verifySession()` and compare `session.role`, which is the value from the cookie.

**Scenario:** a campus Administrator is deactivated. For up to 24 hours they can still call `POST /api/location/users` and create new logins, including one for themselves.

**Fix:** move them to `requireLocationMember(...)` (or `requireRole` where Super Admin is allowed) and remove the exemptions from the test.

### P5. Acting role survives after the original holder loses the seat (High)

**Where:** `src/lib/leave/roleDelegation.ts:20-35`.

**Cause:** the roles to delegate are copied onto the leave request when it is applied for. Later, only the status and dates are checked. Nobody checks that the person on leave still holds the seat, or is still active.

**Scenario:** an HOD on a month's leave is removed as HOD on day 3. Their stand-in keeps HOD powers for the remaining 27 days, alongside the new HOD.

**Fix:** intersect the delegated roles with what the delegator currently holds. End delegations when a seat is vacated or reassigned.

### P6. Department Office grant is unreliable in both directions (Medium)

1. **Silent revoke.** `src/lib/roles/seats.ts:156` rebuilds `seatRoles` from the `roleSeats` collection. The Department Office post is not in that collection, so giving or removing *any other* seat for that person deletes their post, with no notification and no audit entry. **Fix:** preserve non-collection seat roles in `syncHolderAccess`.
2. **Revoke that does not revoke.** Module access for the Department Office is read only by navigation hooks. **Fix:** either enforce it in the API for those modules, or relabel the screen "Show in menu" so an HOD is not misled.

### P7. Permission check cost and request stampede (Medium)

Measured for a faculty login:

| Case | Database reads |
|---|---|
| One check, cold cache | 4, one after another: user doc, handover query, **the same user doc again**, faculty status query |
| 10 API calls in parallel, cold cache | **40** |
| Any call within 20 s | 0 |

A dashboard fires many API calls at once, so at 9:00 the parallel case is the normal case.

**Fix:**
1. Cache the in-flight promise, not only the result: 40 reads become 4.
2. Pass the already loaded user document into `collegeAdminPowers`: 4 become 3.
3. Run the handover query and the status query in parallel: 3 sequential round trips become about 2.

### P8. Delegate lookup grows forever (Medium)

**Where:** `src/lib/leave/roleDelegation.ts:49-51`.

`findActiveDelegates` queries by role only and filters status and dates in memory. It runs for role notifications, so every HOD notification reads every leave with an HOD handover in the college's history. It gets slower and more expensive every semester.

**Fix:** add `status == "APPROVED"` and `roleHandoverTo >= today` to the query, with the matching composite index.

### P9. Guards reference a role that does not exist (Low)

`"DEAN"` appears in the allowed lists of 7 circular-related guards. There is no such role, so it matches nobody. If the intent was Dean Academics, that person (`ACADEMICS`) may be missing access. **Fix:** decide, then replace or delete it, and type guard arguments as `UserRole` so a typo fails to compile.

### P10. No central permission registry (Low, structural)

See section 7.

## 6. Database, indexes and cache

| Item | Today | Change | Priority |
|---|---|---|---|
| Role lookup, parallel requests | Each request repeats all reads | Coalesce in-flight lookups | Before launch |
| User doc in role lookup | Read twice | Read once, pass down | Before launch |
| Handover + status lookups | Sequential | `Promise.all` | Before launch |
| `findActiveDelegates` | Unbounded history scan | Bound by status and end date | Before launch |
| Index: active delegates | None | `leaveRequests`: `roleHandoverRoles` (array), `status`, `roleHandoverTo` | With the query change. **Deploy the index first** |
| Index: delegation for one person | Equality-only, served by single-field indexes | None needed now | - |
| Role cache | In memory per instance, 20 s, never evicted | Add a size cap (LRU) | After launch |
| Revocation across instances | `forgetHeldRoles` clears one instance; others wait up to 20 s | Acceptable. Document the 20 s window | - |
| HOD department scope | Already cached 20 s | None | - |
| College Admin department list | Already cached 60 s | None | - |

Do not add a long-lived shared cache for roles. It would make revocation slower, and coalescing already removes most of the cost.

## 7. SOLID, loose coupling, plug and play

| Principle | Today | What to change |
|---|---|---|
| Single responsibility | `liveRoles` resolves roles, derives `realRole`, and applies exit, detention and sign-out rules | Split into resolvers composed by one function |
| Open / closed | A new role means editing guard lists across many routes, plus 558 inline `role === "..."` comparisons | Routes ask for a capability (`can("leave.approve")`); roles map to capabilities in one file |
| Liskov substitution | A seat-based Department Office head does not behave like a login-based one (this is P1) | One derivation for both |
| Interface segregation | Every route receives the whole session and picks fields | Give routes a small `Actor` with `can()` and `scope` |
| Dependency inversion | Permission code calls Firestore directly | Put reads behind a `RoleSource` interface. The gate pass module already does this and is the pattern to copy |

"Plug and play" in practice means: **adding a new role is one entry in one registry file, and zero route edits.** Today that is not true. Get there gradually, one domain at a time, after the defects are fixed. Do not attempt it as a single migration before launch.

## 8. Target architecture

```mermaid
flowchart LR
    R[API route] -->|"authorize('leave.approve', resource)"| P[Policy engine]
    P --> A[Actor resolver<br/>coalesced, 20 s cache]
    A --> S1[Primary role source]
    A --> S2[Seat source]
    A --> S3[Delegation source]
    A --> S4[Status source<br/>exited, detained, revoked]
    P --> C[(Capability registry<br/>role to capabilities)]
    P --> D[Scope resolver<br/>own, department, college, campus]
    P --> E{Allow or deny}
    E --> L[Audit log for grants and denials]
```

Rules the engine enforces in one place:

1. Deny by default. No user document, no roles.
2. Every held role carries how it was obtained. Temporary roles cannot grant permanent ones.
3. Nobody grants a permission they do not hold, and nobody grants one to themselves.
4. A derived permission ends when its source ends.
5. Every grant and revoke writes an audit entry.

## 9. End-to-end user flows

### Flow A: Principal appoints an HOD

```mermaid
sequenceDiagram
    participant P as Principal
    participant API as Role seats API
    participant DB as Firestore
    participant N as New HOD
    participant O as Old HOD
    P->>API: Assign HOD of CSE to N
    API->>API: Can P assign seats? Is N eligible?
    API->>DB: Transaction: seat still held by O?
    alt Someone else changed it first
        API-->>P: 409, reload and try again
    else Unchanged
        API->>DB: Set holder, close O's history, open N's
        API->>DB: Re-sync both users' seatRoles
        API->>DB: Audit ROLE_SEAT_ASSIGNED
        API-->>N: Notification: you are now HOD
        API-->>O: Notification: you are no longer HOD
    end
```

### Flow B: HOD grants and later revokes Timetable Incharge

```mermaid
sequenceDiagram
    participant H as HOD
    participant API as Timetable incharge API
    participant F as Faculty
    H->>API: Make F incharge for CSE
    API->>API: Is CSE in H's scope? Is F Office-Only?
    API-->>H: Granted
    F->>API: Edit CSE timetable
    API-->>F: Allowed
    F->>API: Edit ECE timetable
    API-->>F: 403, not their department
    H->>API: Revoke
    API-->>H: Revoked
    F->>API: Edit CSE timetable
    API-->>F: Denied
```

### Flow C: HOD goes on leave and hands over

```mermaid
stateDiagram-v2
    [*] --> Requested: HOD applies, names stand-in
    Requested --> NoPower: Waiting for approval
    NoPower --> Ended: Rejected or cancelled
    NoPower --> Scheduled: Approved, start date in future
    Scheduled --> Acting: Start date reached
    Acting --> Ended: End date passed
    Acting --> Ended: Leave cancelled
    Acting --> Ended: HOD loses the seat (needs fix P5)
    Ended --> [*]
```

### Flow D: Faculty member resigns

```mermaid
flowchart TD
    A[Status set to Resigned] --> B[Seats vacated]
    A --> C[Department Office post removed]
    A --> D[Login becomes read-only within 20 s]
    B --> E[Principal and VP notified of vacant seats]
    D --> F{Request type}
    F -- Read own profile or history --> G[Allowed]
    F -- Any write or other read --> H[401]
    A --> I[Status set back to Active]
    I --> J[Login works again<br/>Seats are NOT restored]
```

## 10. User stories and edge cases

Status: **OK** = handled today. **Gap** = handled wrongly or not at all.

### Granting

| # | User story | Edge case | Expected | Status |
|---|---|---|---|---|
| G1 | As a Principal, I appoint an HOD | Two admins assign the same seat at once | One succeeds, the other gets 409 | OK |
| G2 | As a Principal, I appoint an HOD | The person is a student | Refused | OK |
| G3 | As a Principal, I appoint an HOD | The person has resigned | Refused | OK |
| G4 | As a Principal, I appoint an HOD | The person is Office-Only Faculty | Refused | OK |
| G5 | As a Principal, I appoint an HOD | The person's account is inactive | Refused | OK |
| G6 | As an HOD, I appoint an office head | The department already has one | 409, remove them first | OK |
| G7 | As an HOD, I appoint an office head | I pick someone from another department | 403 | OK |
| G8 | As an HOD, I appoint an office head | I pick myself | Refused | OK |
| G9 | As an HOD of two departments, I appoint | No department selected | Asked to switch department first | OK |
| G10 | As an office head, I try to appoint my replacement | - | 403 | **Gap (P1)** |
| G11 | As an acting Principal, I appoint myself Principal | - | 403 | **Gap (P3)** |

### Revoking

| # | User story | Edge case | Expected | Status |
|---|---|---|---|---|
| R1 | As a Principal, I remove an HOD | They are signed in right now | Access ends within 20 s | OK |
| R2 | As an admin, I deactivate a college user | Their cookie is valid for 23 more hours | Access ends within 20 s | OK |
| R3 | As an admin, I delete a college user | Their cookie is valid for 23 more hours | Access ends within 20 s | **Gap (P2)** |
| R4 | As Super Admin, I deactivate a campus Administrator | They call the campus API | Refused | **Gap (P4)** |
| R5 | As a Principal, I remove an HOD | They had handed over to a stand-in | Stand-in loses access too | **Gap (P5)** |
| R6 | As an HOD, I untick a module for my office head | They call the API directly | Refused | **Gap (P6)** |
| R7 | As an HOD, I revoke a Timetable Incharge | The record was already deleted | No error, rest of the batch proceeds | OK |
| R8 | As the College Office, I change a faculty login email | They are signed in on two devices | Both signed out | OK |

### Temporary access

| # | User story | Edge case | Expected | Status |
|---|---|---|---|---|
| T1 | As a stand-in, I act as HOD | Leave is applied but not approved | No access yet | OK |
| T2 | As a stand-in, I act as HOD | Leave starts next week | No access until that date (IST) | OK |
| T3 | As a stand-in, I act as HOD | Leave is cancelled midway | Access ends | OK |
| T4 | As a stand-in, I act as HOD | I cover two people at once | I hold both sets of departments | OK |
| T5 | As an HOD, I hand over | I name myself | Refused | OK |

### State changes and failures

| # | User story | Edge case | Expected | Status |
|---|---|---|---|---|
| S1 | As an office head, I keep my post | I am also appointed to Exam Cell | I hold both | **Gap (P6)** |
| S2 | As a resigned faculty member, I view my history | I try to edit anything | Read allowed, write refused | OK |
| S3 | As a rehired faculty member, I sign in | I used to be HOD | Login works, HOD is not restored | OK |
| S4 | As a detained student, I pay my fee | My login is read-only | Payment allowed, other writes refused | OK |
| S5 | As any user, I use the app | Database is unreachable, no cached answer | Denied, not allowed by default | OK |
| S6 | As any user, I use the app | Database is unreachable briefly | Recent answer reused for up to 5 min | OK (note: a revocation during the outage is delayed) |
| S7 | As a faculty member + HOD, I switch "Working as" | I pick HOD of CSE | I see CSE only | OK |
| S8 | As 2,000 faculty, we open the app at 9:00 | Cold caches, parallel calls | One lookup per person | **Gap (P7)** |

### Tenant isolation

| # | User story | Edge case | Expected | Status |
|---|---|---|---|---|
| I1 | As the location Administration | I pass another campus's college id to seat management | 403 | OK |
| I2 | As an HOD of CSE | I revoke ECE's Timetable Incharge | 403 | OK |
| I3 | As a student | I request another student's data | Refused; own record is resolved from the session | OK by design, not re-tested route by route |

## 11. Implementation plan

### Phase 1: before production

Each item is small and independent, and each ships with a regression test.

1. P1: fix `realRole` for the Department Office seat
2. P2: treat a missing user document as no roles (after checking production for logins without one)
3. P4: move the 11 campus routes to the live guard
4. P3: block seat assignment through a delegated role, and block self-appointment
5. P5: intersect delegated roles with what the delegator holds now
6. P6.1: stop `syncHolderAccess` from deleting the Department Office post

### Phase 2: before full rollout to all four campuses

7. P7: coalesce role lookups and remove the duplicate read
8. P8: bound the delegate query and deploy its index
9. P6.2: decide whether module access is enforced or menu-only
10. P9: resolve `DEAN`, type guard arguments as `UserRole`
11. Load test with realistic concurrency, using `FIRESTORE_READ_LOG=1` to compare reads

### Phase 3: after launch

12. Introduce the capability registry for one domain (Leave is a good first)
13. Migrate the remaining domains one at a time
14. MFA for Super Admin, College Admin, Webmaster
15. A quarterly access review screen: who holds which seat, duty or delegation

`src/lib/auth/verifySession.ts` and `src/lib/departments/scope.ts` are protected files in this repo. Phase 1 does not need to change either. Phase 3 will, and needs explicit approval.

## 12. What this audit did not cover

- Whether each of the 822 API route files applies the right scope check. I audited the shared permission layer, seats, delegation, the Department Office and the campus routes above, and sampled the rest.
- Edge cases marked OK come from reading the code and existing tests. Only P1, P2, P3, P5, P6.1 and P7 were executed.
- The deployed system: environment variables, live Firestore rules, production data.
- Load testing. The read counts are measured against a mock. Latency at 22,000 users has not been measured.
