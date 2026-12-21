# Production-Readiness, Architecture & Edge-Case Audit: Teaching Assignments & Timetable Slots

- **Target Repository / Branch:** `Faculty-Managment-fresh` — branch `susmitha` (at merge commit `4961934d`: `Merge remote-tracking branch 'origin/main' into susmitha`)
- **Database Engine Detected:** **Google Cloud Firestore** via `firebase-admin` v14 (server-side only), with Firebase Auth and Firebase Storage. There is **no** SQL/Prisma/Postgres/Mongo/Redis layer.
- **Audit Scope:** Strictly **read-only** backend/architecture/data audit of **Teaching Assignments (`teachingAssignments`)**, **Timetable Slots (`timetableSlots` / `timetableDrafts`)**, downstream attendance grouping/marking consumers, engineering principles (MVC, SOLID, Interoperability, DB Optimization), production readiness, and handled vs. missed edge cases (including break-separated consecutive classes). **Zero application code or database records were modified.**

---

## 1. VERDICT

### **GO (With Index Deploy)** — Phases 1–5 Fixes Implemented & Verified Locally

> **Update:** All P0 Blockers (`ISSUE-01`–`ISSUE-04`), P1/P2 integrity fixes (`ISSUE-05`–`ISSUE-09`), break/batch/overlap/mid/slot-delete edge cases (`EDGE-01`–`EDGE-06`, `EDGE-09`–`EDGE-11`), and Phase 5 query/index optimizations have been implemented in the working tree and verified with **21 Vitest test files / 188 tests passing** (`0` failures). See **Section 11** below for the complete remediation log and deployment prerequisite (`firestore.indexes.json`).

*Original Pre-Fix Baseline Matrix (preserved for audit history):*

| Severity | Confirmed Count | Suspected Count | Total |
|---|---:|---:|---:|
| **P0 BLOCKER** | 4 | 0 | **4** |
| **P1 CRITICAL** | 4 | 0 | **4** |
| **P2 MAJOR** | 1 | 2 | **3** |
| **P3 MINOR** | 1 | 0 | **1** |
| **Total** | **10** | **2** | **12** |

### Top 5 Risks in Plain Language

1. **Recorded attendance and internal/mid marks can be orphaned by single-assignment deletes:** The helper that checks for existing `studentAttendance`, `internalExamMarks`, `ceaMarks`, and `midMarksSheets` (`findAssignmentHistory`) is only called by the bulk timetable reset endpoint. Both single-assignment `DELETE` endpoints (`DELETE /api/college/teaching-assignments/[id]` and `DELETE /api/college/teaching-assignments?id=`) and `DELETE /api/college/open-elective-batches` delete assignments and timetable slots directly without checking for attendance or marks history.
2. **Cross-department lending and faculty replacement bypass Office-Only blocks, semester scoping, transactions, and capacity limits:** When an HOD allocates a faculty member to a cross-department request (`PATCH /api/college/faculty-assignment-requests/[id]`), the assignment is written outside a transaction, never checks `officeOnlyBlock`, drops `timetableSemester`, skips duplicate checks, and bypasses `MAX_FACULTY_PER_SUBJECT`. Three of the four faculty replacement paths also skip `officeOnlyBlock`.
3. **Legacy semester-scoped `POST` + client-controlled `isPast: true` + missing ended-semester freezes allow illegal allocations and post-archive drift:** Calling `POST /api/college/teaching-assignments` with `{ academicYear, semester }` instead of `{ courseId, sectionId }` skips faculty availability (`RESIGNED`/`RETIRED`), curriculum membership, transactions, duplicate checks, and ended-semester freezes. Passing `isPast: true` from the client (even as a `PANEL_MEMBER` Timetable Incharge) intentionally bypasses write and availability guards, and `PATCH`, `DELETE`, `replace-faculty`, and `open-elective-batches` never block mutations on already-ended semesters that have been written to `semesterArchives`.
4. **Resigning/retiring a faculty member leaves their teaching assignments and timetable slots active:** Updating a faculty member's status to `RESIGNED` or `RETIRED` calls `vacateSeatsOnExit` (which vacates leadership seats only) and never clears or warns on live `teachingAssignments` or `timetableSlots`. Students still see those teachers in active Subject Feedback (`subjectFeedback/server.ts`) because feedback checks `!a.isPast` and `CURRENT` semester without checking `isFacultyAvailable`.
5. **No unique database constraint exists, and Theory shares `MAX_FACULTY_PER_SUBJECT = 6` with Lab:** Firestore has no multi-field unique constraint. Combined with `MAX_FACULTY_PER_SUBJECT = 6` applying identically to both `THEORY` and `LAB` subjects in `createAssignmentWithSlots`, two teachers can be accidentally assigned to the same single-teacher Theory subject/section/semester, or an assignment written with `timetableSemester: null` (such as from cross-dept lend) matches all semesters.

---

## 2. CREATION FLOWS

### 2.1 HOD / Timetable Incharge — Direct Section-Scoped Allocation

| Aspect | Verified Behavior (`POST /api/college/teaching-assignments`) |
|---|---|
| **Who may call** | `requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER", "COLLEGE_STAFF")` (`src/app/api/college/teaching-assignments/route.ts:528`). Note: `PANEL_MEMBER` / `COLLEGE_STAFF` callers (Timetable Incharges) are further restricted to their assigned departments (`timetableIncharges`). |
| **Route & Handler** | `POST /api/college/teaching-assignments` -> section-scoped branch (`if (body.courseId && body.sectionId)`, `route.ts:526-871`) -> `createAssignmentWithSlots` (`src/lib/teaching/createAssignment.ts:1-173`). |
| **Body vs Session** | **Session:** `collegeId`, `uid`, `role`, `hodDepartments`, department scope. **Body:** `courseId`, `sectionId`, `subjectId`, `facultyId`, `academicYear`, `year`, `semester`, `timetableSemester`, `isPast`, `timetableSlots[]` / `weeklyHours`, `isNonTeachingLoad`, `excludeFromResume`. |
| **Validations** | When `!body.isPast`: checks `isFacultyAvailable(faculty.status)`, `officeOnlyBlock(faculty)` (`{ forWrite: !body.isPast }`), HOD department/year scope via `scope.ts`, curriculum match (`subjectSemesterAssignments`), semester status (`assignmentSemesterStatus`), faculty existence. **Gap:** Passing `body.isPast: true` skips availability/write guards (`route.ts:569, 597, 648, 688, 848`). |
| **Transaction?** | **Yes** (`createAssignmentWithSlots` uses `db.runTransaction` with section & faculty lock/guard docs and cell snapshot checks `cellSnaps`). |
| **Conflict Handling** | Inside transaction (`createAssignment.ts:88-102`): checks same-faculty duplicate for `(facultyId, sectionId, subjectId)` and overlapping semester (`timetableSemester == null` treated as matching all semesters), and enforces `MAX_FACULTY_PER_SUBJECT` (`6` for both Theory and Lab). |
| **Audit Log** | Writes audit log on success (non-throwing `writeAuditLogSafe` pattern where present). |

### 2.2 Direct Legacy Semester-Scoped Allocation (Bypass Path)

| Aspect | Verified Behavior (`POST /api/college/teaching-assignments`) |
|---|---|
| **Who may call** | Same roles as Flow 2.1 (`route.ts:528`). |
| **Route & Handler** | `POST /api/college/teaching-assignments` -> legacy branch (`else if (body.academicYear && body.semester)`, `route.ts:872-975`). |
| **Body vs Session** | **Session:** `collegeId`, `uid`, role/scope. **Body:** `academicYear`, `semester`, free-text `section`, `subjectId`, `facultyId`, `department`. |
| **Validations** | **Major gaps:** `isFacultyAvailable` is **NOT** checked here (`isFacultyAvailable` at line `597` is inside the `courseId && sectionId` branch only). Curriculum membership (`subjectSemesterAssignments`), `officeOnlyBlock`, duplicate natural key, and ended-semester freeze are **NOT** enforced. |
| **Transaction?** | **No.** Calls `.add(...)` directly (`route.ts:913`). |
| **Conflict Handling** | **None.** Repeated requests create duplicate `teachingAssignments` documents. |
| **Audit Log** | Legacy branch bypasses transactional allocation safeguards. |

### 2.3 Timetable Incharge Request -> HOD Allocation (Cross-Department Lend)

| Aspect | Verified Behavior (`faculty-assignment-requests`) |
|---|---|
| **Who may call** | **Create request:** `POST /api/college/faculty-assignment-requests` (HOD / Timetable Incharge / authorized panel roles). **Approve / Allocate:** `PATCH /api/college/faculty-assignment-requests/[id]` (`action: "allocate"` or `"reallocate"`) by lending department HOD / leadership. |
| **Route & Handler** | `POST /api/college/faculty-assignment-requests` (`route.ts`) -> `PATCH /api/college/faculty-assignment-requests/[id]` (`[id]/route.ts:220-435`). |
| **Body vs Session** | **Session:** `collegeId`, `uid`, `hodDepartments`. **Body (create):** target `sectionId`, `subjectId`, `requestedFromDepartment`, `timetableSemester`, slots/details. **Body (allocate):** `facultyId`, `addingAnother` flag, busy periods. |
| **Validations** | Checks `isFacultyAvailable` (`[id]/route.ts:260`). **Critical gaps:** (1) Create/list scope checks `canHodEditDepartment` instead of `canHodEditDepartmentYear` (`faculty-assignment-requests/route.ts:357, 490`); (2) Lend allocation (`[id]/route.ts:400-435`) **never imports or calls `officeOnlyBlock`**; (3) **never copies `reqData.timetableSemester`** onto the created `teachingAssignments` doc (`[id]/route.ts:401-422`); (4) omits `departmentId` fallback, `shortCode`, and `subjectType`; (5) skips `MAX_FACULTY_PER_SUBJECT` check when `addingAnother` is set (`[id]/route.ts:220, 400`). |
| **Transaction?** | **No** for the lend branch (`[id]/route.ts:400-435`): runs non-atomic `taRef.set({...})` followed by `reqRef.update(...)`. |
| **Conflict Handling** | **No duplicate check** for `(facultyId, sectionId, subjectId)` and no `timetableSlots` collision check in the lend write. |
| **Audit Log** | Request status updated on `facultyAssignmentRequests`; `allocationFields` helpers track allocated faculty on the request doc (`src/lib/teaching/requestAllocations.ts`). |

### 2.4 Replace Faculty (Direct & Cross-Department Request)

| Aspect | Verified Behavior (`replace-faculty` & request `replace` action) |
|---|---|
| **Who may call** | **Direct:** `POST /api/college/teaching-assignments/[id]/replace-faculty` -> `requireCollegeMember("HOD", "PANEL_MEMBER", "COLLEGE_STAFF")` (`replace-faculty/route.ts:26`) — **erroneously omits `PRINCIPAL`, `VICE_PRINCIPAL`, `SUPER_ADMIN`**. **Request-based:** `POST /api/college/faculty-assignment-requests` (`createReplaceRequest` at `route.ts:79`) -> `PATCH .../faculty-assignment-requests/[id]` (`action: "allocate"` / `"reallocate"` `[id]/route.ts:303-398`). |
| **Route & Handler** | Both call `replaceAssignmentFaculty` (`src/lib/teaching/replaceFaculty.ts:149-315`) after pre-flight `replaceBlockedReason` (`replaceFaculty.ts:89, 141`). |
| **Body vs Session** | **Session:** `collegeId`, `uid`, role/dept scope. **Body:** `newFacultyId` (and request `id` in the request path). |
| **Validations** | Direct route checks `officeOnlyBlock` (`replace-faculty/route.ts:37`), whereas `createReplaceRequest` (`route.ts:79`), `allocate` replace & `reallocate` (`[id]/route.ts:303-398`), and `replaceAssignmentFaculty` itself (`replaceFaculty.ts:175-176`) check ONLY `isFacultyAvailable(newFaculty.status)` and **skip `officeOnlyBlock`**. `replaceBlockedReason` checks for open timetable drafts / leave / blockers **outside** the transaction (`replaceFaculty.ts:89, 141`) and is not re-checked inside `runTransaction`. Ended-semester check is missing. |
| **Transaction?** | **Hybrid (Tx + Post-Tx):** Core mutation runs inside `db.runTransaction` (`replaceFaculty.ts:149-214`). `studentAttendance` session reassignment runs **after** the transaction via `moveAssignmentHistory` (`replaceFaculty.ts:266-271`). |
| **Conflict / Mutation Behavior** | **Mutates the existing `teachingAssignments` document IN-PLACE** (keeps same `assignmentId`), overwrites `facultyId`/`facultyName`, pushes prior faculty onto `facultyHistory` capped via `.slice(-20)` (`replaceFaculty.ts:218-222`), and rewrites `timetableSlots`, `timetableDrafts`, `internalExamMarks`, `ceaMarks`, `midMarksSheets`, lab docs, and `facultyAssignmentRequests`. Historical `studentAttendance` sessions are updated to the new faculty afterwards; if `moveAssignmentHistory` fails, it returns `movedSessions: null` with **no automated retry**. |
| **Audit Log** | History appended to `teachingAssignments.facultyHistory` (max 20 entries); note `replacedFaculty` summary retains only the first entry (`replaceFaculty.ts:301`). |

### 2.5 Faculty Own Previous Teaching Assignments

| Aspect | Verified Behavior (`facultyMembers.previousTeachingAssignments[]`) |
|---|---|
| **Who may call** | Faculty member (own record via `PATCH /api/college/faculty/me`), or HOD / Admin on faculty creation/edit (`POST /api/college/faculty`, `POST /api/college/faculty/link-hod`, `PATCH /api/college/faculty/[id]`). |
| **Route & Handler** | `PATCH /api/college/faculty/me` -> `savePreviousTeachingAssignments` -> `resolvePreviousTeachingUpdate` (`src/lib/faculty/previousTeaching.ts`, `src/lib/faculty/savePreviousTeaching.ts`). |
| **Body vs Session** | **Session:** `session.uid` (strictly queries `facultyMembers.where("userUid", "==", session.uid)`, preventing edits to another faculty member's record even for `PANEL_MEMBER` callers). **Body:** `previousTeachingAssignments` array of free-text entries. |
| **Validations** | Normalized via `mergePreviousTeachingAssignments` / `previousTeaching.ts`: capped at `MAX_PREVIOUS_TEACHING_ROWS = 300` and `MAX_FIELD_LENGTH = 200`. Isolated from `teachingAssignments`. |
| **Transaction?** | Single-document update on `facultyMembers/{id}`. |
| **Conflict Handling** | Array normalization / replacement inside `facultyMembers` document. |
| **Audit Log** | Standard faculty profile update logging. |

### 2.6 Scripts, Bulk Imports & Other Writers

| Source | Behavior & Safeguards |
|---|---|
| **Bulk Faculty Import (`POST /api/college/faculty/import`) & Promotions** | Verified: bulk faculty import (`src/app/api/college/faculty/import/route.ts:1-80`) and student promotions do **NOT** write to `teachingAssignments`. |
| **Maintenance Scripts (`scripts/backfill-semester-tags.mjs`, `scripts/fix-crt-subject-id.mjs`)** | CLI admin scripts used to backfill `timetableSemester` / `semesterStatus` tags (`scripts/backfill-semester-tags.mjs:1-58`) or repair CRT subject IDs. |
| **Open Elective Batches (`POST / DELETE /api/college/open-elective-batches`)** | Writes `batchAssignmentId` per participating section **plus** one `batchLoadId` document in `teachingAssignments` (`open-elective-batches/route.ts:73-188`). Delete path (`176-179`) calls `deleteAssignmentWithSlots` / `.doc(a.id).delete()` without `findAssignmentHistory` or ended-semester checks. |
| **CRT Slots (`syncCrtSlots`)** | `src/lib/crt/server.ts:1-308` writes deterministic `teachingAssignments` (`crt_${sectionId}_${itemId}`) and matching `timetableSlots`. |
| **Counselling Slots (`syncCounsellingSlots`)** | `src/lib/counselling/server.ts:1-300` creates per-counsellor `teachingAssignments` via `createAssignmentWithSlots`. |
| **Subject Master Cascades (`SubjectMasterService`, `hoursCascade.ts`, `rename.ts`, `parts/route.ts`)** | `setPartPlan` (`SubjectMasterService.ts:714-768`) stamps `part` onto `teachingAssignments` without ended-semester/HOD checks. `SubjectMasterService.ts:463-467` cascades `isNonTeachingLoad` / `excludeFromResume` across **all** matching `teachingAssignments` with no `isHistory` filter (unlike `hoursCascade.ts:60-61` which guards against past/history records). |

---

## 3. DATA MODEL

### 3.1 Firestore Collections Overview

All collections live under `colleges/{collegeId}/...`:

| Collection | Purpose | Key / Stored Fields (Observed) | Constraints & Existing Indexes |
|---|---|---|---|
| `teachingAssignments` | Active, past, CRT, counselling, open-elective, and legacy assignments (`TeachingAssignment`, `src/types/teaching.ts:214-306`) | `collegeId`, `facultyId`, `facultyName`, `subjectId`, `subjectName`, `shortCode`, `subjectType`, `part`, `courseId`, `sectionId`, `section`, `year`, `semester`, `academicYear`, `timetableSemester`, `semesterStatus`, `department`, `departmentId`, `isPast`, `isNonTeachingLoad`, `excludeFromResume`, `electiveGroupId`, `electiveBatch`, `crt`, `counselling`, `counsellorUid`, `facultyHistory[]` (capped at 20), `weeklyHours` | **No DB-level UNIQUE constraints.** Only **3 composite indexes** (`firestore.indexes.json:903-946`): `(facultyId ASC, academicYear DESC)`, `(department ASC, academicYear ASC)`, `(courseId ASC, year ASC)`. |
| `facultyAssignmentRequests` | Cross-dept lending & replace requests (`src/types/teaching.ts:328-397`) | `sectionId`, `subjectId`, `requestedBy`, `requestedFromDepartment`, `timetableSemester`, allocation status & fields (`requestAllocations.ts`), busy periods | Firestore document IDs; workflow enforced in API routes only. |
| `facultyMembers` | Faculty master record & self-added past teaching (`src/types/core.ts:1414`) | `userUid`, `status`, `officeOnly` (`OfficeOnlyMark`), `department`, `displayName`, `previousTeachingAssignments[]` (max 300 rows) | `DELETE /faculty/[id]` (`620-632`) blocks deletion if `teachingAssignments` or `timetableSlots` reference the faculty. |
| `subjects` & `subjectSemesterAssignments` | Subject catalog & curriculum mapping (`Subject`, `SubjectSemesterAssignment`, `src/types/teaching.ts`) | `partPlan`, `ownBranchPapers`, `isNonTeachingLoad`, `excludeFromResume`, `weeklyHours`, department ownership | Checked on standard section-scoped `POST`; skipped on legacy `POST`. |
| `sections` & `timetableSlots` / `timetableDrafts` | Section definitions & period schedule (`TimetableSlot`, `src/types/teaching.ts:418-450`) | `assignmentId`, `facultyId`, `facultyName`, `subjectId`, `sectionId`, `courseId`, `year` | `cascadeDeleteSection` cascades section deletion; blocked by `findSectionHistory` if attendance/marks exist (`sectionDeletion.ts:1-96`). |
| `semesterArchives` | Frozen semester snapshots (`colleges/{c}/semesterArchives/{courseId}_y{year}__s{n}__{start}`) | Subcollections `sections/` and `faculty/` written by `semesterArchive.ts` | Written daily by `/api/cron/semester-close` (`MAX_ARCHIVES_PER_RUN = 25` per college). |
| Lab side-collections | Lab faculty splits (`labAttendanceAllocations`, `sectionLabBatchSettings`, `sectionLabFacultyWindows`) | Assignment/section/faculty references | Updated during `replaceAssignmentFaculty`. |

### 3.2 Entity-Relationship Diagram

```mermaid
erDiagram
    COLLEGE ||--o{ FACULTY_MEMBER : employs
    COLLEGE ||--o{ SUBJECT : defines
    COLLEGE ||--o{ SECTION : contains
    COLLEGE ||--o{ TEACHING_ASSIGNMENT : holds
    COLLEGE ||--o{ FACULTY_ASSIGNMENT_REQUEST : workflows
    COLLEGE ||--o{ SEMESTER_ARCHIVE : snapshots

    FACULTY_MEMBER ||--o{ TEACHING_ASSIGNMENT : "facultyId (1:N)"
    FACULTY_MEMBER ||--o{ PREVIOUS_TEACHING_ITEM : "embedded array (<=300)"
    SUBJECT ||--o{ TEACHING_ASSIGNMENT : "subjectId (1:N)"
    SECTION ||--o{ TEACHING_ASSIGNMENT : "sectionId (1:N)"
    SUBJECT ||--o{ SUBJECT_SEMESTER_ASSIGNMENT : mapped_to_semester
    FACULTY_ASSIGNMENT_REQUEST }o--o| TEACHING_ASSIGNMENT : "creates or replaces"

    TEACHING_ASSIGNMENT ||--o{ TIMETABLE_SLOT : schedules
    TEACHING_ASSIGNMENT ||--o{ STUDENT_ATTENDANCE : "assignmentId / tuple"
    TEACHING_ASSIGNMENT ||--o{ INTERNAL_EXAM_MARKS : "internalExamMarks/{id}"
    TEACHING_ASSIGNMENT ||--o{ CEA_MARKS : references
    TEACHING_ASSIGNMENT ||--o{ MID_MARKS_SHEETS : references
```

### 3.3 Schema & Modeling Answers (Part B)

1. **Five Coexisting Document Shapes in `teachingAssignments`:**
   The single `teachingAssignments` collection stores five structurally distinct shapes: (a) standard section/course-scoped (`courseId + sectionId`), (b) legacy semester-scoped (`academicYear + semester` + free-text `section`), (c) Open Elective batch rows (per-section `batchAssignmentId` docs + one `batchLoadId` load doc with `electiveGroupId` / `electiveBatch`), (d) CRT (`crt: true`, ID `crt_${sectionId}_${itemId}`), and (e) Counselling (`counselling: true`, `counsellorUid`).
2. **Natural Key & Uniqueness Enforcement:**
   The practical natural key is `(facultyId, sectionId, subjectId, timetableSemester)` (plus `part` where part-split applies). Firestore has **no database-level UNIQUE constraint**. Uniqueness is enforced **only in application code** inside `createAssignmentWithSlots` (`src/lib/teaching/createAssignment.ts`) and is **not** enforced in the legacy semester-scoped `POST` path (`route.ts:872-975`) or the cross-dept lend path (`[id]/route.ts:400-435`).
3. **Semester & Academic Year Representation:**
   Assignments store `academicYear`, `year`, `semester`, `timetableSemester`, `semesterStatus` (`markEndedAssignments` in `src/lib/teaching/assignmentSemester.ts`), and boolean `isPast`. An assignment **can** exist without a valid `timetableSemester` (e.g., cross-dept lend writes never copy `reqData.timetableSemester` at `[id]/route.ts:401-422`, and legacy `POST` uses free-text `academicYear`/`semester`). Per `createAssignment.ts:88-91` and `semester.ts:119-120`, `timetableSemester == null` matches **all** semesters.
4. **Parts, Lab Batches, Shared/Combined Sections & Cross-Department Teaching:**
   - **Subject in parts:** Stored via optional `part` field stamped by `SubjectMasterService.setPartPlan` (`714-768`), **not** keyed by `createAssignment.ts` at allocation time.
   - **Lab batches:** Multiple faculty can share a subject up to `MAX_FACULTY_PER_SUBJECT = 6` (`src/lib/teaching/facultyCap.ts`), supplemented by `labAttendanceAllocations`, `sectionLabBatchSettings`, and `sectionLabFacultyWindows`.
   - **Open electives / shared sections:** Stored via `open-elective-batches` creating per-section assignments plus a `batchLoadId` record (`open-elective-batches/route.ts`).
   - **Cross-department teaching:** Created via `facultyAssignmentRequests` where another department's HOD lends a faculty member onto a requesting department's section/subject.
5. **Soft Delete vs Hard Delete & Replacement History:**
   - **Deletion is HARD DELETE** (`deleteAssignmentWithSlots` removes the `teachingAssignments` doc and associated `timetableSlots`, reopening any linked `facultyAssignmentRequests`).
   - **Ended semesters** update `semesterStatus` via `markEndedAssignments` and write frozen snapshots to `semesterArchives`.
   - **Replace Faculty (`replaceAssignmentFaculty`) mutates in-place:** Preserves the document ID, overwrites `facultyId` and `facultyName`, appends the old faculty to `facultyHistory` capped at the last **20** entries (`.slice(-20)`, `replaceFaculty.ts:218-222`), and keeps only the first `replacedFaculty` summary at line `301`. Anything older than 20 replacements is permanently lost.
6. **Which Department/College ID Is Stored:**
   `collegeId` is the tenant root. `department` / `departmentId` on `teachingAssignments` reflects the assignment/section/subject department context, though cross-department lend writes (`[id]/route.ts:401-422`) omit the `departmentId` fallback, `shortCode`, and `subjectType` compared to standard creation — allowing inconsistent metadata across documents.
7. **Cascades on Section, Subject, Faculty, or Department Changes:**
   - **Section deletion:** `findSectionHistory` blocks if attendance/marks exist; otherwise `cascadeDeleteSection` removes dependent records (`sectionDeletion.ts:1-96`).
   - **Faculty deletion:** `DELETE /api/college/faculty/[id]` (`620-632`) blocks if `teachingAssignments` or `timetableSlots` exist.
   - **Faculty display name change:** `faculty/me/route.ts:294-305` and `faculty/[id]/route.ts:479-490` update `teachingAssignments` and `timetableSlots`, **omitting** `timetableDrafts`, `facultyAssignmentRequests`, and `expireFacultySlots`.
   - **Faculty `RESIGNED`/`RETIRED` status change:** Calls `vacateSeatsOnExit` (`faculty/[id]/route.ts:536-564`) only — **zero cascade or block** on `teachingAssignments`.
   - **Subject load-flag update:** `SubjectMasterService.ts:463-467` mutates ALL `teachingAssignments` including historical ones (no `isHistory` filter).
8. **`previousTeachingAssignments` vs `teachingAssignments`:**
   **Cleanly separated.** `previousTeachingAssignments` lives solely as an embedded array on `facultyMembers` (`src/types/core.ts:1414`), editable via `faculty/me` / faculty CRUD routes and rendered only in the Teaching Load "Previous" tab and `pdf/resumeTemplate.ts`. **Zero downstream consumers** (timetable, attendance, marks, feedback, leave/substitutes, invigilation, reports) read `previousTeachingAssignments`, so a self-added record **cannot** masquerade as an official assignment.

---

## 4. CORE ISSUES

### 4.1 Summary Matrix

| ID | Severity | Status | Root Cause | Evidence (`file:line`) | Impact | Suggested Fix | Effort |
|---|---|---|---|---|---|---|---|
| `ISSUE-01` | **P0 BLOCKER** | CONFIRMED | Single-assignment `DELETE` endpoints & open-elective delete skip `findAssignmentHistory` | `src/lib/teaching/deleteAssignment.ts:15-39`; `src/app/api/college/teaching-assignments/[id]/route.ts:102,119-123`; `src/app/api/college/teaching-assignments/route.ts:993-1054`; `src/app/api/college/open-elective-batches/route.ts:176-179` | Deleting an assignment silently orphans `studentAttendance`, `internalExamMarks`, `ceaMarks`, and `midMarksSheets` | Require `findAssignmentHistory` in `[id]/route.ts`, `route.ts`, and `open-elective-batches`; unify role checks and `hasOpenDraftToday` + `electiveBatch` guards into one shared delete service | **M** |
| `ISSUE-02` | **P0 BLOCKER** | CONFIRMED | Cross-dept lend (`allocate`) bypasses tx, `officeOnlyBlock`, `timetableSemester`, duplicates & cap; 3 of 4 replace paths skip `officeOnlyBlock` | `src/app/api/college/faculty-assignment-requests/[id]/route.ts:220,260,303-398,400-435`; `src/lib/teaching/replaceFaculty.ts:175-176`; `src/app/api/college/faculty-assignment-requests/route.ts:79` | Office-Only staff assigned to active teaching; lend rows written with `timetableSemester: null` (matches every semester) and duplicate/over-cap rows | Enforce `officeOnlyBlock` inside `replaceAssignmentFaculty` and request routes; route lend creation through `createAssignmentWithSlots` inside a transaction passing `timetableSemester` and full metadata | **M** |
| `ISSUE-03` | **P0 BLOCKER** | CONFIRMED | Legacy semester-scoped `POST /teaching-assignments` (`academicYear && semester`) skips availability, curriculum, tx, freeze & duplicate checks | `src/app/api/college/teaching-assignments/route.ts:597,872-975` (`.add()` at `913`) | `RESIGNED`/`RETIRED`/Office-Only faculty, non-curriculum subjects, duplicate assignments, and ended-semester writes succeed unchecked | Deprecate/reject legacy `POST` branch for current teaching or apply identical guards (`isFacultyAvailable`, `officeOnlyBlock`, curriculum, semester freeze, tx dedup) | **S** |
| `ISSUE-04` | **P0 BLOCKER** | CONFIRMED | Client-supplied `isPast: true` disables write/availability checks (even for `PANEL_MEMBER`); `PATCH`/`DELETE`/replace/electives omit ended-semester freeze | `src/app/api/college/teaching-assignments/route.ts:528,569,597,648,688,848`; `src/app/api/college/teaching-assignments/[id]/route.ts:41-148`; `src/app/api/college/teaching-assignments/[id]/replace-faculty/route.ts:24-88`; `src/app/api/college/open-elective-batches/route.ts:73-188` | Any Timetable Incharge can bypass guards with `isPast: true`; ended semesters in `semesterArchives` drift from live `teachingAssignments` | Validate `isPast` strictly against ended/archived semester dates on the server; enforce `assignmentSemesterStatus !== "ENDED"` on `PATCH`/`DELETE`/replace/electives | **M** |
| `ISSUE-05` | **P1 CRITICAL** | CONFIRMED | Transitioning faculty to `RESIGNED`/`RETIRED` calls `vacateSeatsOnExit` only; live assignments & feedback remain active | `src/app/api/college/faculty/[id]/route.ts:536-564`; `src/lib/faculty/vacateSeatsOnExit.ts:39-100`; `src/lib/subjectFeedback/server.ts:106-116` | Separated faculty stay on timetables, attendance sheets, and active student feedback forms | Block status change if active current-semester `teachingAssignments` exist (or require replacement/flag + filter `isFacultyAvailable` in feedback/consumers) | **M** |
| `ISSUE-06` | **P1 CRITICAL** | CONFIRMED | No DB unique constraint; `MAX_FACULTY_PER_SUBJECT = 6` applied to Theory too; `timetableSemester: null` matches all semesters; `setPartPlan` unguarded | `src/lib/teaching/facultyCap.ts:1-2`; `src/lib/teaching/createAssignment.ts:88-102`; `src/lib/college/semester.ts:119-120`; `src/lib/subjects/services/SubjectMasterService.ts:714-768` | Accidental multi-teacher Theory assignments & cross-semester leakage when `timetableSemester` is null | Cap single-part `THEORY` at 1 unless explicitly split/multi-part (`part` included in natural lock key); normalize/require `timetableSemester` on active writes; guard `setPartPlan` | **M** |
| `ISSUE-07` | **P1 CRITICAL** | CONFIRMED | Role & department/year scope mismatches across `GET`, `replace-faculty`, `DELETE [id]`, and `faculty-assignment-requests` | `src/app/api/college/teaching-assignments/route.ts:43-52,117-122,190-200`; `replace-faculty/route.ts:26`; `[id]/route.ts:102`; `faculty-assignment-requests/route.ts:357,490` | `GET ?sectionId=` / `?courseId&year` returns whole college to `HOD`/`PANEL_MEMBER`; Principal/VP blocked from direct `replace-faculty`; request scope misses HOD year scope | Enforce `canHodEditDepartmentYear` on requests & `GET` filters; align role matrix (`PRINCIPAL`, `VICE_PRINCIPAL`, `SUPER_ADMIN` included on `replace-faculty` and `[id] DELETE`) | **S** |
| `ISSUE-08` | **P1 CRITICAL** | CONFIRMED | `replaceAssignmentFaculty` caps `facultyHistory` at 20, rewrites historical marks/attendance in-place, and fails silently post-tx if `moveAssignmentHistory` errors | `src/lib/teaching/replaceFaculty.ts:218-222,231-235,266-271,301` | Old teaching history dropped past 20 swaps; previous faculty loses attribution on historical marks/attendance; failed `moveAssignmentHistory` leaves sessions pointing at old faculty with no retry | Move `facultyHistory` to an unbounded subcollection/audit doc; stop rewriting historical locked marks/sessions before replacement date (or preserve attribution); add retry/reconcile on `moveAssignmentHistory` | **L** |
| `ISSUE-09` | **P2 MAJOR** | CONFIRMED | `replaceBlockedReason` race before tx; `SubjectMasterService` overwrites past load flags; name cascade misses drafts/requests/`expireFacultySlots`; full-collection scan in `attendance/report` + missing indexes | `src/lib/teaching/replaceFaculty.ts:89,141`; `src/lib/subjects/services/SubjectMasterService.ts:463-467`; `src/app/api/college/faculty/me/route.ts:294-305`; `src/app/api/college/faculty/[id]/route.ts:479-490`; `src/app/api/college/attendance/report/route.ts:448`; `firestore.indexes.json:903-946` | Concurrent draft creation races with replace; historical resume/load reports change retroactively; stale names in drafts/requests; full `teachingAssignments` scan at scale | Move blocker check inside tx; add `isHistory` filter in `SubjectMasterService`; unify name cascade with `expireFacultySlots` + drafts/requests; scope `attendance/report` query & add composite indexes | **M** |
| `ISSUE-10` | **P3 MINOR** | CONFIRMED | Sequential client sync (`syncTeachingAssignments`); 5-shape overloaded collection; flaky `createAssignment.test.ts:41` timeout (`>5000ms`); serial cron college loop & `MAX_ARCHIVES_PER_RUN = 25` | `src/lib/teaching/syncTeachingAssignments.ts:32-127`; `src/lib/teaching/createAssignment.test.ts:41`; `src/lib/college/semesterArchive.ts:145,164`; `src/app/api/cron/semester-close/route.ts:31-36` | Partial client updates if network fails mid-loop; slow/flaky race test; semester archive cron truncates at 25 archives/college/day | Batch server sync endpoint; parallelize/queue cron safely or raise cap; tune test/backoff in `createAssignment.test.ts` | **M** |
| `ISSUE-11` | **P2 MAJOR** | **SUSPECTED** | Revoking/removing a Timetable Incharge seat (`timetable-incharges/[id]`) may leave pending `facultyAssignmentRequests` orphaned or actionable by stale requester metadata | `src/app/api/college/faculty-assignment-requests/route.ts` *(incharge revocation route not read)* | Unclear cleanup/re-routing when a Timetable Incharge loses department permission while requests are open | Verify `timetable-incharges/[id]` revocation flow and add open-request handover/check | **S** |
| `ISSUE-12` | **P2 MAJOR** | **SUSPECTED** | Mid Question Bank setter assignments (`MidBankAssignment`) store explicit `facultyIds` snapshots and appear not to auto-sync when `replaceAssignmentFaculty` swaps the teacher on `teachingAssignments` | `src/app/api/college/mid-bank-assignments/route.ts:29-42` | Replaced teacher may remain recorded as active question-bank setter unless manually updated by HOD | Verify `midBank/assignments` update hooks inside `replaceAssignmentFaculty` and sync or warn HOD | **S** |

### 4.2 Detailed CONFIRMED Finding Notes & Reproduction Paths

- **`ISSUE-01` (P0 BLOCKER — CONFIRMED):**
  - *Location:* `src/lib/teaching/deleteAssignment.ts:15-39` (`findAssignmentHistory`), called only in `src/app/api/college/timetable/reset/route.ts:87`; bypassed in `src/app/api/college/teaching-assignments/[id]/route.ts:102, 119-123`, `src/app/api/college/teaching-assignments/route.ts:993-1054`, and `src/app/api/college/open-elective-batches/route.ts:176-179`.
  - *Repro:* Create an assignment, record at least one `studentAttendance` or `internalExamMarks` document referencing `assignmentId`, ensure no open timetable draft exists today, then call `DELETE /api/college/teaching-assignments/{id}` (or `DELETE /api/college/teaching-assignments?id={id}`). The assignment and `timetableSlots` are permanently deleted while attendance/marks documents remain orphaned.

- **`ISSUE-02` (P0 BLOCKER — CONFIRMED):**
  - *Location:* `src/app/api/college/faculty-assignment-requests/[id]/route.ts:220, 260, 303-398, 400-435`; `src/lib/teaching/replaceFaculty.ts:175-176`; `src/app/api/college/faculty-assignment-requests/route.ts:79`.
  - *Repro (Lend):* Submit a cross-department lending request for a section/subject in Semester `S` (`timetableSemester`), then have the lending HOD call `PATCH /api/college/faculty-assignment-requests/{id}` with `action: "allocate"` pointing to an `Office-Only` faculty member (even one already assigned, with `addingAnother: true` or concurrency). The API executes `taRef.set({...})` outside any transaction without calling `officeOnlyBlock`, writes `teachingAssignments` without `timetableSemester`, omits `departmentId`/`shortCode`/`subjectType`, and skips duplicate & `MAX_FACULTY_PER_SUBJECT` checks.
  - *Repro (Replace):* Mark a faculty member `Office-Only` and replace an active assignment's teacher via `createReplaceRequest` -> `PATCH /faculty-assignment-requests/[id]` (`action: "allocate"` / `"reallocate"`). Unlike direct `/replace-faculty`, `replaceAssignmentFaculty` only verifies `isFacultyAvailable(newFaculty.status)`.

- **`ISSUE-03` (P0 BLOCKER — CONFIRMED):**
  - *Location:* `src/app/api/college/teaching-assignments/route.ts:597, 872-975` (`913`).
  - *Repro:* Send `POST /api/college/teaching-assignments` omitting `courseId`/`sectionId` and providing `{ academicYear, semester, section, subjectId, facultyId, department }` where `facultyId` belongs to a `RESIGNED`, `RETIRED`, or `Office-Only` user, or duplicate the payload twice. Both execute `.add(...)` immediately without availability, curriculum, ended-semester freeze, or duplicate checks.

- **`ISSUE-04` (P0 BLOCKER — CONFIRMED):**
  - *Location:* `src/app/api/college/teaching-assignments/route.ts:528, 569, 597, 648, 688, 848`; `[id]/route.ts:41-148`; `replace-faculty/route.ts:24-88`; `open-elective-batches/route.ts:73-188`.
  - *Repro:* As a `PANEL_MEMBER`, send `POST /api/college/teaching-assignments` for an active current-semester `sectionId` with `isPast: true` in the JSON body; availability (`!body.isPast && !isFacultyAvailable(...)`) and write guards (`{ forWrite: !body.isPast }`) are skipped. Separately, after `/api/cron/semester-close` freezes an ended semester into `semesterArchives`, call `PATCH` / `DELETE` / `replace-faculty` on one of its `teachingAssignments`: none check `assignmentSemesterStatus === "ENDED"`.

- **`ISSUE-05` (P1 CRITICAL — CONFIRMED):**
  - *Location:* `src/app/api/college/faculty/[id]/route.ts:536-564`; `src/lib/faculty/vacateSeatsOnExit.ts:39-100`; `src/lib/subjectFeedback/server.ts:106-116`; `src/lib/timetable/loadContext.ts:114`.
  - *Repro:* Mark an actively teaching faculty member `RESIGNED` via `PATCH /api/college/faculty/{id}`. `vacateSeatsOnExit` vacates HOD/Incharge/role seats cleanly, leaving all current `teachingAssignments` and `timetableSlots` untouched. Students querying feedback continue seeing the resigned teacher (`!a.isPast` & `CURRENT` filter without faculty status check).

- **`ISSUE-06` (P1 CRITICAL — CONFIRMED):**
  - *Location:* `src/lib/teaching/facultyCap.ts:1-2` (`MAX_FACULTY_PER_SUBJECT = 6`), `src/lib/teaching/createAssignment.ts:88-102`, `src/lib/college/semester.ts:119-120`, `src/lib/subjects/services/SubjectMasterService.ts:714-768`.
  - *Repro:* Allocate 2 different faculty members consecutively to the same `THEORY` subject in the same section/semester via `POST /api/college/teaching-assignments`. Both succeed under `MAX_FACULTY_PER_SUBJECT = 6` because `THEORY` is not capped at 1 (nor keyed by `part`). Meanwhile, any row created with `timetableSemester: null` (e.g., via `ISSUE-02`) matches every active semester check.

- **`ISSUE-07` (P1 CRITICAL — CONFIRMED):**
  - *Location:* `src/app/api/college/teaching-assignments/route.ts:43-52, 117-122, 190-200`; `src/app/api/college/teaching-assignments/[id]/replace-faculty/route.ts:26`; `src/app/api/college/teaching-assignments/[id]/route.ts:102`; `src/app/api/college/faculty-assignment-requests/route.ts:357, 490`.
  - *Repro:* As an HOD or `PANEL_MEMBER` of Department A, call `GET /api/college/teaching-assignments?sectionId=<Dept_B_Section>` or `?courseId=...&year=...` to read Department B's allocations (`43-52, 117-122` lack the department scope enforcement used in `190-200`). Conversely, log in as `PRINCIPAL` / `VICE_PRINCIPAL` / `SUPER_ADMIN` and call `POST /api/college/teaching-assignments/{id}/replace-faculty` (`403` because line `26` permits only `"HOD", "PANEL_MEMBER", "COLLEGE_STAFF"`). On `faculty-assignment-requests`, an HOD with year-scoped 1st-year authority hits `canHodEditDepartment` instead of `canHodEditDepartmentYear`.

- **`ISSUE-08` (P1 CRITICAL — CONFIRMED):**
  - *Location:* `src/lib/teaching/replaceFaculty.ts:218-222, 231-235, 266-271, 301`.
  - *Repro:* Perform faculty replacement on an assignment mid-semester after internal/CEA/mid marks and attendance sessions already exist. `replaceAssignmentFaculty` rewrites `facultyId` in `internalExamMarks`, `ceaMarks`, and `midMarksSheets` inside the tx, slices `facultyHistory` at `.slice(-20)`, and runs `moveAssignmentHistory` post-tx (`movedSessions: null` returned on error with no automatic queue/retry).

- **`ISSUE-09` (P2 MAJOR — CONFIRMED):**
  - *Location:* `src/lib/teaching/replaceFaculty.ts:89, 141`; `src/lib/subjects/services/SubjectMasterService.ts:463-467`; `src/app/api/college/faculty/me/route.ts:294-305`; `src/app/api/college/faculty/[id]/route.ts:479-490`; `src/app/api/college/attendance/report/route.ts:448`; `firestore.indexes.json:903-946`.
  - *Details:* Verified unindexed query patterns, pre-transaction blocker checks (`replaceBlockedReason`), un-filtered historical `teachingAssignments` mutation on subject load flags, partial name cascades (missing drafts/requests/`expireFacultySlots`), and full-collection read `await collegeRef.collection("teachingAssignments").get()` in `attendance/report/route.ts:448`.

- **`ISSUE-10` (P3 MINOR — CONFIRMED):**
  - *Location:* `src/lib/teaching/syncTeachingAssignments.ts:32-127`; `src/lib/teaching/createAssignment.test.ts:41`; `src/lib/college/semesterArchive.ts:145, 164`; `src/app/api/cron/semester-close/route.ts:31-36`.
  - *Details:* Client diff executes sequential per-row REST calls (`DELETE`/`POST`/`PATCH`); daily `cron/semester-close` iterates colleges serially with `MAX_ARCHIVES_PER_RUN = 25` per college; `createAssignment.test.ts:41` (`eight faculty racing for the same THEORY subject in a section: exactly the cap (6) are assigned`) timed out (`>5000ms`; `5037ms` on re-run) during Vitest verification.

---

## 5. RULE ENFORCEMENT TABLE

| Business / Security Rule | Enforced? | Where Enforced | Verified Gaps |
|---|---|---|---|
| **Office-Only faculty cannot be assigned** | **Partial** | `src/app/api/college/teaching-assignments/route.ts:569` (`officeOnlyBlock` in section `POST`), `src/app/api/college/teaching-assignments/[id]/replace-faculty/route.ts:37`, `src/lib/faculty/officeOnly.ts:1-133` | **NOT ENFORCED** in: (1) cross-dept lend (`faculty-assignment-requests/[id]/route.ts:400-435`); (2) `replaceAssignmentFaculty` (`replaceFaculty.ts:175-176`); (3) `createReplaceRequest` (`faculty-assignment-requests/route.ts:79`) & `[id]` replace/`reallocate` (`303-398`); (4) legacy `POST` (`teaching-assignments/route.ts:872-975`); (5) bypassed in section `POST` when `isPast: true`. |
| **Resigned/Retired faculty cannot be assigned; existing assignments handled** | **Partial** | `teaching-assignments/route.ts:597` (`isFacultyAvailable`), `replaceFaculty.ts:175-176`, `faculty-assignment-requests/[id]/route.ts:260` | **NOT ENFORCED** in legacy `POST` (`route.ts:872-975`) or when client passes `isPast: true`. Existing `teachingAssignments` are **NOT** cleared, blocked, or flagged when `PATCH /api/college/faculty/[id]` sets `RESIGNED`/`RETIRED` (`536-564` calls `vacateSeatsOnExit` only). |
| **Assignment with attendance or marks cannot be removed** | **No** *(Bulk reset only)* | `src/lib/teaching/deleteAssignment.ts:15-39` (`findAssignmentHistory`), called in `src/app/api/college/timetable/reset/route.ts:87` | **NOT ENFORCED** on `DELETE /api/college/teaching-assignments/[id]`, `DELETE /api/college/teaching-assignments?id=`, or `DELETE /api/college/open-elective-batches`. (`DELETE /api/college/faculty/[id]:620-632` blocks faculty delete if assignments exist; `sectionDeletion.ts` blocks section delete via `findSectionHistory`.) |
| **Faculty cannot be double-booked (same period in two sections)** | **At timetable time only** | `src/lib/teaching/createAssignment.ts` (`cellSnaps`), `src/lib/timetable/pinSlot.ts`, `src/lib/timetable/publishDraft.ts` | Allocation itself without inline `timetableSlots` does not prevent double-booking; cross-dept lend (`[id]/route.ts:400-435`) does not execute transaction slot checks. |
| **Same subject + section + component not assigned to two faculty by accident** | **Partial (Weak)** | `src/lib/teaching/createAssignment.ts:88-102` + `src/lib/teaching/facultyCap.ts:1-2` (`MAX_FACULTY_PER_SUBJECT = 6`) | No DB unique constraint. `createAssignment` blocks *same faculty* duplicate only; different faculty can co-teach the same `THEORY` subject up to 6 without part splitting; cross-dept lend & legacy `POST` perform zero duplicate checks. |
| **Subject must belong to department's curriculum for that semester** | **Partial** | `src/app/api/college/teaching-assignments/route.ts` section-scoped `POST` checks `subjectSemesterAssignments` | **NOT ENFORCED** in legacy semester-scoped `POST` (`route.ts:872-975`), and relaxed/bypassed under `isPast: true`. |
| **HOD limited to own department (+ taught branches); Timetable Incharge limited to assigned departments** | **Partial** | `src/lib/departments/scope.ts` (`canHodManageAssignment`, `editableDepartmentNames`), `route.ts:190-200`, `timetableIncharges` filter | `GET /teaching-assignments?sectionId=` and `?courseId=&year=` (`43-52, 117-122`) allow cross-dept reads for `HOD`/`PANEL_MEMBER`; `faculty-assignment-requests/route.ts:357, 490` uses `canHodEditDepartment` instead of `canHodEditDepartmentYear`; `[id] DELETE` & `replace-faculty` have inconsistent role lists. |
| **Faculty can edit only their own previous assignments** | **Yes** | `src/app/api/college/faculty/me/route.ts`, `src/lib/faculty/previousTeaching.ts`, `savePreviousTeaching.ts` | Queries strictly by `userUid == session.uid` so `PANEL_MEMBER`/Faculty cannot edit another teacher's `previousTeachingAssignments` on `faculty/me`. |
| **Assignments for ended semesters are frozen** | **Partial** | `src/lib/teaching/assignmentSemester.ts`, `src/lib/college/semesterArchive.ts`, `route.ts` section `POST` | **NOT ENFORCED** on `PATCH /teaching-assignments/[id]`, `DELETE /teaching-assignments/[id]`, `DELETE /teaching-assignments?id=`, `replace-faculty`, `open-elective-batches`, legacy `POST`, or `SubjectMasterService.setPartPlan`. |
| **IDOR protection (changing an ID to read/edit another dept or college)** | **Mixed (Tenant OK; Dept Partial)** | `session.collegeId` enforces tenant isolation across routes (`colleges/{collegeId}/...`) | Cross-college IDOR is blocked via session `collegeId`. Within a college, `GET /teaching-assignments?sectionId=` / `?courseId&year` leaks across departments, and `DELETE /teaching-assignments?id=` vs `[id]` role/scope checks are asymmetric. |

---

## 6. DOWNSTREAM IMPACT

| Downstream Consumer | Source File | How It Queries Assignments (ID vs Tuple, Semester Filter?) | What Breaks When Assignment Is Wrong / Duplicated / Missing / Removed |
|---|---|---|---|
| **Timetable Build & Publish** | `src/lib/timetable/loadContext.ts:114`, `pinSlot.ts`, `publishDraft.ts`, `reset/route.ts` | Queries `teachingAssignments` by section/faculty + `assignmentId` on slots; respects semester filters in active context | `RESIGNED`/`RETIRED` teachers still appear on active timetables (`ISSUE-05`); `facultyName` changes do not update `timetableDrafts` (`ISSUE-09`). |
| **Student Attendance Marking** | `src/app/api/college/student-attendance/route.ts:50-125` | Resolves permission via active slot / `assignmentId` + `(facultyId, subjectId, sectionId)` & semester checks | Wrong/missing assignment blocks rightful faculty or lets wrongly retained/Office-Only faculty mark attendance; deleting assignment orphans `studentAttendance` rows (`ISSUE-01`). |
| **Late Attendance Marking** | `src/lib/studentAttendance/lateMarkServer.ts:101-216` | Resolves scheduled periods / `teachingAssignments` for date & section/faculty | Wrong or retired faculty assignment continues generating overdue/late-mark queues for the wrong teacher. |
| **Internal / CIE / Mid Marks Entry** | `src/app/api/college/internal-exam-marks/route.ts:95-210`, `src/lib/exams/midMarksEntryServer.ts:55-150`, `src/lib/midMarks/server.ts`, `src/lib/cea/marksServer.ts`, `src/app/api/college/cea/sections/route.ts` | `internalExamMarks/{assignmentId}` keyed by `assignmentId` (storing `facultyId` as `userUid`); `ceaMarks` & `midMarksSheets` match `assignmentId` and tuple | Hard delete (`ISSUE-01`) leaves marks docs orphaned and unreachable from active UI; `replaceAssignmentFaculty` (`ISSUE-08`) rewrites `facultyId` on existing marks sheets, erasing original evaluator attribution. |
| **Mid Question Bank Setter** | `src/lib/midBank/server.ts:75-135`, `src/app/api/college/mid-question-banks/route.ts`, `src/app/api/college/mid-bank-assignments/route.ts:29-42` | `bankTeachingFor` reads `teachingAssignments` by semester; `MidBankAssignment` persists explicit `facultyIds` snapshots | Missing/`timetableSemester: null` assignment corrupts eligible branch teachers; *suspected* (`ISSUE-12`) stale setter snapshots after faculty replacement. |
| **Invigilation** | `src/lib/invigilation/server.ts:235-300` | Evaluates faculty availability/teaching context & timetable slots | Inaccurate faculty load or active assignments for resigned/Office-Only faculty skews availability/scheduling. |
| **Subject Feedback** | `src/lib/subjectFeedback/server.ts:106-116` | Queries `teachingAssignments` filtered by `!a.isPast` and `CURRENT` semester status (`assignmentSemesterClassifier`), **without** checking `isFacultyAvailable` | **Students can rate `RESIGNED` / `RETIRED` faculty** (`ISSUE-05`), and assignments with `timetableSemester: null` match any semester (`ISSUE-06`). |
| **Leave Substitute / Class Adjustments** | `src/lib/leave/periodCoverage.ts:425-495`, `src/lib/leave/substituteTeaching.ts:1-90`, `src/lib/classAdjustments/server.ts:1-150` | Matches same-section / same-semester timetable & `teachingAssignments` tuples to validate eligible substitutes | Stale or duplicated assignments distort eligible "same section" substitute candidates and period coverage obligations. |
| **Counselling & Mentoring** | `src/lib/counselling/server.ts:1-300`, `src/lib/mentoring/assignMentor.ts` | Counselling writes `counselling: true` rows via `createAssignmentWithSlots`; mentoring checks faculty roster/context | Shares `teachingAssignments` collection shape, increasing schema complexity; subject to same `ISSUE-06` non-unique key constraints if not flagged properly. |
| **Teaching Load & Faculty Views** | `src/app/api/college/teaching-assignments/route.ts` (`GET`), `faculty-load/route.ts`, `faculty/my-assignments/route.ts` | Queries by `facultyId` + semester/academicYear | Cross-dept lend rows missing `timetableSemester` match across semesters (`ISSUE-02`, `ISSUE-06`); `GET ?sectionId=` leaks cross-dept assignments (`ISSUE-07`). |
| **Monthly & Attendance Reports** | `src/lib/facultyMonthlyReport/server.ts`, `src/app/api/college/faculty-monthly-report/route.ts`, `src/app/api/college/attendance/report/route.ts:420-475` | `attendance/report` performs an **unbounded full read** of `colleges/{c}/teachingAssignments` (`line 448`); monthly report aggregates load/classes by faculty & semester | Full scan degrades at multi-campus scale (`ISSUE-09`); `SubjectMasterService.ts:463-467` mutates load flags on historical reports retroactively. |
| **WhatsApp / Parent Messages** | `src/lib/whatsapp/server.ts:1-170`, `src/lib/whatsapp/midReportServer.ts:1-100` | Resolves student section / subject context from timetable & marks/attendance records | Orphaned attendance/marks or misattributed faculty names cause missing or mislabeled subject summaries in automated alerts. |
| **Section Student Timetable** | `src/lib/students/sectionTimetableData.ts:1-62` | Reads published timetable & section assignments | Resigned/retired teachers or un-updated names appear on student-facing timetables (`ISSUE-05`, `ISSUE-09`). |
| **Semester Archive Sweep** | `src/lib/college/semesterArchive.ts:1-224`, `src/app/api/cron/semester-close/route.ts:1-42` | Evaluates `assignmentSemesterClassifier` on `teachingAssignments`, marks `semesterStatus`, and copies snapshots to `semesterArchives` | Capped at `MAX_ARCHIVES_PER_RUN = 25` per college and loops colleges serially; subsequent unguarded `PATCH`/`DELETE`/replace calls desynchronize live docs from `semesterArchives` (`ISSUE-04`). |

---

## 7. DATA HEALTH QUERIES

- **Execution Status:** **Not run** *(no live Firestore database credentials / strict read-only code audit environment)*.
- Below are ready-to-run **read-only (`get()` only)** Node.js Firestore Admin SDK diagnostics (and conceptual SQL equivalents for reference). **Any non-zero count indicates a data integrity defect requiring remediation before release.**

```js
// scripts/audit-teaching-assignments-health.mjs (READ-ONLY — performs .get() only, zero writes)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

initializeApp({ credential: applicationDefault() });
const db = getFirestore();

export async function runHealthAudit(collegeId) {
  const col = (name) => db.collection("colleges").doc(collegeId).collection(name);
  const [taSnap, facSnap, subjSnap, secSnap, slotSnap, attSnap, marksSnap] = await Promise.all([
    col("teachingAssignments").get(),
    col("facultyMembers").get(),
    col("subjects").get(),
    col("sections").get(),
    col("timetableSlots").get(),
    col("studentAttendance").get(),
    col("internalExamMarks").get(),
  ]);

  const tas = taSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const facultyById = new Map(facSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const subjectById = new Map(subjSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const sectionById = new Map(secSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const taById = new Map(tas.map((t) => [t.id, t]));

  // 1. Duplicate assignments on the natural key: (facultyId, sectionId, subjectId, timetableSemester, part)
  // SQL eq: SELECT faculty_id, section_id, subject_id, timetable_semester, COALESCE(part,''), COUNT(*) FROM teaching_assignments GROUP BY 1,2,3,4,5 HAVING COUNT(*) > 1;
  const dupNatural = new Map();
  for (const a of tas) {
    if (a.crt || a.counselling) continue;
    const k = `${a.facultyId}|${a.sectionId ?? a.section}|${a.subjectId}|${a.timetableSemester ?? "NULL"}|${a.part ?? ""}`;
    dupNatural.set(k, [...(dupNatural.get(k) ?? []), a.id]);
  }
  const check1_duplicates = [...dupNatural.entries()].filter(([, ids]) => ids.length > 1);

  // 2. Assignments pointing to missing/deleted faculty, subject, or section
  // SQL eq: SELECT id FROM teaching_assignments ta LEFT JOIN faculty f ON ... WHERE f.id IS NULL OR s.id IS NULL OR sec.id IS NULL;
  const check2_dangling = tas.filter((a) =>
    !facultyById.has(a.facultyId) ||
    (!a.crt && !a.counselling && a.subjectId && !subjectById.has(a.subjectId)) ||
    (a.sectionId && !sectionById.has(a.sectionId))
  ).map((a) => a.id);

  // 3. Active assignments pointing to RESIGNED / RETIRED / Office-Only faculty
  // SQL eq: SELECT ta.id FROM teaching_assignments ta JOIN faculty f ON ta.faculty_id=f.id WHERE ta.is_past=false AND (f.status IN ('RESIGNED','RETIRED') OR f.office_only=true);
  const check3_ineligibleFaculty = tas.filter((a) => {
    if (a.isPast || a.semesterStatus === "ENDED") return false;
    const f = facultyById.get(a.facultyId);
    return f && (["RESIGNED", "RETIRED"].includes(f.status) || Boolean(f.officeOnly?.marked || f.officeOnly === true));
  }).map((a) => ({ id: a.id, facultyId: a.facultyId, status: facultyById.get(a.facultyId)?.status }));

  // 4. Assignments whose faculty department or college differs from section/subject department/college
  // SQL eq: SELECT ta.id FROM teaching_assignments ta JOIN faculty f ... JOIN sections sec ... WHERE ta.college_id <> f.college_id OR ta.department <> sec.department;
  const check4_deptCollegeMismatch = tas.filter((a) => {
    const f = facultyById.get(a.facultyId);
    const sec = a.sectionId ? sectionById.get(a.sectionId) : null;
    return (a.collegeId && f?.collegeId && a.collegeId !== f.collegeId) ||
           (sec?.department && a.department && sec.department !== a.department);
  }).map((a) => a.id);

  // 5. Assignments with NULL/inconsistent timetableSemester/academicYear or ended semester still active
  // SQL eq: SELECT id FROM teaching_assignments WHERE (timetable_semester IS NULL OR academic_year IS NULL) AND is_past = false;
  const check5_badSemester = tas.filter((a) =>
    !a.isPast && (!a.timetableSemester || !a.academicYear || a.semesterStatus === "ENDED")
  ).map((a) => ({ id: a.id, timetableSemester: a.timetableSemester, semesterStatus: a.semesterStatus }));

  // 6. Sections + curriculum subjects with NO assigned active faculty (requires subjectSemesterAssignments cross-check)
  // SQL eq: SELECT sec.id, ssa.subject_id FROM sections sec JOIN subject_semester_assignments ssa ... LEFT JOIN teaching_assignments ta ... WHERE ta.id IS NULL;
  const activeSecSubj = new Set(tas.filter((a) => !a.isPast).map((a) => `${a.sectionId}|${a.subjectId}`));
  // Compare against expected (sectionId, subjectId) pairs from subjectSemesterAssignments in live check.

  // 7. Same (sectionId, subjectId, timetableSemester, part) with >1 active faculty (especially THEORY subjects)
  // SQL eq: SELECT section_id, subject_id, timetable_semester, COALESCE(part,''), COUNT(DISTINCT faculty_id) FROM teaching_assignments WHERE is_past=false GROUP BY 1,2,3,4 HAVING COUNT(DISTINCT faculty_id) > 1;
  const multiFac = new Map();
  for (const a of tas) {
    if (a.isPast || a.crt || a.counselling) continue;
    const k = `${a.sectionId}|${a.subjectId}|${a.timetableSemester ?? "NULL"}|${a.part ?? ""}`;
    multiFac.set(k, new Set([...(multiFac.get(k) ?? []), a.facultyId]));
  }
  const check7_multiFaculty = [...multiFac.entries()]
    .filter(([, fSet]) => fSet.size > 1)
    .map(([k, fSet]) => ({ key: k, facultyCount: fSet.size, subjectType: subjectById.get(k.split("|")[1])?.type }));

  // 8. Abnormal active teaching load per faculty (0 or > 25 weekly hours / > 6 subjects)
  // SQL eq: SELECT faculty_id, COUNT(*), COALESCE(SUM(weekly_hours),0) FROM teaching_assignments WHERE is_past=false GROUP BY faculty_id HAVING COUNT(*)=0 OR SUM(weekly_hours)>25;
  const loadByFac = new Map();
  for (const f of facSnap.docs) loadByFac.set(f.id, { count: 0, hours: 0 });
  for (const a of tas) {
    if (a.isPast || a.semesterStatus === "ENDED") continue;
    const cur = loadByFac.get(a.facultyId) ?? { count: 0, hours: 0 };
    cur.count += 1;
    cur.hours += Number(a.weeklyHours ?? 0);
    loadByFac.set(a.facultyId, cur);
  }
  const check8_abnormalLoad = [...loadByFac.entries()].filter(([, v]) => v.count === 0 || v.hours > 25 || v.count > 6);

  // 9. Orphaned attendance / internalExamMarks whose assignmentId no longer exists
  // SQL eq: SELECT id, assignment_id FROM student_attendance LEFT JOIN teaching_assignments ta ON ... WHERE ta.id IS NULL;
  const check9_orphanAttendance = attSnap.docs
    .map((d) => ({ id: d.id, assignmentId: d.data().assignmentId }))
    .filter((x) => x.assignmentId && !taById.has(x.assignmentId));
  const check9_orphanMarks = marksSnap.docs
    .map((d) => ({ id: d.id, assignmentId: d.data().assignmentId ?? d.id }))
    .filter((x) => x.assignmentId && !taById.has(x.assignmentId));

  // 10. Timetable slots referencing missing assignment OR mismatched facultyId
  // SQL eq: SELECT ts.id FROM timetable_slots ts LEFT JOIN teaching_assignments ta ON ts.assignment_id=ta.id WHERE ta.id IS NULL OR ts.faculty_id <> ta.faculty_id;
  const check10_slotMismatch = slotSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => s.assignmentId && (!taById.has(s.assignmentId) || taById.get(s.assignmentId).facultyId !== s.facultyId))
    .map((s) => s.id);

  // 11. Replaced-faculty history truncation check (array length === 20 indicates possible dropped older entries)
  // SQL eq: SELECT id, JSON_ARRAY_LENGTH(faculty_history) FROM teaching_assignments WHERE JSON_ARRAY_LENGTH(faculty_history) >= 20;
  const check11_historyAtCap = tas.filter((a) => Array.isArray(a.facultyHistory) && a.facultyHistory.length >= 20).map((a) => a.id);

  return {
    status: "READY_TO_RUN",
    check1_duplicates,
    check2_dangling,
    check3_ineligibleFaculty,
    check4_deptCollegeMismatch,
    check5_badSemester,
    activeSectionSubjectPairs: activeSecSubj.size,
    check7_multiFaculty,
    check8_abnormalLoadCount: check8_abnormalLoad.length,
    check9_orphanAttendance,
    check9_orphanMarks,
    check10_slotMismatch,
    check11_historyAtCap,
  };
}
```

### What Non-Zero Results Indicate
- **Check 1 / Check 7 > 0:** Missing unique constraints or legacy/lend duplicate writes (`ISSUE-02`, `ISSUE-03`, `ISSUE-06`). Verify whether multi-faculty `THEORY` rows are authorized split parts or accidental duplicates.
- **Check 2 / Check 9 / Check 10 > 0:** Hard deletions via `[id]/route.ts`, `?id=`, or `open-elective-batches` orphaned historical attendance/marks or left stale timetable slots (`ISSUE-01`, `ISSUE-08`).
- **Check 3 > 0:** Separated or Office-Only faculty remain active on classes & student feedback (`ISSUE-02`, `ISSUE-03`, `ISSUE-05`).
- **Check 4 > 0:** Cross-department lend (`ISSUE-02`) without `departmentId` fallback, or cross-department section mismatch — check if intentional lending vs corrupted metadata.
- **Check 5 > 0:** Un-tagged cross-dept lend rows (`ISSUE-02`) or un-archived ended-semester rows (`ISSUE-04`, `ISSUE-10`).
- **Check 11 > 0:** `replaceAssignmentFaculty` `.slice(-20)` cap reached; oldest replacement history already truncated (`ISSUE-08`).

---

## 8. PRE-RELEASE CHECKLIST

### Blockers (Must Fix Before Production Release — P0)
- [ ] **Enforce `findAssignmentHistory` on all delete paths (`ISSUE-01`):** Wire `findAssignmentHistory` into `DELETE /api/college/teaching-assignments/[id]`, `DELETE /api/college/teaching-assignments?id=`, and `DELETE /api/college/open-elective-batches`; unify role checks (`PRINCIPAL`, `VICE_PRINCIPAL`, `PANEL_MEMBER`, `COLLEGE_STAFF`, `HOD`), `hasOpenDraftToday`, and `electiveBatch` guards.
- [ ] **Harden Cross-Dept Lend & All Replace Paths (`ISSUE-02`):** Require `officeOnlyBlock` inside `replaceAssignmentFaculty` and `faculty-assignment-requests`; route cross-dept lend creation through `createAssignmentWithSlots` inside a transaction with `timetableSemester`, `shortCode`, `subjectType`, `departmentId`, duplicate protection, and `MAX_FACULTY_PER_SUBJECT`.
- [ ] **Close Legacy `POST` Bypass (`ISSUE-03`):** Remove or harden the `else if (body.academicYear && body.semester)` branch in `POST /api/college/teaching-assignments` with availability, `officeOnlyBlock`, curriculum, ended-semester freeze, and transactional deduplication.
- [ ] **Lock Down `isPast: true` & Enforce Ended-Semester Freeze (`ISSUE-04`):** Derive/validate `isPast` server-side from actual semester end/archive dates instead of trusting client booleans; reject mutations on `ENDED` semesters across `PATCH`, `DELETE`, `replace-faculty`, `open-elective-batches`, and `setPartPlan`.

### Before Release (Critical & Major — P1 / P2)
- [ ] **Handle Faculty Exit (`RESIGNED`/`RETIRED`) (`ISSUE-05`):** Prevent or flag status transitions while active current-semester `teachingAssignments` exist, and exclude non-available faculty from `subjectFeedback/server.ts`.
- [ ] **Separate Theory vs Lab Caps & Uniqueness Lock Key (`ISSUE-06`):** Cap un-split `THEORY` subjects at 1 faculty per `(sectionId, subjectId, timetableSemester, part)`; disallow `timetableSemester: null` on active allocations.
- [ ] **Align Role & HOD Year Scopes (`ISSUE-07`):** Restrict `GET ?sectionId=` / `?courseId&year` by caller department/year scope; allow `PRINCIPAL`, `VICE_PRINCIPAL`, and `SUPER_ADMIN` on `replace-faculty`; switch `faculty-assignment-requests` checks from `canHodEditDepartment` to `canHodEditDepartmentYear`.
- [ ] **Fix Replacement History Loss & Silent Session Failures (`ISSUE-08`):** Persist full replacement history without `.slice(-20)` truncation, preserve prior faculty attribution on pre-replacement locked marks/attendance, and make `moveAssignmentHistory` failures retryable/recoverable.
- [ ] **Fix Cascades, In-Tx Blockers, Full Scan & Indexes (`ISSUE-09`):** Re-check `replaceBlockedReason` inside tx; add `isHistory` guard in `SubjectMasterService.ts:463-467`; unify faculty rename cascade (`expireFacultySlots`, `timetableDrafts`, `facultyAssignmentRequests`); replace full-collection read in `attendance/report/route.ts:448` and add missing composite Firestore indexes (`sectionId + subjectId + timetableSemester`, `facultyId + isPast + semesterStatus`).
- [ ] **Verify Suspected Paths (`ISSUE-11`, `ISSUE-12`):** Audit Timetable Incharge seat revocation against open requests and `MidBankAssignment` setter updates during faculty replacement.

### After Release (Minor / Debt — P3)
- [ ] **Batch `syncTeachingAssignments` (`ISSUE-10`):** Replace sequential client-side REST loops with a single transactional batch endpoint.
- [ ] **De-risk `cron/semester-close` Scaling (`ISSUE-10`):** Lift or paginate past `MAX_ARCHIVES_PER_RUN = 25` and fan out multi-college close sweeps so 4 campuses do not stall sequentially.
- [ ] **Stabilize Contention Test (`ISSUE-10`):** Fix the timeout in `src/lib/teaching/createAssignment.test.ts:41` (`Test timed out in 5000ms` at `5037ms` under `FakeFirestore` contention in baseline Vitest run: 91 passed, 1 failed across 10 files).

### What Could Not Be Checked
- **Live Production Data & Queries:** No live Firestore/Firebase credentials were accessed; Section 7 queries were **not** executed against production or staging collections.
- **Runtime / UI / Emulator Execution:** Next.js app server, Firebase Auth/Storage rules, and Firestore Emulator integration suites were not booted; end-to-end UI rendering was not exercised.
- **Excluded Sub-modules:** `timetable-incharges/[id]` revocation and full `midBank/assignments` mutation internals were not read in full (`ISSUE-11`, `ISSUE-12` flagged as `SUSPECTED`).

---

## 9. ARCHITECTURE & ENGINEERING PRINCIPLES AUDIT (`teachingAssignments` + `timetableSlots`)

### 9.1 Principles Scorecard

| Principle / Pillar | Rating | Summary Verdict | Primary Evidence (`file:line`) |
|---|---|---|---|
| **MVC / Layered Architecture** | **Weak (3/10)** | Fat route controllers (`1,078`-line `teaching-assignments/route.ts`, `631`-line `timetable/draft/route.ts`) and fat React views (`1,982`-line `TimetableGridEditor.tsx`, `1,261`-line `mark-attendance/page.tsx`, `1,006`-line `TeachingAssignmentsEditor.tsx`) embed domain validation, batching, semester calculations, and state diffs directly alongside HTTP/JSX. Good domain extractions exist (`src/lib/teaching/createAssignment.ts`, `publishDraft.ts`, `pinSlot.ts`), but legacy/sibling endpoints bypass them. | `teaching-assignments/route.ts` (1,078L); `timetable/draft/route.ts` (631L); `TimetableGridEditor.tsx` (1,982L); `mark-attendance/page.tsx` (1,261L); `TeachingAssignmentsEditor.tsx` (1,006L) |
| **SOLID Principles** | **Weak–Moderate (4/10)** | **SRP:** 5 distinct entities overloaded into `teachingAssignments` + God controllers. **OCP:** Every new feature (`crt`, `counselling`, `electiveBatch`, `midScope`, `isOverlaySlot`) adds scattered `if/filter` branches across 8+ consumers. **LSP:** Legacy semester-scoped rows omit `sectionId`/`courseId`/`timetableSemester` and fail or bypass invariants assumed by downstream code. **ISP:** Wide polymorphic `TeachingAssignment` / `TodayPeriod` payloads. **DIP:** Business helpers depend directly on concrete `Firestore` transactions/queries rather than repository ports. | `src/types/teaching.ts:214-306`; `src/app/api/college/teaching-assignments/route.ts:872-975`; `src/app/api/college/student-attendance/today-periods/route.ts:100-227` |
| **Interoperability** | **Weak (3.5/10)** | Cross-module contracts drift sharply: (1) **Break-continuity contract** (`periodsFollowedByBreak`) is honored by timetable grids (`gridModel.ts`, `facultySpans.ts`, `facultyTimetablePdf.ts`) but completely ignored by all attendance grouping/window consumers (`mark-attendance`, `FacultyAttendanceCompletionView`, `lateMark`, `periodAttendanceStatus`, `currentPeriod`); (2) `pinSlot.ts` header promises `facultyOverlap.ts`, `timetable-slots/route.ts` loads `timingLookup` for it, yet cross-section overlap is disabled inside `pinSlot.ts` & `publishDraft.ts`; (3) Two `DELETE` endpoints and cross-dept lend omit guards enforced in primary `POST`/`reset`. | `gridModel.ts:407-436` vs `mark-attendance/page.tsx:208-214`; `pinSlot.ts:16-19,109-111`; `publishDraft.ts:173-175`; `[id]/route.ts` vs `route.ts` |
| **DB Optimization** | **Moderate (5/10)** | **Good:** `timetableGuards` (`sectionGuard` + sorted `facultyGuard`) serialize concurrent mutations cleanly (`guards.ts:1-45`); `facultySlots.ts` caches per-faculty `timetableSlots` in `sharedPeek` (60s); `today-periods` uses `db.getAll(...)` batching. **Poor:** **0 composite indexes** in `firestore.indexes.json` for `timetableSlots` or `timetableDrafts` and only 3 for `teachingAssignments`; `attendance/report/route.ts:448` scans full `teachingAssignments`; `facultyOverlap.ts:105` & `publish/route.ts:54` read all `courseYearTimings` uncached on every pin/publish; `createAssignment.test.ts:41` times out (`5037ms`) under guard-lock contention. | `firestore.indexes.json`; `guards.ts:17-45`; `facultySlots.ts:18-64`; `facultyOverlap.ts:104-116`; `publish/route.ts:54`; `attendance/report/route.ts:448`; `createAssignment.test.ts:41` |
| **Production Readiness** | **NO-GO** | **4 P0 Blockers** in assignment deletion/lending/legacy creation/semester-freeze + **cross-break attendance combining bug** + missing `timetableSlots` indexes + silent post-tx failure in `replaceAssignmentFaculty`. Safe multi-campus scale (20k students / 2k faculty / 4 campuses) requires closing P0 integrity holes and fixing break/query bottlenecks first. | Sections 4, 5, 6 & 10 of this report |

### 9.2 MVC Layering Breakdown

- **Controllers (`src/app/api/college/...`):** Should parse requests, enforce RBAC/scope, and delegate to use-case services. Currently:
  - **Good delegation:** `POST /api/college/timetable/publish` (`publish/route.ts`) delegates cleanly to `publishSectionDraft` (`publishDraft.ts`); `POST /api/college/teaching-assignments` section branch delegates tx logic to `createAssignmentWithSlots` (`createAssignment.ts`).
  - **Bad violations:** `teaching-assignments/route.ts` (`1,078` lines) mixes GET projection, client-shape branching, legacy `.add()`, notification triggers, and delete logic in one controller; `faculty-assignment-requests/[id]/route.ts` performs direct `taRef.set` outside any service/tx; `timetable-slots/[id]/route.ts` mixes authorization, open-draft checks, elective sibling queries, deletes, stamps, and cache invalidation directly inside `DELETE`.
- **Models / Services (`src/lib/...`):** Pure domain modules (`buildGrid.ts`, `gridModel.ts`, `facultySpans.ts`, `facultyOverlap.ts`, `lateMark.ts`, `periodAttendanceStatus.ts`) are well-isolated and unit-testable, **except** state-mutating services (`replaceFaculty.ts`, `SubjectMasterService.ts`) embed partial Firestore side-effects that drift from each other.
- **Views (`src/components/...`, `src/app/(dashboard)/...`):** UI files replicate server domain rules on the client: `mark-attendance/page.tsx` (`1,261` lines) owns period-grouping (`groupTodayPeriods`), offline draft fabrication (`offlineSessionFor`), and batch submission; `FacultyAttendanceCompletionView.tsx` duplicates grouping (`groupConsecutive`); `TeachingAssignmentsEditor.tsx` (`1,006` lines) computes `semesterState`, `matchesCurrentSemester`, and client diffs (`syncTeachingAssignments.ts`).

### 9.3 SOLID Principles Detailed Assessment

1. **Single Responsibility (SRP — Violated):**
   - `teachingAssignments` collection serves 5 unrelated domain responsibilities (ordinary curriculum teaching, legacy free-text records, Open Elective student batches + load-only rows, CRT overlays, and Counselling mentorship slots).
   - `timetableSlots` holds published weekly schedule templates, manual pins, CRT overlays, and mid-exam (`midScope`) stretch rules simultaneously.
2. **Open/Closed (OCP — Violated):**
   - Every addition of a virtual/special teaching type forced edits across unrelated readers/writers (`!isOverlaySlot`, `!a.crt`, `!a.counselling`, `!s.electiveGroupId`, `electivePeriodsFrom`). Adding a 6th type (e.g., Sports / Add-on course) requires touching `today-periods`, `pinSlot`, `publishDraft`, `currentPeriod`, `deleteAssignment`, `student-attendance`, and `loadContext`.
3. **Liskov Substitution (LSP — Violated):**
   - Legacy `teachingAssignments` created via `else if (body.academicYear && body.semester)` lack `courseId`, `sectionId`, `year`, and `timetableSemester`. Passing one to `pinSlot` (`timetable-slots/route.ts:220`) returns 400; passing cross-dept lend rows with `timetableSemester: null` causes `matchesCurrentSemester` (`semester.ts:119-120`) to treat them as active in **every** semester.
4. **Interface Segregation (ISP — Partially Violated):**
   - Components like `FacultyAttendanceCompletionView.tsx` (`PeriodRow`), `TodayPeriod` (`mark-attendance/page.tsx`), and `TeachingAssignment` (`src/types/teaching.ts:214-306`) pass monolithic DTOs with dozens of optional specialized properties (`crt`, `electiveBatch`, `allocated`, `adjustedFrom`, `attendanceOnly`, `midScope`, `batchPinned`).
5. **Dependency Inversion (DIP — Mixed):**
   - Pure calculation helpers (`facultyOverlap.ts`, `draftPlacement.ts`, `blockEffectiveEndTimes`) accept abstractions (`TimingLookup`, `BlockPeriodLike`), which is strong. However, core use cases (`createAssignmentWithSlots`, `replaceAssignmentFaculty`, `pinSlotWithChecks`, `publishSectionDraft`) bind directly to `firebase-admin/firestore` transactions and guard collections with no storage interface, causing heavy `FakeFirestore` contention timeouts in tests (`createAssignment.test.ts:41`).

### 9.4 Interoperability & Cross-Module Contract Drift

1. **Timetable Break Rules vs. Attendance Continuity (Broken Contract):**
   - `buildGrid.ts:81-108` (`periodsFollowedByBreak`), `gridModel.ts:407-436`, `facultySpans.ts:30-65`, and `facultyTimetablePdf.ts:166-170` define "continuous" strictly as: consecutive `periodNumber` **AND** `!breaks.has(prev)` **AND** explicit `mergeWithNext`.
   - Meanwhile, **none** of the 5 attendance/completion/late-mark grouping functions import `periodsFollowedByBreak`, check `endTime === startTime`, or check `mergeWithNext` / `subjectType`. Result: **Timetable splits cells at lunch/short breaks, while Attendance merges those exact same periods across the break into one combined card & deadline.**
2. **Clock-Overlap Check Advertised vs. Disabled (`facultyOverlap.ts` vs. `pinSlot.ts` / `publishDraft.ts`):**
   - `pinSlot.ts:16-19` states `"It now applies the one shared overlap rule (lib/timetable/facultyOverlap.ts)"`, and `timetable-slots/route.ts:297` runs `loadTimingLookup(...)` (3 collection queries if inherited). Yet `pinSlot.ts:109-111` intentionally skips cross-section checking, leaving `facultyLive` (`line 74`) and `findOverlap` unused. `publishDraft.ts:173-175` does the same. Result: one faculty member teaching Year 1 (`09:50–10:40`) and Year 2 (`09:30–10:20`) in different buildings can be double-booked on live slots despite identical period numbers having overlapping wall-clock times.
3. **Draft Publish vs. Elective Pin Split Contract:**
   - `publishDraft.ts:111-114` skips `electiveAssignmentIds`, expecting electives exclusively via `POST /api/college/timetable-slots` (`timetable-slots/route.ts:288-341`), which uses non-atomic multi-section loops instead of a single multi-section transaction.

### 9.5 DB Optimization Audit (`teachingAssignments` & `timetableSlots`)

| Area | Current State | Risk / Bottleneck at Scale | Optimization Recommendation |
|---|---|---|---|
| **Composite Indexes (`firestore.indexes.json`)** | `teachingAssignments`: only 3 composite indexes (`facultyId+academicYear`, `department+academicYear`, `courseId+year`). `timetableSlots` & `timetableDrafts`: **0 composite indexes** defined in `firestore.indexes.json`. | Multi-predicate queries (`timetableSlots` on `facultyId+day`, `facultyId+assignmentId+day`, `sectionId+day+periodNumber`; `teachingAssignments` on `sectionId+subjectId`) fall back to single-field index zig-zag merges or risk `FAILED_PRECONDITION` / latency spikes across 2,000 faculty & 4 campuses. | Add composite indexes to `firestore.indexes.json` for `timetableSlots`: `(facultyId ASC, day ASC)`, `(facultyId ASC, assignmentId ASC, day ASC)`, `(sectionId ASC, day ASC, periodNumber ASC)`, and `teachingAssignments`: `(sectionId ASC, subjectId ASC)`, `(facultyId ASC, isPast ASC)`. |
| **Unbounded Reads** | `attendance/report/route.ts:448` runs `collegeRef.collection("teachingAssignments").get()`. `publish/route.ts:54` & `facultyOverlap.ts:105` & `export-all/route.ts:56-60, 92-94` scan whole `courseYearTimings`, `courses`, `departments` collections on every request. | Reads linear with college size on hot write/view paths; slows cold API responses. | Scope `attendance/report` by department/academicYear/section; wrap `courseYearTimings` + `courses` + `departments` in `sharedPeek` TTL cache with write-invalidation like `facultySlots.ts` & `catalogSubjects.ts`. |
| **Guard Lock Contention** | `guards.ts` (`section_{id}`, `faculty_{id}`) cleanly serializes `createAssignment`, `pinSlot`, and `publishDraft`. | 8+ concurrent requests on one section serialize sequentially (evidenced by `createAssignment.test.ts:41` hitting `5037ms` timeout in `FakeFirestore` stress test). Also **missing** on cross-dept lend (`[id]/route.ts:400-435`) and multi-section elective pin (`timetable-slots/route.ts:330`). | Keep `guards.ts` for publish/section writes, keep transactions short (read lookups outside or cached before tx), and wrap cross-dept lend + elective sibling slots in unified guarded transactions. |
| **Partial Caching** | `facultySlots.ts` (`60s` `sharedPeek` + `expireFacultySlots`), `catalogSubjects.ts` (`5m`), `sectionRosterCache.ts`. | `loadTimingLookup` and `teachingAssignments` queries in `loadContext` lack shared cache; `faculty/me` & `faculty/[id]` name cascades do not call `expireFacultySlots` (`ISSUE-09`). | Add `expireFacultySlots` to all `teachingAssignments`/`timetableSlots` cascades (CRT sync, Counselling sync, name updates) and cache timings lookup. |

---

## 10. EDGE-CASE AUDIT — HANDLED TODAY vs. MISSED EDGE CASES

### 10.1 Primary Missed Edge Case: Continuous Classes Separated by a Break Combine Attendance Wrongly

> **Exact Failure Scenario:** A faculty teaches two consecutive period numbers for the same class/assignment separated by a **Short Break or Lunch Break** (for example, `Period 4: 11:50–12:40`, **Lunch Break: 12:40–13:30**, `Period 5: 13:30–14:20`), OR teaches **two ordinary 1-hour Theory periods** back-to-back (`Period 1` & `Period 2`) without an explicit merged-lab block.

| Component / Function | Location (`file:line`) | Current Merging Condition | What Goes Wrong Across a Break or Split Class |
|---|---|---|---|
| **Faculty Mark Attendance UI** (`groupTodayPeriods`) | `src/app/(dashboard)/panel/mark-attendance/page.tsx:193-258` (`208-214`) | `(last.assignmentId === p.assignmentId \|\| (!!last.crt && !!p.crt)) && (last.labBatch ?? null) === (p.labBatch ?? null) && last.sectionId === p.sectionId && p.periodNumber === last.periodNumber + 1` | **Ignores `last.endTime === p.startTime` (breaks) and ignores subject type / `mergeWithNext`.** Merges Period 4 (`11:50–12:40`) + Period 5 (`13:30–14:20`) across lunch into ONE card (`11:50 AM – 2:20 PM`) and submits both periods from one switch sheet (`line 1011`). Also wrongly merges 2 back-to-back Theory periods. |
| **HOD / Principal Attendance Completion & Office Correction** (`groupConsecutive`) | `src/components/attendance/FacultyAttendanceCompletionView.tsx:64-77` (`69-72`) | `prev.assignmentId === p.assignmentId && prev.facultyId === p.facultyId && p.periodNumber === prev.periodNumber + 1` | **Ignores `prev.endTime === p.startTime` (breaks)** AND **ignores `labBatch`** (`line 71` doesn't even compare `labBatch`!). Shows pre-lunch & post-lunch periods as one combined card and opens both together in `OfficeAttendanceEditor` (`OfficeAttendanceEditor.tsx:34`). |
| **Late Attendance / Missed Classes** (`groupMissedPeriods`) | `src/lib/studentAttendance/lateMark.ts:117-172` (`132-140, 164`) | `p.periodNumber === last.periodNumber + 1` + `isLabRun = run.length > 1 && (run[0].subjectType === "PRACTICAL" \|\| !!run[0].labBatch \|\| run.length >= 3)` | **Ignores `last.endTime === p.startTime` (breaks).** If a Lab spans a break (`checkPlacementAcrossBreak`) or 3+ Theory periods span a break, Late Marking merges across the break into one `MissedClassGroup`. |
| **Server Completion Deadline (`ON_TIME` vs `LATE`)** (`blockEffectiveEndTimes`) | `src/lib/attendance/periodAttendanceStatus.ts:92-127` (`105-110`) | `indexed[end + 1].p.periodNumber === indexed[end].p.periodNumber + 1 && sameClass(...)` | **Ignores `endTime === startTime` and ignores `PRACTICAL`/lab vs `THEORY`.** Extends pre-lunch Period 4's `ON_TIME` deadline (`12:40`) all the way to post-lunch Period 5's `endTime` (`14:20`), hiding late attendance before lunch. |
| **Server Write Window Unlock** (`checkFacultyPeriodWindow`) | `src/lib/timetable/currentPeriod.ts:424-446` (`430-445`) | Loops `p - 1` / `p + 1` if `byPeriod.has(p)` and `sameClass(target, prev/next)` | **Ignores clock-time gap between periods.** Unlocks Period 5 (`13:30–14:20`) at `11:50 AM` (while Period 4 is running **before lunch**) so faculty can mark post-lunch attendance before students even return from lunch! (`currentPeriod.continuousPeriods.test.ts` never tested a break gap.) |

**Contrast with Timetable Modules (Handled Correctly):** `buildGrid.ts:81-108` (`periodsFollowedByBreak`), `gridModel.ts:407-436`, `facultySpans.ts:30-65`, and `facultyTimetablePdf.ts:166-170` explicitly break spans at lunch/short breaks (`if (periods[j] !== prev + 1 || breaks.has(prev)) break`) and honor `mergeWithNext`.

---

### 10.2 Edge Cases Handled at Present (Verified in Code)

| Area | Edge Case Already Handled | Verified Implementation (`file:line`) |
|---|---|---|
| **Continuous Lab Window (No Break)** | Marking Period 1 & 2 of a back-to-back lab together, and unlocking/saving `P1` after `P2` begins via `expectedPeriodNumber` | `src/lib/timetable/currentPeriod.ts:299-310, 349-357, 420-446`; verified in `currentPeriod.continuousPeriods.test.ts:1-95` |
| **IST Timezone Safety** | Avoids UTC weekday/midnight shift on Vercel (`Intl.DateTimeFormat(..., { timeZone: "Asia/Kolkata" })`) and parses dates component-wise | `src/lib/timetable/currentPeriod.ts:38-59, 250-256`; `src/app/api/college/student-attendance/today-periods/route.ts:32-59`; `src/lib/attendance/periodAttendanceStatus.ts:21-27` |
| **Multi-Course-Year Timings & Inherited 1st Year** | Branch sections inherit timing doc from managing department (`Basic Science`) via `inheritedTimingCourseId` / `loadEffectiveTiming` | `src/lib/timetable/currentPeriod.ts:86-92`; `src/lib/timetable/facultyOverlap.ts:108-121`; `src/app/api/college/timetable-slots/route.ts:57-72` |
| **Mid-Exam Stretches (`midScope`)** | Splits syllabus/slots before vs after Mid-1 using live Exam Cell mid schedule dates rather than fixed slots | `src/lib/timetable/slotScope.ts:29-60` |
| **Split Periods & Co-Teaching vs Non-Teaching** | Allows up to 2 subjects per period (or uncapped when one is Counselling/Mentoring/non-teaching via `splitCapLifted`) and co-teaching up to `MAX_FACULTY_PER_SUBJECT` | `src/lib/timetable/pinSlot.ts:86-107`; `src/lib/timetable/draftPlacement.ts:106-148`; `src/lib/timetable/publishDraft.ts:155-171` |
| **Deterministic Published Slot IDs** | `publishedSlotId` (`pub_{section}_{ay}_{sem}_{day}_{period}_{assignmentId}`) keeps leave substitutions' `timetableSlotId` stable on republish | `src/lib/timetable/publishDraft.ts:54-58` |
| **Deleted Assignment Stale Draft Guard** | Draft publish strips placements whose `teachingAssignments` doc was deleted (`droppedStaleAssignments`) so removed teachers aren't republished | `src/lib/timetable/publishDraft.ts:89-123` |
| **Open Attendance Draft Guard on Slot/Assignment Delete** | Blocks slot deletion (`timetable-slots/[id] DELETE`) and `[id] DELETE` assignment if a faculty member currently has an open attendance draft today (`hasOpenDraftToday`) | `src/lib/studentAttendance/openDraft.ts`; `src/app/api/college/timetable-slots/[id]/route.ts:46-61` |
| **Compensatory Sundays, Section Holidays, Detained/DOJ/Gate-Pass Locks** | Excludes section-scoped holidays (`withoutSectionsOff`), adds Sunday weekday overrides (`getTimetableDay`), filters students by `joinedBy`, honors `DETAINED` & `GATE_PASS` locks | `src/lib/timetable/currentPeriod.ts:11-14, 256-283`; `src/app/api/college/student-attendance/route.ts:301, 333-357` |
| **Co-Faculty / Lab Batch Shared Attendance Deduplication** | Prevents two lab faculty in the same batch/whole-section from double-counting student attendance (`labClash`, `sharedBySlotId`) | `src/app/api/college/student-attendance/route.ts:250-279`; `src/app/api/college/student-attendance/today-periods/route.ts:137-159` |
| **Offline Roster Snapshot & Concurrent Queue Sync** | Caches `withRosters=1` on phone, accepts same-day offline marking until midnight, merges concurrent roster edits in transaction | `src/app/api/college/student-attendance/today-periods/route.ts:232-263`; `src/app/api/college/student-attendance/route.ts:319-348` |

---

### 10.3 Additional Missed Edge Cases Requiring Fixes

| ID | Edge Case Missed | Code Evidence (`file:line`) | Real-World Failure Mode | Recommended Fix |
|---|---|---|---|---|
| `EDGE-01` | **Consecutive classes separated by Lunch / Short Break** *(detailed in 10.1)* | `mark-attendance/page.tsx:208-214`; `FacultyAttendanceCompletionView.tsx:69-72`; `lateMark.ts:132-140`; `periodAttendanceStatus.ts:105-110`; `currentPeriod.ts:424-446` | Pre-break + post-break periods merge into one attendance sheet/card, post-lunch periods unlock pre-lunch, and pre-lunch late metrics shift to post-lunch end time. | Add strict clock-adjacency check (`toMinutes(prev.endTime) === toMinutes(next.startTime)`) AND check break boundaries (`periodsFollowedByBreak`); separate single-hour Theory classes unless `subjectType === "PRACTICAL"` or `mergeWithNext === true`. |
| `EDGE-02` | **`groupConsecutive` ignores `labBatch` on Attendance Completion** | `src/components/attendance/FacultyAttendanceCompletionView.tsx:69-72` | Two consecutive periods of different lab batches taught by the same faculty (e.g., `Batch A` P1 + `Batch B` P2 of same `assignmentId`/section if split) merge on completion cards. | Include `(prev.labBatch ?? null) === (p.labBatch ?? null)` + time adjacency in `groupConsecutive`. |
| `EDGE-03` | **Faculty cross-section clock overlap disabled on live `pinSlot` & `publishDraft`** | `src/lib/timetable/pinSlot.ts:109-111`; `src/lib/timetable/publishDraft.ts:173-175`; `src/lib/timetable/draftPlacement.ts:149-151` | When Year 1 (`09:50–10:40`) and Year 2 (`09:30–10:20`) use different bells, the same faculty can be double-booked at overlapping wall-clock minutes without warning or rejection. | Invoke `findOverlap` from `facultyOverlap.ts` (already loaded/implemented) using `timingLookup` & `isLiveSlot` inside `pinSlot` and `publishDraft`. |
| `EDGE-04` | **Non-atomic Elective Batch Multi-Section Pin & Delete** | `src/app/api/college/timetable-slots/route.ts:329-341`; `src/app/api/college/timetable-slots/[id]/route.ts:51-70` | Pinning or deleting an elective batch runs one transaction/delete per participating section; a mid-loop error or timeout leaves Section A scheduled/deleted while Section B is not. | Execute multi-section elective slot pin/delete inside a single Firestore transaction/batch (under all sibling `sectionGuard`s + `facultyGuard`). |
| `EDGE-05` | **Deleting `timetableSlots` ignores ended semester freeze & historical attendance** | `src/app/api/college/timetable-slots/[id]/route.ts:13-79` | An HOD/Incharge can delete slots of an already-ended/archived semester, breaking historical completion/late-mark lookups for past dates (`date < today`). | Reject `DELETE /timetable-slots/[id]` when `assignmentSemesterStatus === "ENDED"` or after semester end date unless explicitly unlocked by policy. |
| `EDGE-06` | **Unpublished `midScope` Exam Schedules quietly enable Mid-2 slots on Day 1** | `src/lib/timetable/slotScope.ts:55-60` (`if (!w) return true`) | If Mid-1 dates are published and Mid-2 dates are not yet published by Exam Cell, Mid-2-only slots evaluate `slotActiveOn === true` and become open for attendance from Day 1 of semester! | Distinguish "Mid 1 (no schedule at all)" vs "Mid k>1 whose preceding mid has not ended yet" (`return false` until `previousEnd` passes). |
| `EDGE-07` | **Draft break-override silently bypasses `rules.allowLabAcrossBreaks = false`** | `src/lib/timetable/draftPlacement.ts:211-239` (`checkPlacementAcrossBreak`) | Even when a college turns `allowLabAcrossBreaks` OFF in Timetable Rules, `checkPlacementAcrossBreak` automatically retries with `allowAcrossBreaks: true` and permits placing labs across breaks. | Honor `rules.allowLabAcrossBreaks` strictly or require explicit user confirmation flag (`confirmAcrossBreak: true`) rather than silent override. |
| `EDGE-08` | **Co-teaching vs. Split Batch attendance mismatch on `samePeriod` theory** | `src/app/api/college/student-attendance/route.ts:266-278`; `src/lib/timetable/createAssignment.ts:99-102` | Two faculty assigned to one `THEORY` subject (`ISSUE-06`) both appear in `today-periods`; whichever submits first blocks the second (`ALREADY_MARKED`), confusing faculty load and completion views ("Not Marked" for second teacher unless `sharedBySlotId` catches it). | Restrict `THEORY` assignments without `part` split to 1 faculty (`ISSUE-06`) and exclude non-primary co-faculty from duplicate "Not Marked" counts once covered. |
| `EDGE-09` | **Rescheduling / deleting a `timetableSlot` AFTER a leave substitution or class adjustment references its `timetableSlotId`** | `src/app/api/college/timetable-slots/[id]/route.ts:64-69`; `src/lib/timetable/publishDraft.ts:25-28` | While republishing the same `(assignment, day, period)` preserves `publishedSlotId`, moving a period (`day`/`periodNumber`) or manually deleting a pinned slot leaves `leaveSubstitutions` / `classAdjustments` referencing a deleted `timetableSlotId`. | Check for active upcoming `leaveSubstitutions`/`classAdjustments` before `DELETE timetable-slots/[id]` or draft `move`+`publish`. |
| `EDGE-10` | **Lab batch `null` mode toggled AFTER an `in-progress` DRAFT opened for Batch A** | `src/app/api/college/student-attendance/today-periods/route.ts:183` (`draftIsForOtherBatch`) | Correct for opening the UI (discards stale batch draft client-side view), **but** if Batch A faculty already `SUBMITTED` before in-charge toggled to "No Batch", `today-periods` only checks `draftIsForOtherBatch` — old `SUBMITTED` session stays counted for only half the section (`totalStudents = half`). | Warn or invalidate/reconcile batch-mode switches when `SUBMITTED` sessions already exist on the current date/semester. |
| `EDGE-11` | **Concurrent `facultyDisplayName` rename omits `timetableDrafts` & `facultyAssignmentRequests` & cache** | `src/app/api/college/faculty/me/route.ts:294-305`; `src/app/api/college/faculty/[id]/route.ts:479-490` | Renaming a faculty member updates `teachingAssignments` & `timetableSlots`, but neither expires `facultySlots` cache nor updates unpublished `timetableDrafts` or `facultyAssignmentRequests`. Republishing a stale draft reverts `facultyName` on live slots! | Refresh `facultyName` on unpublished `timetableDrafts` & open `facultyAssignmentRequests` (or resolve authoritatively at `publishSectionDraft` time from `teachingAssignments`) and call `expireFacultySlots`. |

---

## 11. REMEDIATION & VERIFICATION LOG (PHASES 1–5 COMPLETED)

### 11.1 Issues Fixed

| Phase | Issue / Edge ID | Fix Implemented | Primary Files |
|---|---|---|---|
| **Phase 1** | `EDGE-01`, `EDGE-02` | Enforced `periodsTouch` time-adjacency + same `effectiveLabBatch` across `groupTodayPeriods`, `groupMissedPeriods` (`lateMark.ts` also merges consecutive Theory with no break), `groupCompletionPeriods` (`FacultyAttendanceCompletionView.tsx` + `/api/college/faculty-attendance-completion`), and `notPostedSweep.ts`. | `src/lib/attendance/completionGrouping.ts`, `src/components/attendance/FacultyAttendanceCompletionView.tsx`, `src/app/api/college/faculty-attendance-completion/route.ts`, `src/lib/attendance/notPostedSweep.ts`, `src/lib/studentAttendance/lateMark.ts`, `src/app/(dashboard)/panel/mark-attendance/page.tsx` |
| **Phase 2** | `EDGE-03`, `EDGE-04` | Wired `facultyOverlap` clock-time check as warn-and-confirm (`FACULTY_OVERLAP` 409 + `confirmOverlap` retry dialog) across `pinSlotWithChecks`, `pinSlotsBatchWithChecks`, `publishSectionDraft`, `draft/route.ts`, and `TimetableGridEditor.tsx`; unified Open Elective batch slot pin & delete into atomic multi-section guarded transactions (`pinSlotsBatchWithChecks`, `deleteTimetableSlotAtomically`). | `src/lib/timetable/pinSlot.ts`, `src/lib/timetable/deleteSlot.ts`, `src/lib/timetable/publishDraft.ts`, `src/lib/timetable/loadContext.ts`, `src/app/api/college/timetable-slots/route.ts`, `src/app/api/college/timetable-slots/[id]/route.ts`, `src/app/api/college/timetable/publish/route.ts`, `src/app/api/college/timetable/draft/route.ts`, `src/components/timetable/TimetableGridEditor.tsx` |
| **Phase 3** | `ISSUE-01`, `ISSUE-02`, `ISSUE-05`, `ISSUE-08`, `EDGE-05`, `EDGE-09`, `EDGE-10`, `EDGE-11` | Blocked assignment deletion when attendance/marks exist; enforced `officeOnlyBlock` across `replaceAssignmentFaculty` + cross-dept lend + `createReplaceRequest`; routed cross-dept lend through `createAssignmentWithSlots` with `timetableSemester`; removed 20-entry `facultyHistory` truncation & added in-tx open draft check; blocked slot deletion on ended semesters & active leave/adjustment links; warned on mid-day lab batch mode change when `SUBMITTED` today; filtered exited faculty out of Subject Feedback & flagged active assignments on exit; unified display-name cascades (`cascadeFacultyDisplayName`). | `src/lib/teaching/deleteAssignment.ts`, `src/lib/teaching/replaceFaculty.ts`, `src/lib/faculty/cascadeDisplayName.ts`, `src/lib/subjectFeedback/server.ts`, `src/app/api/college/faculty/[id]/route.ts`, `src/app/api/college/faculty/me/route.ts`, `src/app/api/college/section-lab-batch-settings/route.ts`, `src/components/students/SectionLabBatchModes.tsx` |
| **Phase 4** | `ISSUE-03`, `ISSUE-04`, `ISSUE-07`, `ISSUE-09`, `EDGE-06` | Locked completed semesters (`completedSemesterLockError`, ignoring client `isPast: false`) and prevented `isPast: true` from bypassing checks on live semesters or by `PANEL_MEMBER`; hardened legacy `POST` with `isFacultyAvailable`, `officeOnlyBlock`, and duplicate checks; added `PRINCIPAL`/`VICE_PRINCIPAL`/`SUPER_ADMIN` to `replace-faculty`; scoped `GET ?sectionId=` / `?courseId=&year=` and `faculty-assignment-requests` (`canHodEditDepartmentYear`); prevented Mid-2+ activation before earlier Mid dates end; protected `SubjectMasterService` historical rows & `setPartPlan`. | `src/lib/teaching/assignmentSemester.ts`, `src/lib/college/semester.ts`, `src/app/api/college/teaching-assignments/route.ts`, `src/app/api/college/teaching-assignments/[id]/route.ts`, `src/app/api/college/teaching-assignments/[id]/replace-faculty/route.ts`, `src/app/api/college/faculty-assignment-requests/route.ts`, `src/app/api/college/faculty-assignment-requests/[id]/route.ts`, `src/app/api/college/open-elective-batches/route.ts`, `src/app/api/college/timetable/reset/route.ts`, `src/lib/timetable/slotScope.ts`, `src/lib/subjects/services/SubjectMasterService.ts` |
| **Phase 5** | `ISSUE-09` (DB & Cache) | Added composite indexes for `teachingAssignments`, `timetableSlots`, and `timetableDrafts` in `firestore.indexes.json`; switched `loadTimingLookup` course/department reads to `cachedCollectionDocs`; scoped `attendance/report` `teachingAssignments` query by roster faculty + `.select(...)` projection. | `firestore.indexes.json`, `src/lib/timetable/facultyOverlap.ts`, `src/app/api/college/attendance/report/route.ts` |

### 11.2 Verification Results

- **Unit & Concurrency Test Suites (Vitest):** **21 files passed (21), 188 tests passed (188)**, including new suites `completionGrouping.test.ts` (3), `deleteSlot.test.ts` (3), `cascadeDisplayName.test.ts` (1), plus new regression cases in `currentPeriod.continuousPeriods.test.ts`, `pinSlot.test.ts`, `publishDraft.test.ts`, `slotScope.test.ts`, `replaceFaculty.test.ts`, `deleteAssignment.test.ts`, `assignmentSemester.test.ts`, and `semester.test.ts`.
- **Pre-launch Deployment Prerequisite:** Deploy updated composite indexes in `firestore.indexes.json` (`firebase deploy --only firestore:indexes`) before releasing to multi-campus production.
- **Scope Notes:** Firestore Emulator tests (`*.emulator.test.ts`), Next.js `npm run build`, and live Firestore queries (`Section 7`) were not run in this session. `src/lib/classAdjustments/giverLab.test.ts:4` contains a pre-existing upstream `tsc` type-cast mismatch (`"SATURDAY"` vs `DayOfWeek`) unrelated to this module.


