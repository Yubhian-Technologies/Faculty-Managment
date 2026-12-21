---
paths:
  - "src/app/api/admin/colleges/**"
  - "src/app/api/college/**"
  - "src/app/api/public/faculty-public/**"
  - "src/lib/colleges/category*"
---

# College category: Main / Test

- Every college has `collegeCategory: "MAIN" | "TEST"` (missing = MAIN; `lib/colleges/category.ts`). Cross-college lists offered to COLLEGE users only hold colleges of the viewer's OWN category: `GET /api/college/colleges-directory` (publication / innovation author affiliation) and the INTERNAL/EXTERNAL labels on `GET /api/public/faculty-public`. Response shapes are unchanged; saved `affiliationCollegeId`/`Name` values are never rewritten (the two forms keep showing a saved college that is no longer offered).
- Set from Super Admin > Colleges (edit page radio, Add College, list badge + Category filter). `PATCH /api/admin/colleges` accepts `collegeCategory` for SUPER_ADMIN only (audit `COLLEGE_CATEGORY_CHANGED`); `POST` accepts it on create (default MAIN). Group-level roles (Management, Finance, Purchase, Administration lists) are deliberately NOT filtered.
- Registries that guarantee uniqueness stay GLOBAL on purpose (employee IDs, `studentUsernames`, `studentMobileKeys`, login lookup) - never partition them by category.
- Tests: `lib/colleges/category.test.ts`, `app/api/college/collegesDirectory.emulator.test.ts`.
