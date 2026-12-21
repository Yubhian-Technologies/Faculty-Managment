---
paths:
  - "src/lib/faculty/exportFacultyXlsx*"
---

# Export Faculty Details (structured Excel)

- `ExportFacultyDialog` (field picker, unchanged) downloads `faculty_export_<date>.xlsx` via `exportFacultyXlsx` (`lib/faculty/exportFacultyXlsx.ts`; pure `buildFacultyWorkbookModel`, `renderFacultyWorkbook`). **Faculty** sheet: one row per person, one column per picked plain field (labels exactly EXPORT_FIELDS), module band row, frozen Employee ID + Name, filters; IDs / phones / Aadhar / account numbers as text, `joiningDate` / `dateOfBirth` as dates (dd-mm-yyyy), counts / years / salaries as numbers, Status as its label. **One sheet per picked repeating field** (title = the field's exact label; sheet name shortened only where Excel needs it, `sheetNameFor`): Employee ID (links back) + Full Name (as per SSC) + S.No + one column per `subFieldLabels`, one row per entry. The Faculty cell of that field = "n entries" linked to the person's first row. Additional Phone Numbers stays on the Faculty sheet (one per line).
- Entries come from `buildGroupEntries` (`exportFacultyCsv.ts`), the same source as `buildRow`'s combined CSV cell (Profile Completion still uses `buildRow`; `exportFacultyCsv` itself is no longer called by the UI). A new repeating field needs only its `group(...)` entry in `csvColumns.ts` + its cells in `groupEntriesOf`; sub-field typing is by label (`NUMBER_SUBFIELDS` / `DATE_SUBFIELDS` / `MONEY_SUBFIELDS`). Tests `exportFacultyXlsx.test.ts`.
