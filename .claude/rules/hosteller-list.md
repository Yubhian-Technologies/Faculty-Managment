---
paths:
  - "src/app/api/college/students/hosteller-list/**"
  - "src/lib/students/hostellerList*"
---

# Hosteller List (College Office > Students > Import > "Hosteller List")

- **Tabs removed 23/12/2026:** "Sync with final list", "Hosteller Check" and "Hosteller List" are no longer shown on the Import page. Their components and APIs are kept, so adding the tabs back restores them.
- The college's final list of hostellers (any workbook / CSV with a Regd. No column; every tab read, `extractRegdNos`) is the truth: in the ticked **years (II-IV) and courses**, listed Regd. Nos become `hosteller: true` and EVERY other student `false`. Untouched: no Regd. No, Discontinued / Graduated, unticked years / courses (Detained are included). A ticked course + year with no listed student blocks the apply. Pure rules `lib/students/hostellerList.ts`, server `hostellerListServer.ts`, `GET/POST /api/college/students/hosteller-list` {preview | apply | undo} (COLLEGE_OFFICE, own college). Apply needs the previewed counts (409 if they changed), writes only `hosteller` with a backup row per student (`studentBulkUpdates/{runId}`); only the latest run can be undone, and records edited since are left. The older "Hosteller Check" tab (Yes / No per row) is unchanged.
- **Students can no longer edit Hosteller** themselves (removed from `STUDENT_SELF_EDITABLE_KEYS`) - it decides Day Scholar gate pass eligibility.
