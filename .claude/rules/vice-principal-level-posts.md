---
paths:
  - src/lib/roles/**
  - src/components/roles/**
  - src/lib/leave/autoApprove.ts
---

# University leadership posts (Vice Chancellor, Pro Vice Chancellor, Registrar)

- Not roles: each is a role seat with `role: "PRINCIPAL"` told apart by its `label` (`LEADERSHIP_POST_TITLES` in `lib/roles/seatRoles.ts`), one of each per college, created from Role Assignments > Add Role. The holder has the Principal's whole access, dashboard, approvals and notifications; guards, `verifySession.ts` and `proxy.ts` are unchanged. The Vice Principal stays a separate `VICE_PRINCIPAL` seat.
- **Own leave and permissions are approved on submission** (`lib/leave/autoApprove.ts`, permission POST): leave once any substitutes have accepted; "Other" leave still goes to an approver (paid / unpaid must be marked).
- **Where "the Principal" means one person**, post-only holders are left out (`postOnlyHolderUids`, `lib/roles/leadershipPosts.ts`): Management's Principal attendance, certificate "Principal" steps, the Principal as a document sender.
- `syncHolderAccess` writes `users.seatTitle`, which renames the "Working as" entry. Approval trails elsewhere still say "Principal".
- Seats made before this (role `VICE_PRINCIPAL` with a leadership label) keep Vice Principal access until `node scripts/convert-leadership-posts.mjs --apply` (dry run by default).
- Leadership with no academic department is filed under "University Administration" (code UA, `lib/departments/universityAdministration.ts`): offered on the college-level Add Faculty, Import, Staff Profiles filter and "Not on the faculty roster" card. It is not a department document.
