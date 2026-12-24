---
paths:
  - "src/lib/faculty/facultyGroup*"
  - "src/lib/faculty/officeManaged.ts"
  - "src/lib/faculty/officeOnly*"
---

# Faculty groups (Department / College / Admin)

- **Group** = `facultyGroupOf` (`lib/faculty/facultyGroup.ts`), worked out from `employeeCategory` + the Office-Only mark, never stored. DEPT: Regular or no category. COLLEGE: Professor of Practice, Asst. Prof. of Practice, Visiting, Contract, Part Time, SBTET, Office-Only. ADMIN: GAD, Head Office.
- **COLLEGE and ADMIN:** no classes or academic work (the Office-Only guards in `officeOnly.ts` cover them: `officeOnlyBlock` / `officeOnlySet` / `isNonTeachingFaculty`); no check-in, leave request, leave edit or short permission (`isOfficeManaged`, plain PANEL_MEMBER logins only - seat holders keep theirs).
- HOD cannot mark their attendance (`attendance/manual`). Unlike Office-Only, they stay on the HOD's attendance report and dashboard.
- **Audit before release (read only):** `npx tsx --env-file=.env scripts/audit-faculty-groups.mts [--college=<id>]` (`lib/faculty/groupAudit.ts`): group per record, missing / odd categories, duties and open leave held by College / Admin people; CSV in `backups/`.
- **Not built yet:** the College Office's monthly attendance + leave import (one month, re-upload replaces and corrects balances), and reports that stop showing them "Absent". Existing assignments are not removed.
- The limits on College / Admin faculty apply only when the college's switch is on - see `faculty-monthly-attendance.md`.
