---
paths:
  - "src/lib/checkOutBlockers/**"
  - "src/app/api/college/attendance/check-out/**"
  - "src/app/api/college/attendance/check-out-override/**"
  - "src/app/api/admin/settings/check-out-blockers/**"
  - "src/components/attendance/EarlyCheckOutButton.tsx"
  - "src/components/colleges/CheckOutBlockersCard.tsx"
---

# Check-out approval block (requests waiting for the person's own decision)

- **Switch (per college, Super Admin > Colleges > <college> > Features > Check-Out Approval Block):** `colleges/{c}/settings/checkOutBlockers` `{ enabled, types[], allowOverride }`, `GET/PUT /api/admin/settings/check-out-blockers/[collegeId]` (SUPER_ADMIN, audit `CHECK_OUT_BLOCKERS_SET`, 60 s cache `lib/checkOutBlockers/settings.ts`). Missing / unreadable / no kind ticked = off and every check-out is exactly as before (one cached read).
- **Kinds (`BLOCKER_TYPES`, `sources.ts`):** Student Permissions, Gate Passes, Certificate Approvals, Event Requests, Faculty Leave, Faculty Permissions. Each source REUSES the module's own inbox (`listInboxPage`, gate passes `listInbox`, certificates `listInbox`, events `listInbox`) so the number that blocks is the list the person sees; leave and short permissions use the same `waitingStages` rule as their approvals queues. Never re-write routing (year owners, seats, delegates, unit heads) here. Add a kind: one entry in `BLOCKER_TYPES` / `BLOCKER_LABELS` / `hrefFor` (rules.ts) and one function in `SOURCES`.
- **Only the person's OWN step counts.** The Principal / Vice Principal inbox of Student Permissions lists every pending request of the college, so for them only their own step key counts (`PRINCIPAL|*` / `VICE_PRINCIPAL|*`). A College Admin's act-for-anyone view (`onBehalfAll`) is never used. Their own requests never count. A Vice Principal-only item blocks the Vice Principal, not the Principal.
- **Principal / Vice Principal:** a request is one record; when either decides it, it leaves both lists. A request routed to both (leave approvers, the Principal step of an event) blocks both until one decides. The check is live at every check-out (no per-person flag, no cache of the counts).
- **Gate:** `attendance/check-out` GET returns `blockers`; POST refuses 409 `PENDING_APPROVALS` FIRST, before the early / classes checks and before the face / phone proof (a passkey challenge is never used up). A kind that cannot be read is skipped and logged - a failing read never locks anyone in.
- **Check Out Anyway (`allowOverride`, default on, switchable per college):** `POST /api/college/attendance/check-out-override` {reason 3-300} saves `checkOutBlockerOverride {reason, atMs, items}` on today's `attendanceRecords` doc (audit `CHECK_OUT_BLOCKER_OVERRIDE`) and the check-out then passes for 30 minutes. It does not touch the four self-attendance pages: `EarlyCheckOutButton` does the asking. Reports show it as a remark (`checkOutOverrideNote` / `withOverrideNote` in `attendance/report` and `PersonMonthlyAttendanceView`).
- **Not changed:** `verifySession.ts`, `scope.ts`, `firestore.rules`, the modules' own inboxes. Tests `lib/checkOutBlockers/{rules,server}.test.ts`.
