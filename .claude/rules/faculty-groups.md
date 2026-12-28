---
paths:
  - "src/lib/faculty/facultyGroup*"
  - "src/lib/faculty/officeManaged.ts"
  - "src/lib/faculty/officeOnly*"
---

# Faculty groups (Department / College / Admin)

- **Group** = `facultyGroupOf` (`lib/faculty/facultyGroup.ts`), worked out from `employeeCategory` + the Office-Only mark, never stored. DEPT: Regular or no category. COLLEGE: Professor of Practice, Asst. Prof. of Practice, Visiting, Contract, Part Time, SBTET, Office-Only. ADMIN: GAD, Head Office.
- **COLLEGE and ADMIN:** no classes or academic work (the Office-Only guards in `officeOnly.ts` cover them: `officeOnlyBlock` / `officeOnlySet` / `isNonTeachingFaculty`); no check-in, leave request, leave edit or short permission (`isOfficeManaged`, plain PANEL_MEMBER logins only - seat holders keep theirs).
- HOD cannot mark their attendance (`attendance/manual`).
- **Only the College Office sees them (28/12/2026):** with the switch on, College / Admin faculty who hold no post are left off every HOD / Principal / Management list - faculty registers and pickers (`GET api/college/faculty`; `?includeOfficeGroups=true` for callers that must count everyone: budget headcounts, "not on the roster"), daily attendance report, dashboards (incl. On Leave), monthly exports and Faculty Monthly Report, leave profiles and leave register, profile completion. One helper: `officeGroupSet` (`lib/faculty/officeOnly.ts`); use it in any new faculty list. College Office screens, payroll and the person's own login are unchanged. Supporting staff are not covered.
- **Audit before release (read only):** `npx tsx --env-file=.env scripts/audit-faculty-groups.mts [--college=<id>]` (`lib/faculty/groupAudit.ts`): group per record, missing / odd categories, duties and open leave held by College / Admin people; CSV in `backups/`.
- **College Office adds them** (College Office > Faculty > Add / Import / Edit): COLLEGE_OFFICE may write College and Admin records only, before and after a change (`isOfficeOwnedFaculty`), and never re-links a login.
- **Supporting staff groups** (`staffGroup` DEPT | COLLEGE | ADMIN, `lib/supportingStaff/staffGroup.ts`; missing = Technical DEPT, else COLLEGE; the unit is `department` = an Office Unit). Ownership is by GROUP, not Technical / Non-Technical (`roleCategory.ts`): HOD = DEPT of their departments, College Office = COLLEGE and ADMIN, Principal / VP still edit Non-Technical only. The HOD may hand a person to COLLEGE; only the office moves anyone to or from ADMIN. ADMIN is office-managed (same switch); COLLEGE checks in as before.
- The limits on College / Admin faculty apply only when the college's switch is on - see `faculty-monthly-attendance.md`.
