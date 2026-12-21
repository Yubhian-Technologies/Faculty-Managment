---
paths:
  - "src/app/api/college/students/bulk-update/**"
  - "src/lib/students/bulkUpdate*"
---

# Update student data (College Office > Students > Import > "Update student data")

- Third tab beside "Add students" and "Map Regd. Nos" (which is untouched). The Office picks detail fields, downloads a template (Regd. No + the picked columns), uploads it; each row finds its student by **Regd. No** (compared as everywhere: letters and digits, any case - `rollKey`; looked up by `rollNumberUpper` / `rollNumber`, then a roster scan for legacy punctuation) and updates only those fields. A student with no Regd. No yet can't be reached (map it first); Student Mobile No is neither the key nor updatable here. Rules (`lib/students/bulkUpdate.ts`): blank cell = nothing (never clears); student blank -> FILL; same value -> left alone; different -> OVERWRITE (unless "Fill blanks only"); one bad cell skips that student whole. Allow-list = the `ROSTER_DETAIL_GROUPS` fields minus `mobileNo` - never Regd. No, Student Mobile No, name, course/department/year/section, status. Row outcomes: WILL_UPDATE, NO_CHANGE, NO_MATCH (also "belongs to another college", read from the `studentUsernames` registry), ROLL_SHARED, DUPLICATE_IN_FILE, BAD_ROLL, BAD_VALUE.
- `POST /api/college/students/bulk-update/{preview,apply}` (COLLEGE_OFFICE): preview whole file (<=2000 rows, writes nothing); apply in chunks of <=100 rows with one `runId`. Both use `bulkUpdateResolve.ts` (apply re-resolves and re-classifies inside a per-student transaction). Each changed student writes its fields + a backup row `colleges/{c}/studentBulkUpdates/{runId}/rows/{studentId}` (`before` / `after` of every changed field) in the SAME transaction, plus a `STUDENT_DETAILS_UPDATED` audit entry (`via: "Bulk Update Students"`). Does not touch `mobileNo`, `rollNumber`, the mobile/roll registries or logins. Dependent answers (e.g. Handicapped Type) are never auto-cleared - only warned.
- Tests: `bulkUpdate.test.ts` (incl. parity with `selfEdit`), `bulkUpdate.emulator.test.ts` (real routes).
