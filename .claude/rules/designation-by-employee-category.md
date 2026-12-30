---
paths:
  - "src/lib/designations/**"
  - "src/app/api/college/designations/**"
  - "src/components/academics/DesignationCatalogCard.tsx"
  - "src/app/(dashboard)/hod/faculty/new/**"
  - "src/components/faculty/FacultyIdentityEditPage.tsx"
---

# Designations by Employee Category (Faculty and Supporting Staff)

- **Three levels on the faculty forms:** Employment Group (Department / College / Admin) -> Employee Category -> Designation. The group is NEVER stored - it stays `facultyGroupOf` (category + Office-Only mark), so existing records keep their group; the group box only narrows the category list (`categoriesInGroup`, `employmentGroupsFor`: the College Office gets College / Admin only). **Office-Only** is a choice under College on Add Faculty only (`OFFICE_ONLY_CHOICE`, `canAddOfficeOnly` = College Office / Principal / VP): it saves Employee Category REGULAR + the `officeOnly` mark and an `officeOnlyHistory` entry ("Added as Office-Only Faculty"), the same fields the Office-Only page writes (faculty POST `officeOnly: true`; refused for other roles / another category). Marking or unmarking an existing person stays on College Office > Faculty > Office-Only Faculty (its academic-work checks). Edit Faculty shows the group from the saved category, keeps the saved category selectable, and notes Office-Only.

- **Setting:** each Faculty designation in the catalog (Settings > Designations) may carry `employeeCategories` (Regular, Contract, Visiting, ...). **Missing / empty = every category** - every entry starts that way, so nothing changes until an admin narrows one (`lib/designations/categoryMap.ts`: `designationAllowsCategory`, `designationsForCategory`). Supporting Staff catalogs (Technical / Non-Technical) take the staff list instead (Regular / Voucher; `categorySetOf`, `cleanEmployeeCategories(raw, set)`).
- **Add Faculty** (`hod/faculty/new`, also used by the College Office / Principal pages): Employee Category first; the Designation list follows it (no category yet = the whole list); changing the category clears a designation that doesn't fit (a new record only).
- **Existing records are never touched or blocked:** Edit Faculty (`FacultyIdentityEditPage`) lists by category too but ALWAYS keeps the saved designation selectable ("(kept as saved)"), never clears it on a category change, and the faculty PATCH route has NO category check. Promotion History still locks the designation.
- **Server check on NEW faculty only:** `faculty` POST and the CSV import (`fetchFacultyDesignationCategories` + `categoryMismatchError`), and only for a designation that has a list. The import never updates an existing record.
- **Narrowing a list** (`PATCH designations/[id]` with `employeeCategories`) writes only the catalog entry and returns `outside` = how many existing faculty hold it with another category (the card shows it; they keep it). Renaming an in-use designation stays refused, so records never lose their value.
- **Supporting Staff:** the forms ask Employment Group (= the stored `staffGroup`; HOD form shows Department, College Office picks College / Admin - ownership rules unchanged) -> Employee Category (Regular / Voucher; the group does not narrow it) -> Designation. Add forms (HOD `hod/supporting-staff/new`, College Office `college-office/non-technical-staff/new` via `DesignationOptions employeeCategory`) list designations by category; Edit (`SupportingStaffEditPage`) has the same order but keeps the FULL designation list, so a saved value is never hidden. Server check on NEW staff only: `supporting-staff` POST and its import (`fetchDesignationCategories` + `categoryMismatchError(..., "STAFF")`). Route tests mock `fetchDesignationCategories` (empty map).
- Tests `lib/designations/categoryMap.test.ts`.
