---
paths:
  - "src/lib/studentAttendance/hodClasses*"
---

# HOD Edit Attendance: any class of the department, whoever taught it

- **Which classes:** HOD > Student Attendance > Edit Attendance offers **By Class** (default) and **By Faculty**.
  - By Class takes the HOD's sections, the same list the HOD dashboard uses (`scopedSections`: own departments, sub-departments, and a coordinated branch's shared year only).
- **What a class shows:** every period that day with its teacher, whatever the teacher's department (`faculty-attendance-completion?date&sectionId`; one row per teacher, so a shared lab has one row each).
- **By Faculty:** lists the HOD's own faculty plus a "Teaching Your Classes" group (faculty of other departments with a current assignment in one of those sections). For those, only their periods in the HOD's classes are shown.
- **The rule:** "is this class the HOD's" is `hodOwnsClass` (`lib/studentAttendance/hodClasses.ts`), which goes by the section, never the teacher.
  - Applied when opening a class and in `office-correction` POST / PATCH.
  - Before, the save used `canHodManageFacultyDepartment` on the section's department, which refused a coordinated branch (1st-year CSBS for the Chemistry HOD).
- **Unchanged:** every other rule (period ended, edit window, mandatory reason, audit).
