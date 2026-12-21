# Handled Edge Cases Catalog (Current Codebase State)

This document catalogs the edge cases **already handled and covered** in the current codebase (`branch: susmitha`, working tree), grouped by module in plain language with exact source/test references.

---

## 1. Teaching Assignments & Allocation Rules

### 1.1 Semester Scoping & Term Rollover
- **Only active working semester counts (`assignmentSemester.test.ts`):** Teaching assignments are filtered strictly to the currently active semester. Assignments from previous semesters are treated as history, and next semester starts with a fresh list once `Semester End` passes.
- **Teaching load follows `Class-Work End` (`assignmentSemester.test.ts`):** Faculty teaching-load totals run against the current semester up to `Class-Work End`, after which load planning advances to the upcoming semester.
- **Past / History flag (`assignmentSemester.test.ts`, `createAssignment.test.ts`):** Assignments marked `isPast: true` live in history only—never auto-creating timetable slots or consuming live teaching limits.
- **Legacy / Untagged records kept safe (`assignmentSemester.test.ts`):** Older assignments missing a semester tag remain visible as active instead of silently disappearing; however, if an old semester's dates were replaced by the next academic year's dates, it is treated as history.

### 1.2 Department, Sub-Department & Shared First-Year Ownership
- **Sub-departments & parent departments (`assignmentView.test.ts`):**
  - Selecting a sub-department returns both its own classes and any branches it manages.
  - A parent department with **no sections of its own** inherits its sub-departments' sections and managed branches.
  - A parent department **that has sections of its own** (e.g., `ECE` alongside sub-department `VLSI`) stays strictly separated so students and allocations never mix.
- **Shared 1st-year / branch-owned subjects (`assignmentView.test.ts`):** When a subject belongs to a managing department (e.g., BS&H), viewing that department correctly surfaces the first-year sections of the branches it serves.

### 1.3 Concurrency, Duplicates & Safe Deletion
- **Serialized allocation guards (`createAssignment.test.ts`, `guards.concurrency.test.ts`):** `timetableGuards` locks section/faculty writes inside a Firestore transaction so rapid double-clicks on "Add" never create duplicate active assignments, and racing requests for a capped cell yield a single winner with zero orphan slots.
- **Cross-semester same-subject reuse (`createAssignment.test.ts`):** Assigning the same subject to the same section in a *different* semester is allowed (not blocked as a duplicate).
- **Atomic failure rollback (`createAssignment.test.ts`, `deleteAssignment.test.ts`):** If creating or deleting an assignment fails mid-transaction, neither the assignment nor any linked timetable slots are partially left behind.
- **Idempotent delete & request reopen (`deleteAssignment.test.ts`, `requestAllocations.test.ts`):** Deleting an already-deleted assignment (double-click) succeeds cleanly without error, removes only its own slots while guarding against concurrent slot additions (`sectionGuard`), and reopens any cross-department lending request that funded that assignment. Legacy single-faculty requests and newer multi-faculty allocation arrays are both supported.

### 1.4 Faculty Replacement & Mid-Semester Handovers
- **Replacement blockers (`replaceFaculty.test.ts`, `replaceFaculty.ts`):** Replacing a faculty member is refused (`replaceBlockedReason`) if there is an active open timetable draft containing them, an active leave substitution, or an active class adjustment/swap (`1-day` IST/UTC slack handled on leave dates).
- **Clean multi-collection transfer (`replaceFaculty.ts`):** On replacement, timetable draft slots, lab batch settings, lab attendance date-window allocations (`labAllocation`), and marks ownership records are migrated together. Cross-department lending requests linked to the old faculty are settled (or released when the replacement faculty belongs to another department).
- **Cleared sync rows & missing college logos (`syncTeachingAssignments.ts`, `teachingLoadExport.ts`):** Clearing a faculty row in timetable-allocation sync removes it rather than crashing, and missing/unreadable college letterhead logos never abort PDF/Excel teaching-load downloads.

---

## 2. Timetable Slots, Drafting & Period Resolution

### 2.1 Flexible Cell Sharing Rules (Two-Subject Split & Co-Teaching)
- **Explicit 2-subject cell split (`pinSlot.test.ts`, `publishDraft.test.ts`):** An ordinary section cell allows up to 2 subjects (e.g., Lab + Theory or two Labs sharing a room/period), while blocking a 3rd regular subject.
- **Non-teaching subjects lift the split cap (`pinSlot.test.ts`, `publishDraft.test.ts`, `splitCap.test.ts`):** Subjects like Counselling, Mentoring, NSS, or CRT overlays lift the 2-subject cap—3 or more non-teaching slots (or a lab + mentoring slots) can share the same period.
- **Open & Professional Electives share without limit (`splitCap.test.ts`):** Multiple Elective batches/subjects in an elective block can share one period freely, whereas an Elective + a regular core subject keeps the 2-subject limit.
- **Dual Mid-1 / Mid-2 faculty in one cell (`slotScope.test.ts`, `gridModel.test.ts`):** Two faculty scoped to `midScope = 1` vs `midScope = 2` can sit in the same cell cleanly, and `mergeCoTaughtSlots` displays each teacher's mid label alongside their name.
- **Lab batches sharing a cell vs whole class (`labBatchMode.test.ts`, `draftPlacement.test.ts`):** Multiple batches of a lab can coexist in the same cell/mid, whereas whole-class assignments conflict with batch-specific splits.

### 2.2 Break Boundaries, Lab Spans & Multi-Year Timings
- **Interior vs boundary breaks on visual grids (`buildGrid.ts`, `facultySpans.ts`, `facultyTimetablePdf.ts`):** Timetable grid and PDF renderers merge consecutive lab periods horizontally across adjacent columns *until* a Short Break or Lunch Break is reached; breaks right *after* a lab block end cleanly without breaking the span.
- **Per-course-year bell timings in faculty view (`facultySpans.ts`, `facultyOverlap.ts`):** When a faculty teaches across two different years/courses whose period clocks differ, visual merges stop wherever another class ends or bell timings diverge.
- **3-period consecutive labs without `collegeEndTime` (`currentPeriod.continuousPeriods.test.ts`):** For a 3-period consecutive lab (e.g., `P5–P7`), Periods 5 and 6 remain postable until Period 7 closes, extending `closeTime` to the end of the lab block even when college closing time isn't overridden.
- **Period-adjacency time check across breaks (`periodAdjacency.test.ts`):** `periodsTouch` & `blockEffectiveEndTimes` ensure two periods only join into one timing block when `prev.endTime === next.startTime` (e.g., P4 ending `12:40` and P5 starting `13:30` across Lunch are kept separate for attendance submission windows). When timings are unknown, it falls back safely to consecutive period numbers.

### 2.3 Publishing, Determinism & Concurrency
- **Deterministic slot IDs (`publishDraft.test.ts`):** Re-publishing an unchanged cell reuses the exact same `TimetableSlot` ID so linked attendance/marks/logs keep stable references.
- **Preserves pinned slots & elective slots (`publishDraft.test.ts`):** Publishing an auto-generated draft replaces only `GENERATED` slots of that section & semester—never overwriting manually `MANUAL`-pinned slots, Open Elective group-owned slots, other sections, or past semesters.
- **Drops stale assignments before publish (`publishDraft.test.ts`):** If a teaching assignment was deleted while a draft waited, stale placements referencing it are dropped before publishing (and refused if nothing valid remains).
- **Duplicate cell placements & concurrent publish (`publishDraft.test.ts`, `guards.concurrency.test.ts`):** If the same assignment accidentally appears twice in one draft cell, it deduplicates cleanly into one slot. Concurrent section publishes or a manual hand-edit landing mid-publish never produce a half-old timetable.
- **Draft security & dirty fields (`draftFacultyIds.test.ts`):** Malformed `facultyIds` in drafts are sanitized safely without crashing, and empty drafts write `[]`.

### 2.4 Declared Busy & Cross-Department Timings
- **Clock-based busy period mapping (`declaredBusy.test.ts`):** When a department lends a faculty member, their busy periods from another year's bell schedule map to the target year by **wall-clock intersection** (falling back to period number if timing data is absent) and act as an advisory notice rather than a rigid block.

### 2.5 Caching & Performance Helpers (Current Coverage)
- **Catalog subjects cache (`catalogSubjects.test.ts`):** Curriculum catalog reads are shared via a 5-minute TTL cache keyed by `(college, courseIds)` and invalidated on write; if curriculum position lookup fails, it serves live data without poisoning the cache.
- **Faculty slots cache (`facultySlots.test.ts`):** Faculty slot reads cache per `(college, facultyId)` (including empty lists so zero-slot faculty don't re-query), survive JSON round-trips with Timestamps restored, deduplicate concurrent in-flight callers on the same instance, ignore `|` characters in keys, bypass cache when `fresh` is requested, and expire fleet-wide on slot writes.
- **CRT overlay resilience (`crtReplace.ts`):** If CRT overlay lookup fails during timetable read, the host regular subject stays visible rather than failing the timetable load.

---

## 3. Student Attendance Taking, Windows & Restrictions

### 3.1 Continuous Periods & Independent Submission Safety
- **Separate Firestore docs per period (`currentPeriod.continuousPeriods.test.ts`):** Doc IDs use `${assignmentId}_${date}_${periodNumber}` so submitting Period 2 can never overwrite Period 1.
- **Pinned period saves across transitions (`currentPeriod.continuousPeriods.test.ts`):** Once Period 2 begins, a faculty member saving a still-open Period 1 draft sends `expectedPeriodNumber` so it saves to Period 1 instead of silently jumping to Period 2.
- **Strict pre-start lock (`currentPeriod.continuousPeriods.test.ts`):** Trying to save a class before Period 1 starts returns `OUTSIDE_WINDOW (BEFORE)`, while non-adjacent same-subject periods (e.g., P1 and P3 separated by another subject in P2) never unlock early.

### 3.2 Semester Phases & Post-College Grace Windows
- **Exam week / Posting-only rules (`currentPeriod.semesterPhase.test.ts`):** Regular timetable attendance runs during active class-work dates, stops appearing as "scheduled / not posted" once exam weeks (`after Class-Work End`) start, yet still allows catch-up posting for prior missed class days during `Posting Only` up to `Semester End`.
- **Extra posting grace minutes (`attendancePosting.test.ts`):** Colleges can extend end-of-day attendance posting up to `0..240` extra minutes (clamped before `23:59` IST).
- **Manual / Office edit window (`editWindow.test.ts`, `attendanceWindow.test.ts`):** Office edits follow the college rule (active semester window up to `Semester End`, or fallback current-month up to the 25th; invalid dates return closed cleanly without throwing).

### 3.3 Late Attendance Marking
- **Days-back lookback window (`lateMark.test.ts`):** Allows `0..30` day lookback across month boundaries (newest first) while refusing non-class days, holidays, future dates, still-open today periods, days on approved leave, and periods already fully covered by an Attendance Permission.
- **Consecutive labs grouped, breaks respected (`lateMark.test.ts`):** Late marking groups back-to-back lab periods into a single block, keeps theory periods separate, refuses to bridge across Lunch or Short Breaks, and keeps blocked/unblocked periods, batches, and dates separate. Reason is strictly mandatory for present/late justification (absent entries don't require a late-mark reason).

### 3.4 Lab Batches, Co-Faculty & Clash Guarding
- **Lab clash & shared-session deduplication (`labClash.test.ts`):** Detects another lab in the same period (excluding different semesters or same assignment/co-faculty) and finds any already-`SUBMITTED` session by a co-faculty on the same `(section, subject, period, batch)` so two co-teachers cannot accidentally double-post or double-count held classes.
- **Lab batch precedence & stale draft cleanup (`labBatchMode.test.ts`, `draftBatch.test.ts`):**
  1. Per-period batch override (`batchByPeriod`, e.g., `MON_2`) or intentionally pinned slot batch wins first.
  2. Otherwise section-level `SectionLabBatchSetting` (`batchWise` + `batchByFaculty`) overrides stale slot labels.
  3. Default with no setting is `No batch` (whole class), ignoring stale batch strings on slots.
  4. `draftIsForOtherBatch` automatically ignores/flags an unsubmitted draft opened under an old batch after a faculty's batch changed, without touching submitted sheets.
- **Open-draft deletion guard (`openDraft.test.ts`):** Checks for today's unsubmitted draft tied to a specific assignment/period so active grading/attendance drafts aren't orphaned.
- **Lab faculty date-window allocations (`labAllocation.test.ts`):** Supports up to 20 non-overlapping, non-touching inclusive date ranges per lab co-faculty (`from <= to`), allowing an empty list to clear allocations cleanly.

### 3.5 Special Class Types & Roster Filtering
- **Open & Professional Electives (`groupRules.test.ts`, `enrollmentRules.test.ts`, `rosterFilter.test.ts`, `groupAttendance.test.ts`, `slotDisplay.test.ts`):**
  - Enforces same course + regulation + `year/semester` matching (`OEC/OE` vs `PEC/PE`, tolerating Roman/Arabic suffixes and Course-doc fallback subjects).
  - Restricts enrollment to `Regular` students and restricts incharge management to own `department + year`.
  - Filters attendance rosters strictly to enrolled students (`empty enrolled set` -> empty roster, never everyone), validates that every batch student is marked, and splits multi-section elective submissions into one Regd-No-sorted session per home section.
- **CRT Overlays (`overlay.test.ts`, `rules.test.ts`, `mirror.test.ts`, `server.test.ts`):**
  - Masks the underlying regular subject only during CRT active dates & ticked `replacesRegularSubject` periods; leaves lab/other periods and out-of-range dates intact.
  - Mirrors CRT attendance marks onto regular theory subjects only if untouched/empty draft—never overwriting a submitted session or an edited draft, and keeping CRT alone when mirrored onto lab/elective/counselling slots.
  - Retires (rather than hard-deleting) removed CRT overlay assignments if attendance sessions were already recorded under them.
- **Counselling / Mentoring Periods (`enabled.test.ts`, `rules.test.ts`, `server.test.ts`):**
  - Per-college toggle with env override fallback (failing config/cache treats it safely as off).
  - Syncs one slot per active counsellor (preferring `"Counselling"` over `"Mentoring"` if both exist), drops exited/inactive students and unassigned counsellors, and prevents double-charging unassigned students in `not-posted` attendance counts.

### 3.6 Student Gate Pass Locks & On-Duty Permissions
- **On-Duty coverage (`onDuty.test.ts`):** `ON_DUTY` marks are locked against manual faculty/Office toggling (`mergeMarkUpdates`), preserve whatever mark the student previously held, restore unmarked entries back to unmarked in a `DRAFT` or `ABSENT` in a `SUBMITTED` session upon release/revocation, and expire past-day history caches immediately after commit (`onDuty.historyExpiry.test.ts`).
- **Gate Pass vs Official On-Duty priority (`onDuty.test.ts`):**
  - Gate pass exit locks affected periods as `ABSENT` while remembering prior marks.
  - Official approved `ON_DUTY` always outranks a Gate Pass (`ON_DUTY` wins instead of `ABSENT`), and if the OD permission later ends/revokes while the Gate Pass is still active, the period falls cleanly back to locked `ABSENT`.
  - Revoking a Gate Pass (`liftStaleGatePassLocks`) unlocks freed periods back to prior marks (or `ABSENT` on submitted sheets with no prior mark) without disturbing remaining locked periods or ordinary marks.

### 3.7 Missing Regd. No & Roster Sorting
- **Null-safe roster sorting (`heldDenominator.test.ts`):** Shared comparator orders students by `Regd. No` and places un-numbered students cleanly at the end sorted by name—eliminating runtime crashes when a newly admitted student lacks a Regd. No.

---

## 4. Attendance Counting, Calendars & Reports

### 4.1 Class Days, Holidays & Academic Year Boundaries
- **No-class day rules (`classDay.test.ts`):** Blocks Sundays (unless an explicit compensatory weekday swap is configured for that Sunday, in which case `timetableDayFor` resolves that weekday's timetable), non-working college days (e.g., Saturday for a Mon–Fri college), declared holidays, Summer Break (inclusive), and Sem Breaks.
- **Academic year window resolution (`academicYearWindow.test.ts`):** Uses each college's configured academic start month/day (e.g., April vs June start), assigns unstamped historical sessions by session date, falls back to date if a stamp is malformed rather than dropping records, and honors `academicYear=all`.

### 4.2 Student History, Joining Dates & Denominator Modes
- **Date of Joining (`joiningDate.test.ts`, `joiningFromRegister.test.ts`):** Uses strictly `Date of Joining` (never `Date of Admission`). Sessions before DOJ—and `not-posted` periods before DOJ—are excluded. Register importer infers DOJ from the first non-blank marked teaching day (ignoring non-class blanks).
- **Brought-forward balances (`broughtForward.test.ts`):** Applied only when the brought-forward date range covers the active report range; merges into matching subjects or displays as a standalone row and recomputes overall percentage.
- **Neutral On-Duty & Mid-Semester Handovers (`counting.test.ts`, `history.test.ts`):** `ON_DUTY` is excluded from both `held` and `attended` so approved OD neither inflates nor drops attendance %. Mid-semester faculty handovers on the same subject merge seamlessly into one continuous student tally. Unmarked `null` marks in submitted sessions count as `held` (not attended); `DRAFT` sessions are always ignored.
- **Promoted students & Shared 1st Year (`history.test.ts`):** Preserves attendance filed under prior promoted departments and includes shared-first-year `secondaryDepartment` sessions.
- **Zero-held vs Zero-% distinction (`percentage.test.ts`, `counting.test.ts`, `shortage.test.ts`):** Students/subjects with `0` held classes render `null` / `—` and are excluded from shortage flags (never shown as `0%` unless actual sessions were held/missed).
- **Submitted vs Timetable Held Denominator (`expectedPeriods.test.ts`, `heldDenominator.test.ts`):**
  - Supports toggling between `SUBMITTED` (only actually submitted classes) and `TIMETABLE` (includes expected published classes nobody posted).
  - Never retroactively counts periods from dates *before* a timetable slot was published (`publishedAt` boundary).
  - Excludes today's currently-running period until its clock end time passes, excludes future dates, ignores excused periods, and restricts split labs, electives, and counselling `not-posted` charges strictly to rostered/enrolled/counselled students.
- **Report caching & IST calendar parity (`overviewHistory.test.ts`, `dayTally.test.ts`, `history.test.ts`):**
  - History caches (`computeStudentAttendanceHistory`, `computeStudentAttendanceWindows`) expire strictly on IST midnight boundaries when back-dated changes occur before today (live today submissions never invalidate cached yesterday-and-older history).
  - Incremental `dayTally` checks `readyFrom` backfill safety boundaries before answering a range from pre-aggregated tallies; if sessions exist before `readyFrom` or `readyFrom` is absent, it falls back safely to full session scan.

### 4.3 Exports, Shortage Math & Past Register Imports
- **Classes needed & Shortage math (`sectionReportExport.test.ts`, `shortage.test.ts`):** Computes exact minimum consecutive classes `n` needed to cross threshold (`(a+n)/(h+n) >= threshold`), clamps thresholds `[0..100]`, preserves retired subjects from old sessions (`reportSubjects.test.ts`), and supports subject/range/absent-streak/batch report filters (`reportFilters.test.ts`, `subjectFilters.test.ts`).
- **Safe exports (`sectionReportExport.test.ts`, `studentReportExport.test.ts`):** Deduplicates/sanitizes Excel worksheet tab names, falls back `Subject Acronym -> Code -> Name`, formats date-wise cells (`present/held`, `A`, `OD`), and HTML-escapes user-entered text in printable letterheads.
- **Past register Excel/CSV import (`pastImportGrid.test.ts`, `pastImportTemplate.test.ts`):** Reconstructs bare day-number columns from preceding full dates, parses mixed date formats case-insensitively (`p/P/a`), ignores summary/footer rows, warns (without aborting) when sheet totals disagree with parsed marks, and validates import permissions (`importAccess.test.ts`—College Office or owning HOD only).

---

## 5. Leave, Substitutions & Staff Attendance Interactions

- **Atomic leave & balance concurrency (`submissionGuard.test.ts`, `balanceEngine.concurrency.test.ts`, `decideFinalStage.test.ts`, `decisionTx.test.ts`):** Double-submitting leave requests or racing two approvers / approve-vs-cancel runs inside transactions so days are never double-deducted, stale reads (`updatedAt` mismatch) are rejected, negative balances split cleanly to `LOP` (Loss of Pay), and expired pending requests stop blocking overlapping days.
- **Half-day leave period split (`leaveDayParts.test.ts`, `overlap.test.ts`):** Splits half-days at `1:00 PM` by period start time; Forenoon + Afternoon on the same day never falsely clash.
- **Dynamic leave substitution behavior (`substituteTeaching.test.ts`, `substitutePickerLab.test.ts`, `substitutionInForce.test.ts`, `adjustmentRequests.test.ts`, `substitutionPool.test.ts`):**
  - If a substitute already teaches Theory in that section, they take the period under **their own subject**; otherwise—and always for Labs unless already swapped via Adjust a Class—they take the absent faculty's class for **attendance only**.
  - Co-teachers of a split lab automatically inherit the absent co-teacher's batch during substitution.
  - Superseding a substitute period automatically withdraws those periods from the previous substitute (without touching `HANDOVER` rows).
  - Pre-accepting a pending substitution makes it live while approval awaits HOD/Principal; rejection/cancellation immediately clears it and invalidates the 2-minute shared substitution pool cache fleet-wide.
- **Faculty self check-in proof & penalties (`attendanceProof.test.ts`, `lateAttendancePenalty.test.ts`, `odProof.test.ts`, `attendancePermission.test.ts`):**
  - Server-side Euclidean face-descriptor verification (rejects client-spoofed `faceVerified: true`, replays, imprecise GPS, or unregistered faces), per-college grace cut-offs + `Check In By / Check Out From` permission cut-offs, automatic 3-late-to-half-day LOP reversal if an earlier late check-in is excused, and Staff OD proof grace windows before LOP kicks in.

---

## 6. Student Permissions (On-Duty Requests) & Proof-After-Event

- **Department splitting & routing (`service.integration.test.ts`, `rules.test.ts`):** Multi-department teacher requests automatically split into one request per owning HOD; stage routing (`Class Incharge -> HOD -> VP -> Principal`) automatically skips any stage occupied by the requester to prevent self-approval (Principal routes to VP).
- **Per-day periods & upload domain security (`rules.test.ts`, `service.integration.test.ts`):** Supports per-day selected period lists (`periodsByDate`), enforces proof URLs strictly from the college's own Storage path, flags short-notice/back-dated requests as late (without blocking), and enforces same-college isolation (unrelated logins receive the same 404/not-found response as missing IDs).
