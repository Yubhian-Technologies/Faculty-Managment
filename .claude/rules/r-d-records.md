---
paths:
  - "src/app/*/r-and-d/record/**"
  - "src/lib/research/changeTracking*"
---

# R&D records: edit before / after verification, and the change trail

- **Owners can edit at any status** (pending, with the coordinator, rejected, sent back, approved) in all 11 modules; Research Profiles and Citation Metrics are single-record-per-person, so a still-PENDING submission is overwritten in place (POST no longer 409s).
- **Editing an APPROVED record reopens it and records exactly what moved** (`src/lib/research/changeTracking.ts`): the first edit stores the verified content as `verifiedSnapshot`, and every edit stores `pendingChanges` = `{ changedAt, changedByName, changes: [{ key, label, before, after }] }` against that snapshot (never against the previous edit; putting a value back shows no change). Approval deletes both (`clearEditTrail`). Rejection / send-back keeps them, so a resubmission still shows the diff from the last verified version.
- **Shown** by `PendingChangesPanel` (record page `/r-and-d/record/[module]/[id]`, coordinator review dialog) and `ChangedFieldsButton` (every R&D pending-tab row); the reviewer notification lists the changed field names. A coordinator's correction recomputes `pendingChanges.changes`.
- Bookkeeping keys are excluded from the diff by `BOOKKEEPING` in that file; every other key a record holds is tracked, so a new form field needs no change there.
