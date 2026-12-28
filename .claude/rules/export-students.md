---
paths:
  - "src/app/api/college/students/**"
  - "src/components/students/ExportStudentsDialog*"
---

# Export Students (College Office, Principal / VP, HOD)

- One shared dialog, `components/students/ExportStudentsDialog.tsx` (Students page > Export; Excel .xlsx, sorted year / section / Regd. No like the Students page, text cells so Regd. Nos and phones stay intact, dates DD/MM/YYYY): Course -> Department -> Year cascade (same helpers as the list filters), Status (default Regular; none stored = Regular) and column groups (identity + Section / Core Department / Status / Mentor, then `ROSTER_DETAIL_GROUPS`).
- College Office and Principal / VP (`mode="college"`): `GET /api/college/students?export=1&courses=&departments=&years=&statuses=` (`fetchStudentsForExport`, 5000-row cap, full record). HOD (`mode="hod"`): `?selectAll=1` = their own roster only (`handleHodStudentsRequest`, 2000 cap, already without `REDACTED_FOR_DEPARTMENT_ROLES`), filtered in the browser; those columns are never offered.
