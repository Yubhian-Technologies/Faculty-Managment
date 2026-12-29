# Audit: Students, Subjects, Academics and Examinations

Date: 28/12/2026. Branch: `uday`. Student Attendance was not tested.

## Fix status (28/12/2026)

The sections below describe the problems **as they were found**. They have since been fixed on branch `uday` (not committed, not deployed).

| Finding | Status |
|---|---|
| F1, F2, F6, F9 (internal marks) | Fixed |
| F3 (results imported or published twice) | Fixed |
| F4, F5, F8, F14 (exam seating) | Fixed. Published plans now have an Unpublish button |
| F7 (detained during promotion) | Fixed |
| F10 (students may not see Mid marks) | **Open. Needs a decision** |
| F11 (database rule for internal marks) | Changed in `firestore.rules`. **Not live until the rules are deployed** |
| F12, F13 | Fixed |
| Test suite problems | Fixed |

Checks after the fixes:

- Unit tests: 7,076 passed, 0 failed, 10 expected failures, 492 skipped.
- Emulator tests: 355 passed, 0 failed, 6 skipped.
- Type check: no errors in source. Lint: 0 errors.
- Not tested in a browser.

The 31 old emulator failures were outdated tests: the app's rules had changed later, on purpose. Only the tests were updated. This includes the past attendance import tests (marks before the Date of Joining are left out; an HOD may import only for sections they manage).

## Summary (as found)

**Overall: FAIL.** The normal single-user flows covered by the tests work. The problems appear when two actions happen at the same time, in exam seating, and in a few missing checks.

| Severity | Count |
|---|---|
| High | 5 |
| Medium | 6 |
| Low | 3 |

## How it was tested

- Real route code on a local Firestore emulator, with only the login mocked. **No production data was read or changed.**
- Unit tests, full suite: 7,068 passed, 9 failed, 477 skipped (the emulator tests).
- Unit tests for the modules in scope: 2,395 passed, 0 failed.
- Existing emulator tests, full set: 309 passed, 31 failed, 6 skipped.
- Type check: no errors in source (only stale `.next` cache entries). Lint: 0 errors, 435 warnings.
- **Not tested:** screens in a browser, page routing by clicking through, real login, live CCAvenue payments, deployed Firestore rules, load or volume.

## Result by module

"Unit tests" means logic tests with no real database.

| # | Module | Result | Checked by | Issues |
|---|---|---|---|---|
| 1 | Student management (detain, discontinue, readmit, promote) | **FAIL** | Emulator, unit | F7 |
| 2 | Subjects, electives, Honors / Minor | **PASS with minor issue** | Emulator, unit | F12 |
| 3 | Faculty allocation | **PASS** (limited) | Code review, unit | - |
| 4 | Question bank, HOD approve / reject | **PASS** | Emulator, unit | - |
| 5 | Mid timetable and question paper | **PASS** (limited) | Unit | - |
| 6 | Exam seating | **FAIL** | Emulator, unit | F4, F5, F8, F14 |
| 7 | Invigilation | **PASS** (limited) | Unit | - |
| 8 | Mid marks, student visibility | **FAIL** | Code review, unit | F10 |
| 9 | Internal marks | **FAIL** | Emulator | F1, F2, F6, F9, F11 |
| 10 | CIE | **PASS** (limited) | Unit | - |
| 11 | Exam fees | **PASS with minor issue** | Emulator, unit | F13 |
| 12 | Semester results | **FAIL** | Emulator, unit | F3 |
| 13 | Backlogs and supplementary | **PASS** (limited, affected by F3) | Unit | F3 |

## High severity

Each item marked "Reproduced" failed in a test on the emulator before it was fixed.

### F1. Marks saved at the same time are lost (Reproduced)
- **What happens:** six saves for six students at once all returned success, but only **1 of 6** was stored.
- **When:** two tabs or devices, or another write to the same sheet (for example an Exam Cell upload) during a save.
- **Cause:** `src/app/api/college/internal-exam-marks/[id]/route.ts` reads the whole `entries` list, changes it and writes it back with no transaction.
- **Fix:** do the read, checks and write inside `db.runTransaction`. Do the same where `internal-exam-marks/route.ts` rebuilds the list.

### F2. Submitted marks can still be overwritten (Reproduced)
- **What happens:** a draft save running alongside Submit changed the submitted marks in **3 of 8** tries.
- **Cause:** same as F1. The status is checked before the write, not with it.
- **Fix:** the transaction in F1, re-checking `status` inside it.

### F3. The same results can be imported and published twice (Reproduced)
- **What happens:** two imports at once made two records for one student and subject. Both sheets then published.
- **Cause:** `exam-results/import` checks for earlier results and writes later, with no lock. Publish in `exam-results/batches/[id]` does not check again.
- **Fix:** claim a lock document per student, semester, exam type and exam month in a transaction. Re-check for duplicates on Publish.

### F4. Exam seating leaves out shared first-year students (Reproduced)
- **What happens:** a student filed under a common department with the branch in `secondaryDepartment` is on the marks list but **not** seated.
- **Cause:** `src/lib/exams/seatingStudents.ts` matches `department` only. `sectionRoster.ts` matches both.
- **Fix:** also query `secondaryDepartment` and merge, as `sectionRoster` does.

### F5. Exam seating mixes two courses (Reproduced)
- **What happens:** an M.Tech student in a section with the same name, department and year was seated with the B.Tech section.
- **Cause:** `loadSectionStudents` does not filter by `courseId`.
- **Fix:** add the `courseId` filter. Check older student records that may have no `courseId` first.

## Medium severity

### F6. Removing a detention does not bring draft marks back (Reproduced)
- If faculty open the marks sheet while the student is detained, the student's row and draft marks are deleted. After "Remove detention" the marks are still gone.
- **Fix:** keep the marks of students who left (hidden), and show them again if they return. File: `internal-exam-marks/route.ts`.

### F7. A student detained during year promotion is also promoted (Reproduced)
- **8 of 8** concurrent tries ended with the student Detained but already in the next year.
- **Cause:** `students/promote` reads the status first and writes in a batch later.
- **Fix:** write each student in a transaction, or use a `lastUpdateTime` precondition. Check semester promotion and `lifecycleServer.ts` the same way.

### F8. Published seating plans can be changed (Reproduced)
- A published plan accepted a request that emptied a room and set it back to Draft. The status `BANANA` was also saved. By code review, a published plan can also be deleted.
- **Fix:** allow only `DRAFT` or `PUBLISHED`; refuse edits and delete on a published plan, or add a clear Unpublish action. File: `exam-seating/[id]/route.ts`.

### F9. Submitted marks can be blanked (Reproduced)
- A Principal correction with an empty value was accepted. The sheet stayed Submitted with 0 of 1 marks entered.
- **Fix:** refuse `null` for a submitted sheet.

### F10. Students may not see their Mid marks (Code review)
- The student Mid Marks page shows only the frozen question-wise sheets (`midMarksSheets`). Mid marks entered in the Internal Marks flow are not shown there.
- **Fix:** confirm if this is intended. If not, include them after submission.

### F11. Any staff login can read all internal marks from the database (Code review)
- `firestore.rules` lets every staff role in the college read `internalExamMarks`, including drafts and other departments. The API limits this; a direct database read does not.
- **Fix:** allow Super Admin only, after checking no page reads it from the browser. Rules are deployed by hand, so also check what is live.

## Low severity

- **F12 (Reproduced):** two people enrolling one student into different electives both see success; only one is kept. Fix: enrol in a transaction.
- **F13 (Reproduced):** a discontinued student can still pay for subjects the Exam Cell had added for them. Fix: check the status before adding the extra subjects in `lib/examFees/server.ts`.
- **F14 (Code review):** two layered seating allotments at once can overwrite each other. Fix: use a transaction in `exam-seating/[id]/allot`.

## Test suite problems

CI runs `npm test`, so these 9 failures would likely fail that job:

| Test | Problem |
|---|---|
| `lib/uiRules.test.ts` (6) | Two listed files no longer exist; four dashboard files break the text size rules |
| `components/layout/examCellNav.test.ts` (1) | Menu has a section the test does not expect |
| `lib/import/importTemplates.inventory.test.ts` (1) | `StudentAttendanceImport.tsx` template is not registered |
| `lib/timetable/facultySlotsWriters.inventory.test.ts` (1) | Two files using `timetableSlots` are not classified |

The emulator tests are skipped by `npm test`, and 31 now fail:

- `students/selfEdit` (9): outdated. Students can no longer edit parent details.
- `programmes` (1): looks outdated. The response no longer carries a period number. The rest of that test did not run.
- 21 in faculty, supporting staff, people pickers and past attendance import: outside this audit and not examined.
- **Fix:** update these tests and run the emulator tests in CI.

## Suggested order

1. F1 and F2 (marks).
2. F3 (results).
3. F4 and F5 (seating), before the next exam.
4. F6 to F9.
5. The rest, and the tests.

## Regression tests

The reproductions are now permanent tests in `src/lib/exams/workflowRegressions.emulator.test.ts`. They pass after the fixes. Run them with (Java is required):

```
firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/exams/workflowRegressions.emulator.test.ts"
```
