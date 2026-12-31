---
paths:
  - src/lib/labs/**
  - src/components/labs/**
  - src/types/labs.ts
  - src/app/api/college/labs/**
  - src/app/api/college/lab-roles/**
  - src/components/timetable/AssignLabDialog.tsx
  - "src/app/(dashboard)/*/labs/**"
---

# Labs (rooms mapped to timetable slots, weekly schedule, free slots)

## Model

- `colleges/{id}/labs/{labId}`: `name`, `roomCode?`, `department` (owner, the key `slot.department` and the scope functions use), `departmentId`, `sharedWith[]`, `visibleTo[]` (owner + shared; one `array-contains-any` query through `getInChunks`, single-field indexes only), `staff[]` (`roleKey`, `roleLabel` copy, person type + id + name), `isActive`.
- `colleges/{id}/labRoleSettings/{departmentId}`: the role definitions of a department. Absent means the defaults (Lab In-charge: Faculty, Lab Programmer: Supporting Staff). Role **keys are stable**: a rename keeps the people; removing a role still in use is blocked.
- `timetableSlots.labId` + `classroom` = the lab's display name (`labDisplayName`: room code + name). Every existing timetable view, PDF and student view shows the lab through `classroom` with no change. `DraftSlot.labId` carries it through drafts.

## Rules

- **Nothing is seeded.** The HOD creates labs, roles and people; everything can change later.
- A lab is shared with other departments only by an explicit `sharedWith`. Removing a department that still has slots in the lab is blocked.
- **A lab clash is a warning, not a block** (sections may deliberately share a lab). A clash needs a *different section* at an overlapping **clock** interval (years run different period clocks, so never compare period numbers). Reuses `cellsOverlap` / `periodInterval` / `loadTimingLookup` from `timetable/facultyOverlap.ts`.
- "Busy" means the published timetable uses the lab. (One-off date blocks are a later phase, not built.)
- Renaming a lab rewrites `classroom` on its slots (`ChunkedBatch`) and calls `expireFacultySlots`. A lab used by any slot cannot be deleted (deactivate it instead).
- **A generated slot's lab is set in the draft editor** ("Set lab", PATCH action `lab`): the persisted draft owns generated slots on republish. `publishDraft` re-reads the labs in its transaction and drops a deleted lab.
- Pinned slots take a lab from Teaching Assignments (`LabPicker`, practical rows) or `timetable-slots` POST.

## Access

- Reads: every college role. Writes (`LAB_WRITE_ROLES` = HOD, PRINCIPAL, VICE_PRINCIPAL): an HOD only for `editableDepartmentNames(scope)`; Principal / VP any department. People pickers are limited to `facultyManageableDepartmentNames`.
- Pages: `/hod/labs`, `/principal/labs` (College Office: read-only schedule), `/panel/labs`, `/student/labs`, `/college-staff/labs` ("My Labs": `schedule?mine=1`, the labs naming the signed-in Supporting Staff member). Nav visibility is cosmetic; the API guards enforce.
- Not done: audit-log entries (needs a `core.ts` union change), one-off date blocks.
- Download: PDF / Excel of the labs on screen (`components/labs/labExport.ts`, every Lab Schedule view).
