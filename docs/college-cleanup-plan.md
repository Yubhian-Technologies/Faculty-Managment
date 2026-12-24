# College and collection clean-up: audit and plan (22/12/2026)

Status: AUDIT ONLY. Nothing was deleted, written or changed. The audit is `scripts/audit-college-cleanup.mjs` (read-only; full output in the git-ignored `backups/college-cleanup-audit-2026-12-22T09-26-02-083Z.json`).

## 0. Where the app points

`.env` points at the LIVE Firebase project `faculty-management-37e84` (no emulator variable set). Localhost and production share this database, so every number below is production data.

## 1. Colleges

Kept (allowlist is by id AND name; the script stops if either differs):

| College | Id | Documents under it |
|---|---|---|
| Vishnu Institute of Technology (VIT) | `fffeab8b168a4b449dea` | 75,475 |
| Vishnu Women's University (VWU) | `c3a1195c049c44ca9945` | 80,431 |
| siva institute of technology | `065714edb48a42078692` | 1,949 |
| YUBHIAN ENGINEERING COLLEGE | `6657e7f7107d44fe87ea` | 4,549 |

Proposed for removal: 16 colleges, 2,262 documents in total (full walk, including nested subcollections; 0 "missing parent" documents were found).

| College | Id | Students | Faculty | Logins | Docs | Location |
|---|---|---|---|---|---|---|
| VISHNU DENTAL COLLEGE | `13a2c22e6680411ea4c8` | 0 | 0 | 19 | 79 | GREEN MEADOWS (shared with VIT/VWU) |
| Smt.B.SEETHA POLYTECHNIC COLLEGE | `3293b694f9fe4b16a7ea` | 0 | 0 | 0 | 3 | GREEN MEADOWS |
| B V RAJU INSTITUTE OF TECHNOLOGY | `32f1db02adc84b258a22` | 0 | 0 | 15 | 96 | ORCHARD PARK |
| VISHNU SCHOOL | `3be86adbde1c4b6ca933` | 0 | 0 | 0 | 3 | GREEN MEADOWS |
| new | `5c48bcdf66984b9bbac0` | 0 | 0 | 1 | 13 | shivv (shared with Siva) |
| dummy college | `81735cbb47b540b4acc4` | 181 | 30 | 33 | 1,082 | dummy loc |
| VISHNU EDUCATIONAL DEVELOPMENT AND INNOVATION CENTER | `831facfffb944f709ff1` | 0 | 0 | 0 | 3 | LAKE VIEWS |
| SHRI VISHNU COLLEGE OF PHARMACY | `8374a43e58db4a2080cf` | 0 | 0 | 7 | 34 | GREEN MEADOWS |
| uday | `aa6b68120b804f26bb69` | 0 | 0 | 1 | 33 | shivv |
| GUNA ENGINEERING COLLEGE | `b0cb0d3a94a145ffae5a` | 90 | 15 | 17 | 687 | GREEN MEADOWS-TEST (shared with Yubhian) |
| TEST_QA Engineering College | `b9ddc9cd74d34b17b8fa` | 0 | 1 | 0 | 42 | GREEN MEADOWS-TEST |
| ARJUNA UNIVERSITY | `c8d8a630972142509615` | 0 | 0 | 0 | 12 | GREEN MEADOWS-TEST |
| B V R COLLEGE DEGREE AND PG | `dbccc2d56c58442f85dd` | 0 | 0 | 15 | 105 | GREEN MEADOWS |
| dum clg | `e431be0ba39041a88cbb` | 0 | 0 | 0 | 2 | dummy loc |
| VISHNU INSTITUTE OF PHARMACEUTICAL EDUCATION AND RESEARCH | `fb503be6efe4417f8a32` | 0 | 0 | 4 | 21 | ORCHARD PARK |
| BVRIT COLLEGE OF ENGINEERING FOR WOMEN | `fbf94c553f2940828adf` | 0 | 0 | 7 | 47 | VALLEY VISTA |

Things you should look at before approving:

- **Real-looking institutions.** Dental College, School, Pharmacy, BVRIT Women, B V Raju, Polytechnic, B V R Degree and PG, Vishnu Institute of Pharmaceutical Education and Research and the Educational Development Centre look like real group institutions, not tests. They hold only setup data (departments, logins, role seats; no students or faculty except the 3 test colleges). The brief says delete them; this just confirms that is intended, because their logins (see section 3) would be deleted too.
- **"Category" is not a test marker.** 18 of 20 colleges are `collegeCategory: TEST`, including Siva and Yubhian, so the category was not used to choose candidates.
- Only `dummy college` (181 students, 30 faculty) and `Guna` (90 students, 15 faculty) hold people. Their students are the only people-level data; the registry rows below are matched by college id.

## 2. Data that sits outside `colleges/{id}` and belongs to the candidates

| Collection | Total | Belongs to candidates | Action |
|---|---|---|---|
| `studentUsernames` (roll registry) | 10,249 | 90 | remove those 90 (by college id) |
| `studentMobileKeys` | 10,211 | 90 | remove those 90 |
| `systemUsers` | 11,128 | 119 (the candidate logins) | remove those 119 |
| `staffMobileKeys`, `employeeIdKeys`, `studentProfileVerifications`, `visitorPassCodes`, `bugReports` | 103 / 13 / 71 / 6 / 29 | 0 | none |
| `auditLogs`, `systemAuditLogs`, `leaveTypes`, `systemSettings`, `systemStatus`, `superAdmins` | 361 / 2 / 3 / 2 / 1 / 1 | not college-keyed | none |

The roll and mobile registries are global on purpose (see CLAUDE.md), so rows are removed only by their `collegeId` and only after checking the student document being deleted still holds them. The 90 rows match by college id; the script re-checks each against its student document before removing.

`systemUsers` also holds **206 documents whose college is not in the allowlist and is not a candidate**:
- 52 are group, location or global roles with no college (ADMINISTRATION, HR_ADMIN, ACCOUNTS, MANAGEMENT, FINANCE ...). KEEP.
- 154 point at **12 college ids that no longer exist** (earlier deleted colleges; e.g. `d3318ccbfbc1450c6ce8` 42, `32b2b7c793fb4f24b2ad` 30). They are orphans. REVIEW (not part of this brief, listed so they are a deliberate decision).

## 3. Firebase Auth

11,125 accounts in the project. The 119 candidate logins all exist in Auth, and **none is shared** with a retained college or a global role (checked against 10,856 retained login uids). The Auth accounts that would be deleted: Dental 19, B V Raju 15, B V R Degree 15, Guna 17, dummy 33, Pharmacy 7, BVRIT 7, VIPER 4, new 1, uday 1 = 119. Auth is deleted last, only for these uids, never by pattern.

## 4. Storage

Bucket `faculty-management-37e84.firebasestorage.app`, 7,584 files. **No file path contains a candidate college id.** The paths that name a college are all retained colleges (VWU 537 files, Siva 11, Yubhian 22). The candidate documents hold **no Storage URLs** in their top-level fields (436 documents checked). So there is nothing to delete from Storage for these 16 colleges, and nothing is proposed. Photos and documents are filed under user or record ids, so the cleanup script must still re-check each deleted document's URL fields at run time.

## 5. Locations

Locations are not part of the brief, but the removal leaves some without a college. NOT proposed, REVIEW only:
- Already empty before this cleanup: `YEC Campus` (2 entries), `fake`, `Dummy`.
- Empty after it: `VALLEY VISTA CAMPUS`, `ORCHARD PARK CAMPUS`, `LAKE VIEWS CAMPUS`, `dummy loc`. Their `locationUsers` (1, 1, 1, 2) are location-level logins and would be left behind.
- Kept: `GREEN MEADOWS` (VIT, VWU), `GREEN MEADOWS-TEST` (Yubhian), `shivv` (Siva).

## 6. Collection inventory (evidence from source)

Every collection under `colleges/{id}` that the audit found, with document counts for retained vs candidate colleges and the number of source files that name it, is in the JSON (`inventory`). Summary:

- **KEEP (all except the ones below)**: every collection has retained data and is referenced in `src/` (3 to 291 files). Nothing was classified by name or count alone.
- **Collections with data only under candidates**: none. Every candidate collection also exists in a retained college, so no collection disappears from the app; the cleanup removes documents, never a collection that retained colleges use.
- **Referenced nowhere in the code (REVIEW, not REMOVE)**:
  - `colleges/{id}/archivedStudents` (1 doc), `officialDocuments` (1), `subjectSectionAssignments` (44): no reference in `src/`, `functions/`, `scripts/` or rules. Probably left over from removed features. Needs your confirmation; they hold data in retained colleges.
  - `studentAttendanceDuplicates` (112): no code reference but it is the set-aside copy created on 08/12/2026 (see CLAUDE.md). KEEP.
  - `studentAttendanceSetAside` (159): referenced only by scripts. It is the backup of removed sessions. KEEP.
  - global `superAdmins` (1 doc): not referenced by code or rules. REVIEW (do not remove; may be a manual role record).
- **REMOVE (proposed): none** at collection level. The proposal is document-level only: the 16 candidate colleges and their registry / systemUsers / Auth rows.

## 7. Proposed deletion paths (when approved)

For each candidate id `C`, in this order, each step logged with full paths and resumable:
1. `colleges/C/**` (all subcollections, including nested `students/{id}/departmentHistory`, `roleSeats/{id}/history`, `semesterArchives/{id}/{faculty,sections}`), deepest first, via `recursiveDelete`, then the college document.
2. `systemUsers/{uid}` for the uids in `colleges/C/users` and `systemUsers` where `collegeId == C`.
3. `studentUsernames` and `studentMobileKeys` where `collegeId == C` (Guna, 90 each).
4. Firebase Auth users for those uids (119), skipping any uid that appears under a retained college or as a global role.
Not touched: any document with a retained college id, locations, the 206 unmatched `systemUsers`, Storage.

## 8. Backup (NOT done yet - required before any deletion)

1. **Full database export (managed, includes every nested subcollection):**
   `gcloud firestore export gs://<separate-backup-bucket>/pre-cleanup-2026-12-22 --project faculty-management-37e84`.
   The bucket must be a different bucket from the app's Storage bucket. Needs an operator with Datastore Import Export Admin; the app's service account normally does not have it, so this has to be run by you or a project owner.
2. **Scoped JSON dump** of everything the cleanup would delete (every document with its full path, plus the 119 Auth records and the registry rows), written by the cleanup script before step 1 of section 7 and re-read to verify document counts and a checksum. Small (about 2,300 documents).
3. **Verification:** compare the export's document counts per collection against live counts (`count()`), and restore one candidate college into a scratch project with `gcloud firestore import` to prove restorability.
4. **Restore:** whole database from the export (`gcloud firestore import`), or a single college from the scoped dump with `node scripts/cleanup-colleges-and-collections.mjs --restore=<file> --apply`. Auth accounts are exported with `auth.exportUsers`-style records (uid, email, password hash where Firebase returns it) so they can be re-imported with `auth.importUsers`; this must be tested before relying on it.

## 9. Next steps (nothing runs until you say so)

1. You confirm: (a) the 16 colleges, including the real-looking ones; (b) the 3 REVIEW collections; (c) whether the 186 orphan `systemUsers` and the empty locations are in scope.
2. You (or a project owner) run the `gcloud` export from section 8.
3. I write `scripts/cleanup-colleges-and-collections.mjs`: dry run by default; hard-coded allowlist; refuses to run unless the export folder path and its verification file are given; needs `--apply` plus a typed confirmation of the project id; logs every path; resumable by a progress file; ends with a deletion summary. No cleanup script exists yet.

## Audit script notes

- `scripts/audit-college-cleanup.mjs` reads only. Retained colleges are counted with `count()` aggregations (cheap); the 16 candidates are walked fully with `listDocuments` so documents that exist only as parents of subcollections would show up (none did).
- Nested subcollections inside the four retained colleges were **sampled** (first 5 documents of each collection), not walked, so a rarely used nested collection could be missing from that part of the inventory. That does not affect the deletion plan, which never touches retained colleges.

## Update 22/12/2026 (preparation phase finished; nothing deleted)

- **Backup:** `backups/full-2026-12-22T09-43-16-424Z/` - every Firestore document (241,872, plus 11 parent-only entries, nested subcollections included) and all 11,124 Auth accounts with password hashes; per-file sha256 in `MANIFEST.json`; `VERIFICATION.json` status NEEDS_REVIEW only because production kept changing during the 50-minute dump (designations, crtAttendance, attendance tallies). A managed `gcloud firestore export` could not be started (the service account lacks `datastore.databases.export`); point-in-time recovery (7 days) is on as a second safety net. Run the gcloud export yourself if you want a third copy.
- **Scope exactness:** all 2,753 planned documents and all 126 planned Auth accounts are in the backup, and every document is identical to its live copy (compared one by one).
- **Final plan:** 16 colleges (2,278 documents incl. the college documents), 119 candidate logins in `systemUsers`, 90 + 90 registry rows, 154 orphaned `systemUsers`, 4 empty locations (22 documents incl. their 7 location logins) = 2,753 Firestore documents; Auth: 126 accounts (+154 orphan accounts only with `--delete-orphan-auth`). Skipped / needing attention: none.
- **Auth restore:** the script restores documents only. A deleted Auth account must be re-created from `auth-users.ndjson` (uid, email, display name, hash); password hashes need the project's hash parameters (Firebase console > Authentication > password hash parameters) to be re-imported with `auth.importUsers`. Untested.
- **Run order when approved:** `node scripts/cleanup-colleges-and-collections.mjs` (dry run, rebuilds the manifest) -> review -> `--apply --manifest=<file> --backup=<dir> --confirm=faculty-management-37e84 --i-understand-this-deletes-production-data`.
