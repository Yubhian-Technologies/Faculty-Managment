---
paths:
  - src/lib/roles/**
  - src/components/roles/**
---

# Vice Principal level posts (Vice Chancellor, Pro Vice Chancellor, Registrar)

- Not roles: each is a role seat with `role: "VICE_PRINCIPAL"` told apart by its `label` (`VICE_PRINCIPAL_SEAT_TITLES` in `lib/roles/seatRoles.ts`), one of each per college, created from Role Assignments > Add Role. The holder gets the whole Vice Principal dashboard, approvals and notifications; guards, `verifySession.ts` and `proxy.ts` are unchanged.
- `syncHolderAccess` writes `users.seatTitle` (absent for a Vice Principal) which only renames the "Working as" entry. Approval trails still say "Vice Principal".
- A new title = add it to that list.
- Leadership with no academic department is filed under "University Administration" (code UA, `lib/departments/universityAdministration.ts`): offered on the college-level Add Faculty, Import, Staff Profiles filter and "Not on the faculty roster" card. It is not a department document.
