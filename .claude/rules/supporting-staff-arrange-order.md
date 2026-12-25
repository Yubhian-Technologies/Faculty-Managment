---
paths:
  - "src/app/(dashboard)/college-office/non-technical-staff/**"
  - "src/app/api/college/supporting-staff-order/**"
  - "src/lib/supportingStaff/staffOrder.ts"
---

# Supporting Staff: Arrange Order

- College Office > Supporting Staff is grouped by department / unit, in the arranged order, else earliest Date of Joining first.
- **Arrange Order** (drag or up / down, inside one group): College Office, Principal, VP via `PUT /api/college/supporting-staff-order` {department, order}; empty order = reset. Offered only when Staff Group, Category and Status are All, so the whole group is saved.
- Stored in ONE doc `colleges/{c}/settings/supportingStaffOrder` = {departments: {name: staffId[]}}; `GET api/college/supporting-staff` stamps `orderRank` (display only).
- Only the College Office page sorts by it; HOD / Principal supporting staff lists keep name order.
