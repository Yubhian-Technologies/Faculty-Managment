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

## R&D decisions are atomic and version-checked (28/12/2026, audit item R3)

- **Rule:** in the nine id-keyed modules (publications, consultancy, IPR, hackathons, innovations, Ph.D. supervision, research services, seed funding, sponsored projects) R&D's approve / reject runs in ONE Firestore transaction (`lib/research/reviewDecision.ts` `applyReviewDecision`): the record must be `PENDING` (COORDINATOR_REVIEW, SENT_BACK, APPROVED, REJECTED -> 409 `BAD_STATE`) and its `updatedAt` must equal the `expectedUpdatedAt` the page sent (`lib/research/recordVersion.ts`; else 409 `STALE`; none sent -> 400). Audit and notification are sent only after it returns, so a double click or two reviewers decide and notify once.
- **Edits:** the owner's edit, R&D's edit of someone else's record and the Coordinator's forward / send back / reject / edit (`research-review`) write through `updateIfUnchanged` (status and version must still be what the route read, else 409 `STALE`). So an edit racing a decision can neither undo it nor be approved unseen, and the change trail is cleared only by approving the version that carries it.
- **UI:** every sender (the nine list pages, `ReviewActions` on the record page) sends `expectedUpdatedAt: recordVersion(row.updatedAt)`. A new module must do the same and use these helpers (the inventory test in `researchDecisions.route.test.ts` fails on a raw `ref.update(`).
- The two per-person modules (research profile, citation metrics) already required PENDING and are unchanged. Tests: `lib/research/reviewDecision.test.ts`, `app/api/college/researchDecisions.route.test.ts`.
