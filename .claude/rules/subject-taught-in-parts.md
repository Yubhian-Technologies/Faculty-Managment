---
paths:
  - "src/app/api/college/subjects/**"
  - "src/lib/midBank/server*"
  - "src/lib/subjects/parts*"
---

# Subject taught in parts (e.g. BEEE: Electrical units 1-3 by EEE, Electronics 4-6 by ECE)

- Academics > Curriculum > Subjects > "Taught in Parts" (`SubjectPartsDialog`, `GET/PUT/PATCH /api/college/subjects/[id]/parts`, `SubjectMasterService.setParts` / `setPartPlan`, pure `lib/subjects/parts.ts`): `Subject.parts` = two parts {key A|B, name, units, department} (every unit in one part; a frozen syllabus' units exactly; the two departments become the Subject Departments), `Subject.partFirst[sectionId]` = the part a section is taught first (default A; Mid 1 = that part, Mid 2 = the other), `teachingAssignments.part` = the part each faculty row teaches. Audit `SUBJECT_PARTS_CHANGED` / `SUBJECT_PART_PLAN_CHANGED`. Refused: changing a part with papers being prepared for it; changing a section's order once a part paper it wrote is printed.
- **Mid papers per part:** the Mid paper flow reads `bankTeachingFor` / `bankTeachingForCached` (`lib/midBank/server.ts`; `teachingFor(..., { parts: true })`): a parted subject's rows get `branch` = the part's label `partBranchLabel` ("Electrical (Part A)", `realBranch` = the section's department, `taughtPart`). So setters (HOD mode, per part only - no group / all-branches), papers, approval (`reviewDepartmentsOf` -> the part's department), the units (`partUnitSplit` as the Mid split), the Exam Cell's choice (one row per part with `partSections`, choice keyed by the part label), the printed header ("CSE (CSE-A) · ECE (ECE-A)") and marks (`questionSheetsFor` -> `midPaperBranch(subject, sectionId, ...)`) all work per part. Mid timetable, seating, invigilation, attendance and the Mid marks overview stay per branch. CIE with-Mid units for parted subjects are not yet checked against the part.
