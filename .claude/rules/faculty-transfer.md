---
paths:
  - "src/lib/faculty/transfer*"
  - "src/lib/faculty/executeTransfer*"
  - "src/app/api/college/faculty/transfer*/**"
  - "src/app/(dashboard)/hod/faculty/transfer/**"
---

# Faculty department transfer

- **One move:** `lib/faculty/executeTransfer.ts` (record, login mirror, history, retag, notices, audit). Used by the office transfer (College Office / Principal / VP, `api/college/faculty/transfer`, no handover) and by an accepted HOD request.
- **HOD request** (`/hod/faculty/transfer`, `api/college/faculty/transfer-requests`, `lib/faculty/transferRequests.ts`, `colleges/{c}/facultyTransferRequests`): the HOD of the person's department chooses per teaching assignment and per counselee section "keep" (default) or a colleague of their own department; nothing changes until the target department's HOD accepts. One waiting request per person.
- **On accept:** handovers first (`replaceAssignmentFaculty`, so past attendance and marks follow the new faculty; counselees: `mentorUid` + counselling sync), then the move. An item that can't move (class open today, pending swap, substitute set) stays with the person and is listed in `notMoved`; it never stops the rest.
- **Not handed over by this flow:** posts (must be changed in Role Assignments first), lab in-charge and other roles.

- A request left in PROCESSING (the server stopped midway): after 10 minutes the accepting HOD gets Retry, which runs Accept again (`lib/transferClaim.ts`); if the person had already moved, it finishes the records and marks it Accepted. Reject / Cancel are not allowed then.
