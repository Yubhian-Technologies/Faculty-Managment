# Student Records: Production Readiness Audit (26/12/2026)

**Verdict: CONDITIONAL, about 80% ready.** The identity and import paths are carefully built. Two access and accountability gaps should be closed before the 29/12/2026 pilot. The percentage is a judgement, not a measurement.

Paths below are under `src/` unless they start with `docs/`. `students/` means `app/api/college/students/`.

## Scope

- **Read closely:** student add and list; single-student GET / PATCH / DELETE; login create, bulk create, reset and resolve; bulk delete, bulk move, promote, semester promotion, renumber, roll mapping apply, bulk update apply, final list sync, photo upload; document and upload routes; student self profile; public profile verification; roll, mobile, login and delete libraries; storage rules.
- **Read in part:** Excel import (claim, commit and login stages; row validation only at the start), lifecycle library, Firestore rules.
- **Not read:** distribute, sections routes, student strength, export and hosteller list files, preview routes, the UI screens.
- **Tests run:** `src/lib/students`, student API routes, route guard inventory: 97 files passed, 6 skipped; 1,073 tests passed, 105 skipped (most likely the emulator tests; no emulator was started).
- **Not done:** nothing was reproduced against a running app or live data. Findings come from reading the code.

## 1. Module Architecture & Execution Flow

**Core purpose.** The record of every student: identity (Regd. No, mobile), placement (department, course, year, section), status, personal details, documents, photo and login.

**Flow**

1. **Entry:** API routes under `students/` and `app/api/college/student/me/`.
2. **Guard:** `requireCollegeMember(...roles)`; HOD requests are further limited by department and year.
3. **Validation:** roster field checks, mobile format, course and department rules.
4. **Uniqueness:** Regd. No is claimed in `studentUsernames/{key}` and mobile in `studentMobileKeys/{number}`, each in a transaction, across all colleges. A failed write releases the claim.
5. **Persistence:** `colleges/{c}/students` plus `departmentHistory`; logins in Firebase Auth, `users` and `systemUsers`.
6. **Side effects:** audit log, section count cache, notifications (documents, lifecycle).

**External dependencies:** Firestore, Firebase Auth, Firebase Storage, `sharp` (photos).

## 2. Component & File Breakdown

| File / Component | Responsibility | Inputs / Outputs | State / Side Effects | Readiness |
|---|---|---|---|---|
| `students/route.ts` | List (role scoped, redacted) and add | Filters / rows; new student | Claims, batch, optional login | Ready |
| `students/[id]/route.ts` | Read, edit, move, status, delete | Id and body / result | Claims, Auth sync, audit | **Blocker** (R1, R2) |
| `students/import-excel/route.ts` | Import up to 500 rows | Rows / per-row results | Claims, chunked batch, logins | Ready (long requests, see P1) |
| `students/promote/route.ts` | Year promotion, graduation | Ids and target / counts | Chunked batch, disables logins | Needs Work |
| `students/renumber/route.ts` | Many Regd. No changes at once | Changes / counts | Two separate batches | Needs Work |
| `students/bulk-move`, `semester-promotion` | Move or promote a set | Ids / moved, skipped | One batch, audit | Ready |
| `students/bulk-update/apply`, `hosteller-sync` | Field updates from a file | Rows / results | One transaction per student, backup row | Ready |
| `students/map-roll-numbers/apply` | Set Regd. Nos by mobile | Rows / results | One student at a time | Ready (see P1) |
| `students/bulk-delete/route.ts` | Permanent delete, up to 400 | Ids / deleted, failed | Auth then Firestore, audit | Ready (see S3) |
| Login routes and `lib/students/provisionLogin.ts` | Create, reset, keep in step | Password / login email | Auth with compensation | Ready |
| Document and upload routes | Student documents | File / URL | Storage, metadata doc | Needs Work (S2, S4) |
| `student/me/*` | Student's own view and edit | Session only | Allow-listed fields | Ready |

**What is done well:** global uniqueness is enforced atomically; login creation and renames undo themselves on failure; bulk update keeps a backup of old values; the student's own routes never accept a student id; list responses strip Aadhaar, bank and caste fields for HOD, faculty and Library; public student login lookup is rate limited and does not reveal which Regd. Nos exist; Firestore rules block browser writes to students.

## 3. SPOFs & Reliability Risks

| Failure Scenario | File & Line | Impact | Severity | Concrete Fix |
|---|---|---|---|---|
| R1. Faculty in charge of a section deletes a student. The single delete writes **no audit entry** for any role. | `students/[id]/route.ts:912-950` | A record and login disappear permanently with no trace of who did it | **Critical** | Write a `STUDENT_DELETED` audit entry with name and Regd. No. Remove `PANEL_MEMBER` from DELETE unless that is intended |
| R2. Renumber commits the retirement of old numbers and clears released students first, then claims the new numbers. A claim failure or timeout in between is not undone. | `students/renumber/route.ts:109-124` | Students left with a retired number that another student can claim; released students left blank | High | Claim all new numbers before retiring anything; release the claims on failure |
| R3. Promotion of more than 250 students spans two batches. | `students/promote/route.ts:254` | Half a cohort promoted if the second batch fails; no audit entry written | Medium | Cap at 250 per call, or report failed chunks as the import does |
| R4. The Edit form sends every field and the save has no version check. | `students/[id]/route.ts:330-600` | A form opened earlier overwrites a newer change by the student or a bulk update | Medium | Write only fields the user changed, or compare `updatedAt` and return 409 |
| R5. HOD delete checks scope without the course (`catalogId`), unlike read and edit. | `students/[id]/route.ts:937` | An HOD with more than one course may be wrongly refused or allowed | Medium | Pass `catalogIdForStudent` as GET and PATCH do |

## 4. Performance & Scalability Bottlenecks

| Bottleneck Type | Location | Behaviour Under High Load | Optimisation Strategy |
|---|---|---|---|
| P1. Long sequential requests with no `maxDuration` | `bulk-create-login/route.ts:67` (400 logins one by one), `map-roll-numbers/apply/route.ts:56`, import logins (5 at a time) | The request can exceed the host's time limit; the Office sees an error and no result list although part was done | Send in smaller chunks from the page, set `maxDuration`, create logins with limited parallelism |
| Whole-year and whole-department reads | `final-list-sync/route.ts`, the unpaginated list in `students/route.ts` | Read cost grows with college size on every call | Use the paged shape everywhere it is possible |
| Per-row duplicate checks | `students/route.ts` POST (unassigned add) | Reads all same-name branch and year students per add | Query by name as well |

Load was not tested. Student sign-in and self views were not measured here; `docs/audits/api-production-readiness-2026-12-26.md` has read-cost figures.

## 5. Security & Compliance Gaps

| Vulnerability / Gap | Location | Exploit Scenario | Remediation |
|---|---|---|---|
| S1. **Any faculty member can read any student's full record** (IDOR). HOD is scope checked; `PANEL_MEMBER` is not. | `students/[id]/route.ts:142-171` | A faculty login calls `GET /api/college/students/{id}` for a student they do not teach and receives Aadhaar, bank, caste and address fields that the list deliberately hides from them | **Critical.** Require the section-in-charge check used by PATCH and DELETE, and apply `projectStudentForRole` |
| S2. Document files are reached by a permanent token URL; deleting a document removes only its Firestore entry. | `students/[id]/documents/[docId]/route.ts:18`, `app/api/upload/student-document/route.ts` | Anyone who has the link keeps access after the document is deleted | High. Delete the Storage file too; consider short-lived signed URLs |
| S3. Deleting a student leaves their documents and photo behind. | `lib/students/deleteStudent.ts` | Personal data of a deleted student stays stored and reachable | High. Delete `studentDocuments` entries and their files, and the photo, or state a retention rule |
| S4. Document delete writes no audit entry; staff document create accepts any `fileUrl`. | `students/[id]/documents/route.ts:48`, `[docId]/route.ts` | A certificate is removed untraceably, or an outside link is attached as a student document | Medium. Audit the delete; accept only this bucket's `student-documents/{id}/` URLs, as the student route already does |
| S5. Bulk login creation can set one password for every selected student. | `students/bulk-create-login/route.ts` | A student who knows the shared password signs in as a classmate, using their Regd. No | Medium. Force a change at first sign-in for shared passwords (the hold already exists: `mustChangePassword`) |

Input sanitisation and secret exposure: no problem seen in the files read. Passwords are not stored or logged.

## 6. Production Readiness Scorecard & Sign-Off

**Overall status: CONDITIONAL.**

**Top 3 blockers**

1. S1: faculty can read any student's full record.
2. R1: permanent single delete with no audit entry, open to faculty.
3. S2 and S3: documents and photos outlive deletion.

**Missing observability and safeguards**

- Errors go to `console.error` only; I saw no alerting in these routes.
- No audit entry for single delete or document delete.
- The test files in `students/` include none aimed at renumber, documents, or who may read a single student.
- Firestore backup and restore for deleted students: not checkable from the code. Confirm it before the pilot.
