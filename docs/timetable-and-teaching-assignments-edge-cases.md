# Timetable & Teaching Assignments — Complete Handled Edge Cases Guide

This document lists **every edge case currently handled** by the **Teaching Assignments** and **Timetable** modules in the FMS codebase (`branch: susmitha`), explained in clear, practical terms with real examples and exact code/test references.

---

## Part A: Teaching Assignments Edge Cases

### 1. Active Semester vs Past History Scoping
- **What happens:** Colleges run multiple semesters (`Odd`, `Even`) across academic years, and some subjects are saved as past records (`isPast`) or older untagged rows.
- **How it is handled:**
  - **Active list (`assignmentSemester.test.ts`):** Only assignments matching the currently running semester are treated as active. As soon as `Semester End` passes, the old semester's assignments automatically move to history and the next semester starts clean.
  - **Teaching Load calculation:** Follows `Class-Work End` instead of `Semester End` — teaching load is measured against the active semester until `Class-Work End`, and then switches to planning for the upcoming semester.
  - **Deleted/Replaced semesters:** If an old semester was removed from settings and replaced with next year's dates, old assignments are automatically classified as history rather than showing up as active.
  - **Explicit past records (`isPast: true`):** Treated purely as historical records — they skip duplicate/limit checks and never auto-create timetable slots.
  - **Untagged legacy records:** Very old assignments created before semester stamping existed still appear as active instead of silently disappearing.
- **Example:** Odd Sem ends on Dec 20 and Even Sem begins Jan 2. On Dec 21, Odd Sem allocations move out of the current active allocations without deleting historical data.

---

### 2. Department, Sub-Department & Shared First-Year Ownership
- **What happens:** Colleges can have parent departments (e.g., `ECE`, `Basic Science`), sub-departments (`VLSI`, `BS Physics`), and shared 1st-year branches where Basic Science manages first-year sections of `CSE` or `IT`.
- **How it is handled (`assignmentView.test.ts`):**
  - **Sub-department view:** Picking a sub-department returns its own classes *plus* all branches it manages.
  - **Sectionless parent department:** If a parent department (e.g., `Basic Science`) has no sections directly under itself, viewing it automatically rolls up all its sub-departments and their managed branches.
  - **Parent department with its own sections:** If a parent department *does* have its own sections (e.g., `ECE` owns `ECE-A`, while sub-department `VLSI` owns `VLSI-A`), `ECE` stays strictly separate and does **not** swallow `VLSI`.
  - **Branch-managed subjects:** When a subject is mapped to a managing department (`Basic Science`), it automatically covers first-year sections of the branches it manages (`CSE-A`, `IT-A`), without leaking into 2nd/3rd/4th years of `CSE` or `IT`.
  - **Empty/unloaded filters:** Empty selections or unknown department names never crash, and changing a filter never mutates the underlying assignment list.
- **Example:** Basic Science HOD assigns Engineering Physics to `I-CSE-A` and `I-IT-A` cleanly under shared 1st-year management, while `ECE` HOD only manages `ECE` and not `VLSI` if both run their own sections.

---

### 3. Concurrent Creation, Double-Click & Cap Protection
- **What happens:** Two HODs click "Add" at the same moment, a user double-clicks "Add", or two subjects race for the same timetable cell during allocation.
- **How it is handled (`createAssignment.test.ts`, `guards.concurrency.test.ts`, `facultyCap.ts`):**
  - **Transaction guards (`timetableGuards`):** Section and faculty writes are serialized inside a Firestore transaction.
  - **Same faculty double-click:** Clicking "Add" twice rapidly creates exactly **one** assignment (never duplicates).
  - **Faculty cap (`MAX_FACULTY_PER_SUBJECT = 6`):** If 8 concurrent requests try to add faculty to the same subject in one section, exactly 6 succeed and the remaining 2 are rejected cleanly.
  - **Two subjects racing for one section cell:** Exactly one wins; the losing request rolls back completely leaving **zero** orphan assignments or timetable slots.
  - **Atomic rollback:** If any write fails mid-transaction, neither the assignment nor its timetable slots remain partially saved.
- **Example:** Two staff members try to assign different subjects directly into `MON P2` at the same millisecond; only one succeeds, and the database stays clean.

---

### 4. Multi-Faculty Co-Teaching & Cross-Semester Subject Reuse
- **What happens:** Labs (and shared classes) need multiple faculty on the same subject, or the same subject is taught again in a later semester.
- **How it is handled (`createAssignment.test.ts`):**
  - **Multiple faculty per subject:** Up to `6` faculty can be assigned to the same subject in a section (e.g., Lab Batch 1, Batch 2, Batch 3).
  - **Split periods vs duplicate cell in one request:** An explicit split cell between two labs is allowed, while repeating the exact same cell twice inside a single creation request is rejected.
  - **Cross-semester reuse:** Assigning the same subject to the same section in a *different* semester is never falsely blocked as a duplicate.
- **Example:** Prof. A and Prof. B both hold assignments for `Python Lab` in `II-CSE-A` (Semester 3), and Prof. A can also hold `Project Work` in Semester 7 without conflict.

---

### 5. Safe Deletion, Idempotency & Cross-Department Request Reopening
- **What happens:** An HOD deletes an assignment, double-clicks Delete, deletes while another user is staging a slot in that section, or deletes an assignment created from a cross-department lending request.
- **How it is handled (`deleteAssignment.test.ts`, `requestAllocations.test.ts`):**
  - **Scoped slot removal:** Deletes the assignment and **only** the timetable slots tied to that assignment ID (leaving other subjects' slots untouched).
  - **Idempotent double-delete:** Deleting an already-deleted assignment returns `null` cleanly instead of throwing a 500 error.
  - **Delete vs concurrent slot creation:** Shared `sectionGuard` prevents a newly staged slot for that section from surviving as an orphan while the assignment is deleted.
  - **Rollback safety:** If the delete transaction fails, neither the assignment nor its slots are deleted.
  - **Cross-department lending reopening (`reopenAllocatedRequests`):** If the deleted assignment came from an approved cross-department faculty lending request, that request is automatically reopened so the HOD can allocate a different teacher. Supports both older flat single-faculty requests and newer multi-faculty `allocations` arrays.
  - **Attendance & marks safety check (`deleteAssignment.ts`):** Queries `studentAttendance` and `marksBatches` in chunks before deletion checks.
- **Example:** CSE borrowed Prof. Rao from Mathematics; CSE removes Prof. Rao's assignment -> Mathematics's lending request reopens automatically so another math faculty can be allocated.

---

### 6. Faculty Replacement (Mid-Semester Handover)
- **What happens:** A faculty member leaves, goes on long leave, or changes classes mid-semester and must be replaced by another teacher.
- **How it is handled (`replaceFaculty.ts`, `replaceFaculty.test.ts`):**
  - **Pre-replacement safety blockers (`replaceBlockedReason`):** Blocks replacement if the old faculty currently has:
    - an **open timetable draft** referencing them,
    - an active **leave substitution**, or
    - an active **class adjustment / swap** (allowing 1-day slack to cover IST/UTC midnight differences on leave dates).
  - **Multi-module atomic handover (`replaceAssignmentFaculty`):** Moves everything belonging to that assignment to the new faculty in one flow:
    - Live timetable slots (`TimetableSlot`) and open draft slots (`reassignDraftSlots`),
    - Lab batch settings (`SectionLabBatchSetting.batchByFaculty`),
    - Lab attendance date-range allocations (`labAllocation`),
    - Marks documents (`marksBatches`).
  - **Cross-department request settlement (`reassignAllocation`):** If the assignment was fulfilled through a cross-department lending request, the request entry for this assignment is updated or released cleanly when the replacement teacher is from another department.
  - **Map entry merge guard (`moveKey`):** Moving a faculty key inside lab/draft maps ignores missing entries and won't overwrite if the replacement faculty already has an entry.
- **Example:** Prof. Kumar handles Batch 1 of DBMS Lab (`labAllocation` dates + batch map). Replacing him with Prof. Devi moves Batch 1, his timetable slots, and his lab schedule windows together.

---

### 7. Teaching Load Sync, CRT Deduction & Exports
- **What happens:** Timetable rows are synced with assignments, CRT overlays temporarily replace regular classes, or a college logo is missing during PDF/Excel download.
- **How it is handled:**
  - **Cleared rows in sync (`syncTeachingAssignments.ts`):** Clearing a faculty member off an allocation row cleanly removes that allocation instead of crashing or leaving ghost entries.
  - **CRT teaching-load offset (`buildTeachingLoadRows.crt.test.ts`):** While an active CRT overlay ticks "replaces regular subject", the faculty member's planned weekly hours automatically subtract those replaced CRT periods. When CRT does not replace the subject (or isn't active), full hours remain, and the CRT overlay row itself is kept out of regular teaching-load totals unless requested.
  - **Missing logo fallback (`teachingLoadExport.ts`):** If a college's letterhead image URL is unreadable or missing, PDF/Excel downloads skip the logo gracefully instead of failing the export.

---

## Part B: Timetable Edge Cases

### 1. Flexible Cell Splitting (Co-Teaching, Split Subjects, Electives & Non-Teaching)
- **What happens:** One section period doesn't always hold just 1 teacher and 1 subject — labs split by batches, Mid-1/Mid-2 teachers share a cell, electives run in parallel, or Counselling/Skill-Building overlaps.
- **How it is handled (`pinSlot.test.ts`, `publishDraft.test.ts`, `draftPlacement.test.ts`, `splitCap.test.ts`):**
  - **2-subject cell cap:** Any period can hold up to **2 subjects** (e.g., two Labs, Lab + Theory, or two Theories), while refusing a 3rd regular subject.
  - **Co-teaching within shared slots:** Adding a second faculty to a lab already in a 2-lab cell is allowed without hitting the 2-subject limit.
  - **Non-teaching subjects lift the cap:** Subjects flagged non-teaching (`Counselling`, `Mentoring`, `NSS`, `CRT`, `Skill-Building`, `Gate`) lift the 2-subject limit — **3, 4, or more** subjects can share that period (e.g., Counselling + a Lab + Skill-Building).
  - **Electives share freely:** Multiple Open Elective (`OEC/OE`) or Professional Elective (`PEC/PE`) subjects can share the same cell without a 2-subject cap (so 3+ electives run in parallel). However, mixing an Elective with a regular core subject keeps the 2-subject limit.
  - **Mid-1 / Mid-2 dual teachers (`slotScope.ts`, `gridModel.ts`):** Two teachers assigned to `midScope = 1` and `midScope = 2` for the same subject can occupy the exact same cell. Visual grids display each teacher's mid scope beside their name (`mergeCoTaughtSlots`).
  - **Batch-wise vs Whole-class lab conflict:** Two faculty on `Batch 1` and `Batch 2` can share a cell even on the same `midScope`, whereas a **whole-class** teacher conflicts with *every* batch on that same mid.
- **Example:** On Monday P5, `II-CSE-A` has `DBMS Lab (Batch 1 - Faculty A)`, `DBMS Lab (Batch 2 - Faculty B)`, and `Counselling` all legitimately occupying the same timetable cell.

---

### 2. Lunch Breaks, Short Breaks & Multi-Period Lab Blocks
- **What happens:** Colleges have Lunch Breaks and Short Breaks at specific period boundaries, plus 2-period or 3-period continuous labs.
- **How it is handled (`buildGrid.ts`, `facultySpans.ts`, `facultyTimetablePdf.ts`, `periodAdjacency.ts`, `subjectBlockSize.ts`):**
  - **Visual lab merging & interior break split:** Timetable grids and PDFs merge consecutive periods of the same lab horizontally (`colSpan`), **stopping automatically** if a Short Break or Lunch Break lies inside the block. A break immediately *after* the block's last period does not break it.
  - **Per-course-year bell checks in faculty view (`facultySpans.ts`):** If a faculty timetable grid merges slots across periods, it stops merging if another class in that shared cell ends earlier (`slotOwnSpan`).
  - **Contiguous block placement helper (`isContiguousBlockAvailable`):** Checks whether `start .. start + size - 1` fits within `numberOfPeriods` and crosses zero breaks when `allowLabAcrossBreaks` is off.
  - **Custom per-subject block size (`subjectBlockSize.ts`):** Principals can configure continuous block sizes (`1..10` periods) normalized by upper-case alphanumeric subject key (`subjectBlockKey`) so subject copies across semesters match automatically.
  - **Attendance window extension without `collegeEndTime` (`currentPeriod.continuousPeriods.test.ts`):** For a 3-period lab (`P5–P7`), `P5` and `P6` stay open for attendance marking until `P7` ends (even if no `collegeEndTime` is configured).
  - **Attendance window break splitting (`periodAdjacency.test.ts`):** `periodsTouch` and `blockEffectiveEndTimes` join two consecutive periods into one timing window **only** when `prev.endTime === next.startTime`. If `P4` ends `12:40` and `P5` starts `13:30` across Lunch, `P4` closes at `12:40` instead of stretching to `14:20`. (If period timings are missing, it safely falls back to consecutive period numbers.)
- **Example:** In a faculty timetable PDF, `P5–P6` merges into one 2-column box, stops at the `Short Break` column, and `P7` renders cleanly on its own.

---

### 3. Multi-Year / Multi-Course Bell Timings & Shared First-Year Inheritance
- **What happens:** 1st Year, 2nd Year, and 3rd Year can follow totally different bell schedules, and sub-departments or shared 1st-year branches (`BS&H`) don't own their own separate `CourseYearTiming` doc.
- **How it is handled (`sharedYearTiming.ts`, `buildGrid.ts`, `facultyOverlap.ts`, `declaredBusy.ts`):**
  - **Default period clock fallback (`defaultPeriodTimings`):** If an HOD hasn't broken down individual period start/end times yet, the system computes clean period clocks automatically from `collegeStartTime`, `numberOfPeriods`, `periodDurationMinutes`, `lunchBreak`, and `shortBreaks`.
  - **Shared 1st-year timing inheritance (`inheritedTimingCourseId`):** For a section owned by a branch (`CSE`) whose Year 1 is managed by `Basic Science` (or a sub-department under a parent department), the system automatically resolves the manager's or parent department's `(courseId, year)` timings—while **never** letting Year 2/3/4 fall back to another department.
  - **Shared department assignment lookup (`inheritedAssignmentDepartmentId`):** Similarly resolves `SubjectSemesterAssignment` to the shared-year manager for Year 1 only, keeping later years strictly under the branch's own HOD.
  - **Clock-based overlap math (`facultyOverlap.ts`):** `cellsOverlap` compares real `startTime–endTime` intervals across different years (ignoring end==start boundaries where one class ends at `10:40` and the next starts at `10:40`), and conservatively falls back to period-number comparison if either year's timing doc is missing/malformed.
  - **Declared-busy cross-year translation (`declaredBusy.ts`):** When a lending department marks a lent faculty member as "busy" in Period 3 of their own year, `expandDeclaredBusy` maps it to the borrowing section's timetable by **clock-time overlap** (falling back to period number if timing is unknown) and treats it as a non-blocking heads-up warning (`draftPlacement.test.ts`).
- **Example:** `I-CSE-A` inherits Basic Science's 9:00 AM Year-1 schedule automatically, while `II-CSE-A` uses CSE's 9:30 AM Year-2 schedule without leaking into Basic Science.

---

### 4. Timetable Publishing, Draft Safety & Determinism
- **What happens:** HOD edits/publishes a draft while another section publishes at the same time, someone already pinned a cell (`MANUAL`), an assignment was deleted while the draft was open, or a draft is re-published.
- **How it is handled (`publishDraft.ts`, `publishDraft.test.ts`, `pinSlot.test.ts`, `draftFacultyIds.test.ts`, `guards.concurrency.test.ts`):**
  - **Deterministic Slot IDs:** Re-publishing an unchanged cell reuses the exact same `TimetableSlot` document ID so existing links (substitutions, attendance lookups, logs) remain stable.
  - **Preserves `MANUAL` pinned slots & Elective batch slots:** Publishing a generated draft replaces only `GENERATED` slots for that section & semester—never overwriting manually pinned cells, Open Elective group-managed slots, other sections, or past semesters.
  - **Drops orphaned placements:** Before publishing, any draft cell whose `teachingAssignmentId` no longer exists is stripped out cleanly; if nothing valid remains, publish is refused cleanly.
  - **Deduplicates double entries in one cell:** If the same assignment was saved twice in one draft cell, publishing deduplicates it into one slot instead of erroring.
  - **Re-validates against concurrent pins:** If another user pinned a cell *after* the draft was opened, publishing catches it and refuses overwriting the pinned cell.
  - **Concurrent publish & mid-publish edits:** Section-level guards ensure two concurrent publishes of the same section cannot interleave, a manual hand-edit landing mid-publish never produces a half-old timetable, and a failed commit rolls back all changes cleanly.
  - **Draft `facultyIds` sanitization (`draftFacultyIds.test.ts`):** Malformed `facultyIds` arrays are cleaned safely without crashing; empty drafts get `[]` so Firestore indexes never miss them, and `planDraftFacultyIds` repairs drifted drafts idempotently.
  - **No cross-section blocking (current intentional rule in `pinSlot.test.ts`, `publishDraft.test.ts`, `draftPlacement.test.ts`):** Currently, pinning or publishing intentionally allows placing the same faculty in another section at the same period number/time without blocking, and imposes no per-faculty daily period limit. *(Pending your Phase 2 decision whether to enforce wall-clock overlap checks!)*
- **Example:** HOD pins `MON P1` manually, generates & publishes a draft for the rest of the week—`MON P1` stays locked intact, unchanged `GENERATED` cells keep their document IDs, and any deleted assignment in the draft is dropped safely.

---

### 5. Semester Phases, Mid-Exam Stretches & Continuous Attendance Windows
- **What happens:** A semester transitions from Class Work into Mid Exams / End Exams (`Posting Only`), or a single assignment spans 2–3 consecutive periods in a day.
- **How it is handled (`currentPeriod.ts`, `currentPeriod.continuousPeriods.test.ts`, `currentPeriod.semesterPhase.test.ts`, `slotScope.ts`):**
  - **Class-Work vs Exam Weeks vs Ended Semester:**
    - During active Class-Work dates: slots open normally on their clock schedule.
    - After `Class-Work End` (Exam Weeks): regular classes stop showing as scheduled or "not posted".
    - During `Posting Only` (before `Semester End`): past missed class-work days remain catch-up postable; after `Semester End`, everything closes.
    - Another semester's or another academic year's slots never bleed into the current semester's day; legacy untagged slots continue running normally.
  - **Mid-1 / Mid-2 Active Windows (`buildMidWindows`, `slotActiveOn`):**
    - Splits the semester timeline into stretches ending the day before each Mid exam starts (`startDate` of Mid 1, `endDate` of Mid 1 -> Mid 2 window). Once the final Mid starts, scoped slots close.
    - *(Note: Currently, if a mid's dates haven't been published by Exam Cell yet, `slotActiveOn` leaves that mid parked open—pending your Phase 4 decision!)*
  - **Pinned-period saves & distinct session IDs:** Consecutive periods (`P1` and `P2` of the same assignment) get separate doc IDs (`${assignmentId}_${date}_${periodNumber}`) so submitting `P2` never overwrites `P1`. If `P2` already started while the faculty saves `P1`, `expectedPeriodNumber` pins the save to `P1`. Before `P1` starts, saving returns `OUTSIDE_WINDOW (BEFORE)`, and non-adjacent periods (`P1` and `P3` separated by another class `P2`) never unlock early.
  - **Compensatory Sundays:** If the Principal declares a specific Sunday as a compensatory class day following e.g. Monday's timetable, `currentPeriod` automatically serves Monday's timetable slots on that Sunday.

---

### 6. Faculty Timetable Views, Upcoming Sheets, Hours Matching & Signatures
- **What happens:** Viewing/exporting a faculty's timetable when it contains substitutes, non-teaching subjects, CRT periods, upcoming semesters, or sub-department HOD signatures.
- **How it is handled:**
  - **Standing vs Weekly Substituted View (`filterFacultyTimetableSlots`):** Keeps non-teaching load subjects (Technical Talks, Gate, Counselling, Library) and `CRT` periods on the faculty's own timetable so they never miss an obligation, while stripping temporary `substitute_*` rows and `Sub: / For:` badges when printing their permanent standing semester timetable.
  - **Upcoming Timetable Sheets without Duplicates (`upcomingSheets.ts`):** Separates upcoming-semester timetables (`upcoming=1`, including Open Elective slots via `electiveFacultyView`) sorted earliest `upcomingFrom` first, and uses `skipSemesters` so a semester whose Class Work starts mid-week is **never printed twice** (once on "this week" and again on "upcoming").
  - **Placed Hours vs Planned Hours (`hoursMatch.ts`, `gridModel.ts`):**
    - `buildAllocationList` counts live weekly hours strictly from published slots (1 per `day+period`, never double-counting parallel lab batches and ignoring stale stored `hoursPerWeek` numbers).
    - `findHoursMismatches` compares placed periods (including every period of a multi-period lab block) against planned hours, reporting `under`, `over`, or `match` safely even when `0` periods are placed.
  - **Sub-Department HOD & Custom Print Signatures (`mainDepartment.ts`, `signatureAuthority.ts`, `adminStamp.ts`):**
    - Sub-department timetables automatically resolve the **main (parent) department's HOD** signature label (`HOD-<CODE>`).
    - College Admins can customize up to `20` signature groups (`6` designations each), upgrading legacy `"A + B"` format strings transparently, or fall back cleanly to `TimeTable In-Charge / HOD / PRINCIPAL`.
    - Audit stamps normalize `College Admin` edits cleanly as `PRINCIPAL` (`adminStamp.ts`).
  - **Date & Time Input Safety (`leisureQuery.ts`):** `"Teaching Now"` and `"Leisure Faculty"` endpoints validate strict `"HH:MM"` strings (`normalizeHHMM`) and parse `"YYYY-MM-DD"` as a pure calendar date (`dayOfWeekFromISODate`) immune to server timezone shifts, treating Sunday cleanly as non-teaching (`null`).

---

### 7. Caching & Invalidation Edge Cases
- **Catalog Subjects Cache (`catalogSubjects.test.ts`):** 5-minute shared TTL cache keyed by `(college, courseIds)` (changing the course list creates a new key; expiring one college never touches others). If curriculum position reads fail, it falls back gracefully to uncached live data so a transient DB error never caches bad/incomplete subjects.
- **Faculty Slots Cache (`facultySlots.test.ts`):** Caches a faculty member's slots (including empty `[]` lists so zero-slot teachers don't keep hitting Firestore), restores `Timestamp` objects cleanly across JSON serialization, deduplicates simultaneous in-flight reads on the same server instance, refuses keys containing `|`, bypasses cache completely on `fresh` attendance/publish validation paths, and expires across the server fleet immediately whenever slots are written.
- **CRT Overlay Resilience (`crtReplace.ts`):** If CRT replacement metadata fails to load, the host regular timetable continues displaying uninterrupted.
