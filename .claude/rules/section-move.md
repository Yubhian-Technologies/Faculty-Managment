---
paths:
  - "src/lib/sections/**"
  - "src/app/api/college/sections/**"
  - "src/app/(dashboard)/hod/sections/**"
  - "src/components/sections/**"
---

# Section move: department / year / course / branch, every record follows (`lib/sections/sectionRelocate.ts`)

- **When:** Edit Section (`PATCH /api/college/sections/[id]`) changes the department, year, course, or the branch from one branch to another (`isSectionMove`). Adding or clearing a branch moves nothing.
- **What moves** (only values still equal to the OLD ones): students (department or branch + name + year + course, with history), `STUDENT_SECTION_COPIES`, detained / discontinued "from" fields, `SECTION_NAME_COPIES` + `SECTION_ID_ONLY` (`timetableSlots`, `counsellingPeriods`) by `sectionId`, `SECTION_NAME_LISTS`, Student Permissions, sports, legacy free-text assignments (only when unambiguous). Not moved: audit logs, receipts, issued documents, semester archives, Mid timetables, seating plans.
- **Order:** `startSectionMove` (transaction: duplicate check, `claimSectionKey` for the new identity, `pendingMove`) -> students -> copies -> the section's identity LAST. A failure is retried once, then 500 `MOVE_NOT_FINISHED`; `{ retryMove: true }` finishes it (`MovePendingNotice`). Meanwhile identity edits are 409 `MOVE_PENDING` and Delete is refused. A rename in the same save runs afterwards with the rename engine.
- **Preview:** `dryRun: true` returns counts and curriculum warnings and writes nothing (same code path as the move).
- **Journal:** every write stores what it replaced in `colleges/{c}/sectionMoveJournal` in the same batch; `undoSectionMove(db, collegeId, moveId)` puts it back (no screen; the move id is in the `SECTION_MOVED` audit entry).
- **Adding a record that stores `sectionId` with department / year / course:** add it to the engine and to `SECTION_MOVE_TYPE_COVERAGE` (`sectionRelocate.inventory.test.ts`).
- **Before the first real move in production, take a Firestore export** - the move rewrites history.
- Read-only check for older moves: `node scripts/audit-section-strays.mjs [collegeId]`.
- Tests: `sectionRelocate.emulator.test.ts`, `sectionRelocate.inventory.test.ts`.
