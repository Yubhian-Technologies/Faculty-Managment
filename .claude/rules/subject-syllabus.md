---
paths:
  - "src/app/*/academics/syllabus-approvals/**"
  - "src/app/*/academics/syllabus/**"
  - "src/app/*/hod/subjects/syllabus/**"
  - "src/app/*/panel/syllabus/**"
  - "src/app/api/college/subjects/**"
  - "src/app/api/college/syllabus-approvals/**"
  - "src/lib/subjects/syllabus*"
  - "src/types/subjectSyllabus*"
---

# Subject syllabus (HOD prepares, Academics freezes)

- `colleges/{c}/subjectSyllabus/{subjectId}` (one per master subject, every branch; `types/subjectSyllabus.ts`): units (title + topics), COs each with its `unit`, CO -> PO1-PO11 / PSO1-2 ticks, status DRAFT -> SUBMITTED -> FROZEN (or RETURNED with remarks), `version` (stale -> 409), `history` (who / when / what, old -> new; capped). Rules pure in `lib/subjects/syllabus.ts` (`cleanSyllabus`, `syllabusStep`, `syllabusChanges`, tests), server `syllabusServer.ts`.
- **Who:** the HOD of the subject's Subject Department (`reviewingDepartment(..., true)` - own / sub-department, never a coordinated branch; no Subject Department = nobody until Academics sets it) prepares and submits on HOD > Subjects ("Your department" rows) or Mid Question Papers > "Subjects your department looks after" -> `/hod/subjects/syllabus/[subjectId]`. **Academics (Dean Academics = the ACADEMICS login; Super Admin may act)** freezes or returns at `/academics/syllabus-approvals` (`GET /api/college/syllabus-approvals`), and once frozen is the only one who edits it - each change in `history` + audit `SYLLABUS_CHANGED` + HODs notified. API `GET/PUT/POST /api/college/subjects/[id]/syllabus-outcomes`. The syllabus PDF (`subjects/[id]/syllabus`) is refused to everyone but Academics once submitted / frozen; a PDF change after freezing is recorded too. (`/academics/syllabus` stays the old redirect to Curriculum documents.)
- **Mid prep reads it:** new banks / papers store `outcomesId = syllabus__{subjectId}`; `loadOutcomes` returns the FROZEN syllabus for such ids (older banks keep their per-branch `subjectOutcomes`, untouched). Faculty no longer enter units / COs / mapping: the wizard's steps 2-3 are read-only from the syllabus (`canEditOutcomes: false`, `syllabus` on the prepare response); not frozen -> `NO_SYLLABUS` issue (`withSyllabus` in `setup.ts`) blocks starting. Question editors offer the question's unit's COs (`cosOfUnit`) and show the mapped POs. Academics can't remove a unit / CO that questions use (`outcomeConflicts`). Progress rows show the syllabus status. Faculty read it at `/panel/syllabus/[subjectId]`.
