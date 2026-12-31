# Semester numbering: move from 1-8 to 1-2 within each year

Status: proposal, nothing changed yet. Based on the code and a read-only scan of the live project on 31/12/2026.
Audit logs and notifications were sampled (1,500 per college); every other collection that was scanned was read in full.

## 1. What is stored today

| College | Numbering in Semester Timings |
| --- | --- |
| Vishnu Women's University (VWU) | 1-8 across the course |
| Vishnu Institute of Technology (VIT) | 1-8 across the course |
| Siva Institute of Technology | Mixed: mostly 1,2; one Year 3 as 5,6 |
| Yubhian Engineering College | Mixed: 1,2 and 3,4 / 5,6 |

The formula for existing VWU / VIT records:

- `year = ceil(old / 2)`
- `semester = ((old - 1) % 2) + 1`

## 2. Code level or database level?

**Both, and the cause is in the code.**

- Firestore has no schema or unique constraint on the number. Security rules do not check it.
- The application writes it: Semester Timings default a year's first semester to "one past the earlier years" (`firstSemesterOfYear`, `lib/college/courseYears.ts`), and the calendar screens offer `2 * year - 1` and `2 * year`.
- The effective constraint is that **the number alone identifies year + semester**. Queries, comparisons and document IDs rely on it.

Changing the data without changing the code would corrupt results.

## 3. What breaks if two years both have "Semester 1"

| Area | Risk | Where |
| --- | --- | --- |
| Exam results, SGPA / CGPA, backlogs | A student's semester 1 and semester 3 sittings merge. Highest risk. | `lib/examResults/studentResults.ts`, `studentSittings.ts`, `api/college/exam-results/**` |
| Result lock | ID `{course}_s{semester}` is shared by all years | `lib/examResults/lock.ts` |
| Mentoring record | Document ID is the semester number; 1, 3, 5, 7 collapse into one | `students/{id}/mentoringSemesters/{n}` |
| Subject assignments | Queried by department + semester; ID `subject_department_semester` | `lib/subjects/services/SubjectAssignService.ts` |
| Honors / Minor | Loads every subject with a semester number | `lib/programmes/server.ts` |
| Mid dates | Filtered by semester alone | `lib/timetable/slotScope.ts`, `lib/mentoring/semesterSheet.ts` |
| Labels | Year is derived as `ceil(sem / 2)`, so every class would read as first year | `lib/academic/format.ts`, `lib/college/semesterDates.ts`, `lib/pdf/studentProfileTemplate.ts` |
| Year / semester lists | `semesterPlan` treats per-year numbers as ambiguous and falls back to a guess | `lib/college/courseYears.ts` |
| Imports | Sheets and templates accept 3, 4, ... in the Semester column | calendar, subject and result imports |

About 530 non-test source files mention semesters. Not all need a change, but each must be checked.

## 4. Records to change

Values of 3 or more (1 and 2 already match).

| Collection | VWU | VIT |
| --- | ---: | ---: |
| studentAttendance (+ set aside) | 3,417 | 4,382 |
| timetableSlots | 3,668 | 5,011 |
| semesterResults | 2,262 | 0 |
| teachingAssignments | 1,045 | 1,080 |
| subjectSemesterAssignments | 738 | 639 |
| openElectiveEnrollments | 216 | 713 |
| mentoring (students' subcollections) | 173 | 458 |
| crtAttendance, classAdjustments | 644 | 141 |
| All others | 223 | 313 |
| **Total field values** | **12,386** | **12,737** |
| **Document IDs that carry the number** | **426** | **1,050** |

- A document ID cannot be renamed. Those documents must be copied to a new ID and the old one deleted, and every reference to the old ID updated (for example `assignmentId`).
- `readModels` is a cache: rebuild it, do not convert it.
- Free text (exam titles, previous teaching assignments, sent messages, audit logs) stays as it is.

## 5. Data problems to fix first

1. **VWU open elective enrolments:** 217 records say Year 3, Semester 2, and 216 say Year 3, Semester 6. Semester 6 converts to 2, so their IDs could collide. Find out which set is correct before converting.
2. **VIT:** one Semester Timings document belongs to a course that no longer exists (`tIzZ2SwRAfrxLnC2Dpsj`) and holds a malformed semester list.
3. **Records with no year field** (class adjustment legs, CRT overlays, counselling periods, some mentoring entries): write `year` from the old number **before** changing the number. After conversion it cannot be recovered from the record itself.

## 6. Recommendation

**Keep 1-8 in storage and show 1 / 2 on screen.** One helper already writes "II-I"; the work is to use it everywhere and to accept 1 / 2 plus Year in forms and imports, converting on save. No data migration, no risk to results. It also lets the two mixed colleges be moved to 1-8, which is far smaller than moving VWU and VIT.

If 1 / 2 must be what is **stored**, follow section 7.

## 7. Plan for storing 1 / 2

| Step | Work | Done when |
| --- | --- | --- |
| 0 | Decide: stored or displayed. Fix section 5. Take a full backup (`scripts/backup-live-firestore.mjs`) and restore it once to a test project. | Restore proven |
| 1 | One helper for "which term is this" (`year` + `semester`) that understands old and new records. All reads, comparisons and labels use it. | Tests pass with both forms of data |
| 2 | Add `year` to every write, query, index and document ID that uses a semester. Deploy the indexes by hand. | No lookup by semester alone |
| 3 | Backfill `year` on records that lack it. No numbers change. | Scan shows no semester without a year |
| 4 | Forms, validators, imports and templates take Year + Semester 1 / 2. Templates synced and README updated. | New records are written in the new form |
| 5 | Migration script for one college: dry run by default, JSON backup, marks each converted document so it can be re-run, moves documents and their references. Run on a copy first. | Dry-run counts match section 4 |
| 6 | Maintenance window, VIT or VWU one at a time. Rebuild `readModels` afterwards. | Checks below pass |
| 7 | Remove the old-form support once all four colleges are converted. | One form only |

Checks after each college:

- Each student's SGPA, CGPA and backlog list is identical before and after.
- Attendance totals per student and subject are identical.
- Timetable slot and teaching assignment counts per section are identical.
- Past Semesters, mentoring records and Mid marks open for Years 2, 3 and 4.

Do the window when no results are being imported and no Mid marks are being entered.
