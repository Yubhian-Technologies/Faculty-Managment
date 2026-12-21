---
paths:
  - "src/lib/studentPermissions/**"
  - "src/lib/approvals/**"
  - "src/components/studentPermissions/**"
  - "src/app/api/college/student-permissions/**"
---

# Student permissions (On Duty)

- Lists are query specs (`specs.ts`, `scoping.ts`), never load-then-filter. A new filter shape needs a composite index in `firestore.indexes.json`.
- New requests must carry `buildIndexFields` output; old ones get it from `scripts/backfill-permission-index-fields.mts`.
- Every HOD change and revoke writes `permissionAudit` (create-only) in the same transaction.
- Revoking after a covered day has arrived needs KEEP or REMOVE.
- The first approval closes the request; later stages are escalation levels.
- Full note: `docs/student-permission-overhaul.md`.
