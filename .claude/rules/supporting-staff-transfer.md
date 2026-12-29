---
paths:
  - "src/lib/supportingStaff/transfer*"
  - "src/app/api/college/supporting-staff/transfer*/**"
  - "src/components/supportingStaff/StaffTransferPage.tsx"
  - "src/app/(dashboard)/hod/supporting-staff/transfer/**"
---

# Supporting Staff department transfer

The same flow as the faculty transfer (`.claude/rules/faculty-transfer.md`), for **Department-group** supporting staff only (`staffGroupOf` = DEPT, active). College / Admin staff belong to an office unit, not an academic department, so they are never listed or moved here.

- **One move:** `lib/supportingStaff/transfer.ts` `executeStaffTransfer` (record `department`, login mirror, `departmentHistory`, `orderRank` cleared, attendance / leave / permissions retagged with `retagPersonRecords`, notices, audit `STAFF_TRANSFERRED`). Staff records carry no `departmentId`, so one is written only if the record already has it.
- **Office transfer** (College Office / Principal / VP; `api/college/supporting-staff/transfer`, buttons "Transfer Staff" on `/college-office/non-technical-staff` and `/principal/faculty/supporting-staff`): GET list, POST with `dryRun`, a reason, a Date of Transfer not in the future. 409 `TRANSFER_BLOCKED` while the person holds a post in the department they leave (`transferBlockers`, shared with faculty).
- **HOD request** (`/hod/supporting-staff/transfer`, `api/college/supporting-staff/transfer-requests`, `colleges/{c}/supportingStaffTransferRequests`): the HOD of the person's department sends, the target department's HOD accepts / rejects, the sender can cancel; one waiting request per person; the target needs an HOD. There is no handover step (staff have no teaching assignments or counselees).
- Not covered: moving between office units, or between the Department / College / Admin groups (still Edit Staff).
- Tests: `app/api/college/supporting-staff/staffTransfer.route.test.ts`.

- A request left in PROCESSING (the server stopped midway): after 10 minutes the accepting HOD gets Retry, which runs Accept again (`lib/transferClaim.ts`); if the person had already moved, it finishes the records and marks it Accepted. Reject / Cancel are not allowed then.
