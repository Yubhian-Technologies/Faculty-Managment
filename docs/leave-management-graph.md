# Leave management: dependency graph, core flows and issues

Based on `feat/hod-other-leave` at `cd7525b24`, 30/12/2026.

- 231 leave files, about 23,800 lines.
- No import cycles.
- Two separate systems: **college leave** (almost everything) and **campus staff leave** (`api/location/leave`), which shares no code with it.

## 1. Layer graph

```mermaid
flowchart TB
  subgraph UI
    APPLY[LeaveApplyForm]
    QUEUE[LeaveApprovalQueue]
    PROFILE[LeaveProfileView]
    PERMUI[Permission dialogs and queue]
  end
  subgraph API
    A_POST["leave/applications"]
    A_ID["leave/applications/[id]"]
    A_ADJ["[id]/adjustment-response"]
    A_PERM["leave/permissions"]
    A_MGMT["management/leave-approvals"]
    A_FU["functional-units/leave"]
    CRON["cron/leave-daily"]
  end
  subgraph RULES["Routing and rules"]
    TARGET[leaveTarget] --> ROUTE[approvalRouting]
    TARGET --> SEAT[officeSeat]
    APPRULES[applicationRules]
    OVERLAP[overlap]
    EXPIRY[expiry]
  end
  subgraph DECIDE["Decisions and balance"]
    HOD[hodStageDecision]
    FINAL[decideFinalStage]
    TX[decisionTx] --> BAL[balanceEngine]
    HOD --> TX
    FINAL --> TX
  end
  subgraph COVER["Class cover"]
    ADJ[adjustmentRequests]
    PERIOD[periodCoverage]
  end
  DB[(Firestore)]

  APPLY --> A_POST
  QUEUE --> A_ID
  QUEUE --> A_MGMT
  PROFILE --> A_ID
  PERMUI --> A_PERM
  A_POST --> TARGET
  A_POST --> APPRULES
  A_POST --> OVERLAP
  A_POST --> PERIOD
  A_POST --> ADJ
  A_ID --> TARGET
  A_ID --> HOD
  A_ID --> FINAL
  A_ID --> TX
  A_ADJ --> ADJ
  A_MGMT --> FINAL
  A_FU --> HOD
  CRON --> EXPIRY --> TX
  BAL --> DB
  TX --> DB
  A_ID -. "direct writes, no lock" .-> DB
  A_ADJ -. "direct writes, no lock" .-> DB
  A_PERM -. "direct writes, no lock" .-> DB
```

The dotted edges are where most of the serious bugs are.

## 2. Who else depends on leave

A change to these modules reaches well beyond the leave screens.

```mermaid
flowchart LR
  DC["dayCounter (52 importers)"] --> TT[Timetables]
  DC --> DASH[Dashboards and day reports]
  BE["balanceEngine (37)"] --> FAC[Faculty monthly upload]
  BE --> REG[Attendance regularization]
  DP["leaveDayParts (28)"] --> CHK[Check-in and early check-out]
  DP --> INV[Invigilation, class adjustments]
  HC["holidaysCount (26)"] --> PAY[Payroll]
  HC --> ATT[Attendance reports]
  PC["periodCoverage (24)"] --> STU[Student timetables]
  PC --> MARK[Student attendance posting]
  RD["roleDelegation (7)"] --> AUTH[Session, live roles, department scope, notify]
```

`roleDelegation` has few importers but the widest security reach: an approved leave grants roles through sign-in and every API guard.

## 3. Core flows

### 3.1 Leave request lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING_ACCEPTANCE: substitutes or handover named
  [*] --> PENDING_HOD: faculty, supporting staff
  [*] --> PENDING_VICE_PRINCIPAL: HOD, office roles (college setting)
  [*] --> PENDING_PRINCIPAL
  [*] --> PENDING_MANAGEMENT: Principal's own
  PENDING_ACCEPTANCE --> PENDING_HOD: all accept
  PENDING_HOD --> APPROVED
  PENDING_HOD --> REJECTED
  PENDING_HOD --> PENDING_VICE_PRINCIPAL: "Other" forwarded
  PENDING_VICE_PRINCIPAL --> APPROVED
  PENDING_PRINCIPAL --> APPROVED
  PENDING_MANAGEMENT --> APPROVED
  APPROVED --> CANCELLED: requester
  APPROVED --> REVOKED: approver
  PENDING_HOD --> EXPIRED: first day passed
  PENDING_HOD --> CANCELLED
```

### 3.2 What happens at each step

| Step | Path | Balance | Side effects |
|---|---|---|---|
| Apply | `applications` POST, `resolveLeaveTarget`, `createLeaveRequestOnce` | none reserved | cover requests, notify approver |
| Accept cover | `adjustment-response` | none | moves to approver after the last one |
| Approve | `decideHodStageLeave` or `decideFinalStageLeave`, `decisionTx` | days added to `used`; excess is Loss of Pay | attendance marked On Leave, substitutes told |
| Cancel / Revoke | `[id]` PATCH, `shortenApprovedLeave` | days returned | attendance cleared |
| Expire | `leave-daily` cron, or opening a queue | none | requester told |

Permission requests are a separate, shorter flow: `PENDING_*` to `APPROVED` / `REJECTED` / `CANCELLED`. No balance transaction.

## 4. Issues

**30/12/2026:** issues 1, 2, 6 and 7 are fixed and tested on `.claude/worktrees/deptleave`, not yet committed. The rest are open.

"Reproduced" means it was run against an in-memory database. "Code" means found by reading and not yet run.

| # | Severity | Issue | Where | Evidence |
|---|---|---|---|---|
| 1 | Critical | A cancelled leave comes back as pending if a substitute accepts at the same moment. The requester believes it is cancelled, and it can still be approved. | `applications/[id]/adjustment-response/route.ts` (the `ref.update`) | Reproduced |
| 2 | High | Two substitutes accepting together: one acceptance is lost and the request stays at `PENDING_ACCEPTANCE` until it expires. | same | Reproduced |
| 3 | High | Editing a leave while an approver decides it can put an approved leave back to pending. A second approval would charge the balance twice. | `applications/[id]/route.ts:728` (`EDIT`) | Code |
| 4 | High | Someone acting as Principal can approve their own waiting leave (handed-over role, or role given after they applied). Only the Vice Principal is blocked. | `applications/[id]/route.ts`, Principal stage | Reproduced for the decision; the role change is assumed |
| 5 | High | Campus leave: a department head can file leave into **another campus**; the location in the request is not checked. No screen does this, a direct request can. | `api/location/leave/route.ts` POST | Code |
| 6 | Medium | A permission cancelled by the requester can still end up Approved. | `leave/permissions/[id]/route.ts` | Reproduced |
| 7 | Medium | A balance record first created by an approval or rejection has no entitlement, so the year setup skips it and **Earned Leave carried forward is lost**. Possible now for January 2027 leaves decided before that year's balances are opened. | `decisionTx.ts` + `balanceEngine.ts` `initBalancesForYear` | Code |
| 8 | Medium | Carry-forward is calculated once, when next year's record is created. Year-end leave approved after that is not subtracted. | `balanceEngine.ts` | Code |
| 9 | Medium | Campus leave: any approval deducts exactly 1 day, however long the leave; a department head can approve leave they filed, for any department. | `api/location/leave/[id]/route.ts` | Code |
| 10 | Medium | If marking attendance or notifying fails after approval, the leave stays Approved, the approver sees an error, and a retry is refused. Attendance stays unmarked. | `decideFinalStage.ts`, `hodStageDecision.ts` | Code |
| 11 | Low | When a college record has no entitlement, the default ignores the college's own leave rules. | `decideFinalStage.ts`, `hodStageDecision.ts` (`LEAVE_TYPE_SEED`) | Code |
| 12 | Low | Cancellation notices are routed by the active role, not every role the person holds. | `applications/[id]/route.ts`, `CANCEL` | Code |
| 13 | Low | A leave crossing 31 December is charged entirely to the first year. | `applications/route.ts`, `decisionTx.ts` | Code; may be intended |

Not audited: the UI components, upload routes, history import, payroll's use of leave, and Firestore security rules.

## 5. Root causes

1. **Two ways to write a request.** Decisions go through `decisionTx` (locked). Accept, edit, revise, proof and permission writes update the document directly. Issues 1, 2, 3 and 6 all come from this.
2. **Self-approval is checked stage by stage**, so each stage can miss it (issue 4). One check before every decision would cover all of them.
3. **Route files are very large** (`[id]/route.ts` is 1,222 lines, `applications/route.ts` 944), with the rules inline.
4. **Campus leave never got the college module's safeguards** (issues 5 and 9).

## 6. Suggested order of work

1. Issues 1, 2, 3, 6: write through a transaction that rechecks the status.
2. Issues 4 and 5: two small guard checks.
3. Issue 7: initialise the year's balances before any approval or rejection writes to them. Do this before January approvals build up.
4. Issues 8 to 13: decide the intended behaviour, then fix.
