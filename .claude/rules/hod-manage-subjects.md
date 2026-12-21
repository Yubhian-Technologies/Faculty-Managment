---
paths:
  - "src/app/(dashboard)/hod/subjects/**"
  - "src/app/api/college/hod/subject-semester/**"
  - "src/components/hod/HodSubjectManager*"
  - "src/lib/subjects/hodSubjectImpact*"
---

# HOD manages their department's subjects (HOD > Subjects)

- **What the HOD can do:** for their OWN department (or a sub-department / managed branch they may edit - `canHodEditDepartmentId`; a "branch where your subjects are taught" stays view only), per course + year + semester: **Add Subjects** (pick from the regulation's master subjects, `POST /api/college/hod/subject-semester`, same `SubjectAssignService` and checks as Academics > Assign), **Edit** hours / credits of the department's copy (`PATCH`, same hours cascade as Academics), **Remove** (`DELETE ...&confirm=1`). **Subjects Matrix** tab = `SubjectsMatrixExplorer` (HOD-scoped by its API, no links to Academics pages).
- **Masters are never created, edited or deleted by an HOD** - a master is shared by every department (Academics > Curriculum, see `academics-curriculum.md`). A missing subject is added by Academics first.
- **Remove shows the impact first** (`GET .../impact`, `lib/subjects/hodSubjectImpact.ts`): live teaching assignments (faculty, section), timetable periods, attendance records, marks sheets, and what stays with the subject (question banks, COs, syllabus, other departments using it). The HOD ticks a confirmation; then the semester's teaching assignments of the subject and their timetable periods are deleted (`deleteAssignmentWithSlots`) and the department's semester copy is unassigned.
- **Nothing that was taught is deleted:** if any of those teaching assignments has attendance or entered marks, the removal is refused (409, `blockers`) - same principle as `timetable/reset`. Attendance, marks, banks, results are never touched. Audit `SUBJECTS_ASSIGNED` / `SUBJECT_UPDATED` / `SUBJECT_UNASSIGNED` (details `by: "HOD"`).
- Academics routes (`CURRICULUM_ROLES`) are unchanged; the HOD routes are separate and guarded `requireCollegeMember("HOD")` + the HOD's own department scope on every call.
