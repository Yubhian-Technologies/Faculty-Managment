---
paths:
  - "src/lib/leave/approvalRouting.ts"
  - "src/lib/leave/leaveTarget.ts"
  - "src/lib/leave/rerouteWaiting.ts"
  - "src/lib/leave/postRouting.ts"
  - "src/lib/leave/forwardLeave.ts"
  - "src/components/leave/LeavePostRoutingCard.tsx"
  - "src/components/leave/LeaveApprovalRoutingCard.tsx"
---

# Leave approval routing (who a leave / permission request goes to)

- College setting `leaveApprovalRouting`: per requester role ONE approver, or a list - **any one** decides. Card: Settings > Leave Approval Routing (+ / x).
- A request stores the lowest approver as `status` (`PENDING_*`) and, only when there are several, all in `approverStages`. Never test the status alone for "may this role see / decide it": use `waitingStages` + `canDecideStage` (the Principal also acts on Vice Principal ones). An HOD-forwarded "Other" counts by its status only.
- Submit, edit and re-routing use one rule, `resolveLeaveTarget` (escalation past the HOD, unit head, Office-Only).
- The Department Office seat is not HOD for the holder's OWN leave / permission / event request (`lib/leave/officeSeat.ts`): routed by their other roles, no HOD handover, and nobody decides their own at the HOD stage.
- Saving changed routing moves the requests still waiting for that role (`rerouteWaitingRequests`): not HOD-forwarded or expired ones; notifications go to the new approvers.
- Tests: `lib/leave/{approvalRouting,rerouteWaiting}.test.ts`.

## Leave approval by post (leave only)

- College setting `leavePostRouting` (card: Settings > Leave Approval by Post), pure rules and server reads in `lib/leave/postRouting.ts`: requester `seat:<id>` | `role:<ROLE>` | `unit:<name>` (head) | `unitHead` -> `seat:<id>` (a Principal / VP level seat) | `AUTO`. No post or name is written into code. No rule = the role routing above. Only the person's most senior posts are looked at.
- A rule wins over the role routing, office units, Functional Units and Office-Only. The request stores `approverPost` {seatId, title} with PENDING_PRINCIPAL / PENDING_VICE_PRINCIPAL; the holder is read live. Only the holder decides (`lockedToAnotherPost`, 403 `WITH_APPROVER_POST`); others see it locked (`postLocked`). Vacant post = the Principal; own post = the role routing.
- `AUTO` stores `autoApproval` and `lib/leave/autoApprove.ts` approves ("Other" still goes to an approver). Saving rules moves waiting leave requests but approves none.
- **Two steps** ("forwarded by Y, approved by Z"): the rule value is `<forwarder>>seat:<id>`, forwarder = `HOD` (the person's HOD / unit head; only for `role:` keys below the HOD) or `seat:<id>`. While with the forwarder, `status` / `approverPost` name the forwarder and `forwardTo` names the approver; `lib/leave/forwardLeave.ts` then moves it on and stamps `forwardAction` (never `hodAction`, which means the HOD decided it). Forwarding approves nothing and touches no balance; the forwarder may reject. The approver is refused until then (403 `WAITING_TO_BE_FORWARDED`). Forwarder vacant, the requester, or the approver too = straight to the approver. Once forwarded: not editable, not moved by a settings change.
- `role:PANEL_MEMBER` / `role:COLLEGE_STAFF` may have a rule (never `AUTO`); it ranks below any post the person holds.
- Permissions and event requests never read it. Tests `lib/leave/postRouting.test.ts`, `lib/leave/forwardLeave.emulator.test.ts`. One college's Faculty rule by script: `scripts/set-faculty-leave-forwarding.mjs`.
