---
paths:
  - "src/lib/leave/approvalRouting.ts"
  - "src/lib/leave/leaveTarget.ts"
  - "src/lib/leave/rerouteWaiting.ts"
  - "src/components/leave/LeaveApprovalRoutingCard.tsx"
---

# Leave approval routing (who a leave / permission request goes to)

- College setting `leaveApprovalRouting`: per requester role ONE approver, or a list - **any one** decides. Card: Settings > Leave Approval Routing (+ / x).
- A request stores the lowest approver as `status` (`PENDING_*`) and, only when there are several, all in `approverStages`. Never test the status alone for "may this role see / decide it": use `waitingStages` + `canDecideStage` (the Principal also acts on Vice Principal ones). An HOD-forwarded "Other" counts by its status only.
- Submit, edit and re-routing use one rule, `resolveLeaveTarget` (escalation past the HOD, unit head, Office-Only).
- The Department Office seat is not HOD for the holder's OWN leave / permission / event request (`lib/leave/officeSeat.ts`): routed by their other roles, no HOD handover, and nobody decides their own at the HOD stage.
- Saving changed routing moves the requests still waiting for that role (`rerouteWaitingRequests`): not HOD-forwarded or expired ones; notifications go to the new approvers.
- Tests: `lib/leave/{approvalRouting,rerouteWaiting}.test.ts`.
