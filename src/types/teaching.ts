import type { Timestamp } from "firebase/firestore";

// ─── Subject ──────────────────────────────────────────────────────────────────

export type SubjectType = "THEORY" | "PRACTICAL" | "TUTORIAL" | "PROJECT" | "NON_TEACHING";

export const SUBJECT_TYPE_LABELS: Record<SubjectType, string> = {
  THEORY: "Theory",
  PRACTICAL: "Practical",
  TUTORIAL: "Tutorial",
  PROJECT: "Project",
  NON_TEACHING: "Non-Teaching / Attendance Only",
};

/** How a subject type is shown to readers (timetable, section subjects): Attendance Only reads "Co-Curricular". */
export function subjectTypeDisplayLabel(type: SubjectType | undefined): string {
  return type === "NON_TEACHING" ? "Co-Curricular" : SUBJECT_TYPE_LABELS[type ?? "THEORY"];
}

// Standard AICTE model-curriculum categories, used across most Indian
// engineering colleges' L-T-P-C curriculum tables.
export type StandardSubjectCategory = "HSMC" | "BSC" | "ESC" | "PCC" | "PEC" | "OEC" | "MC" | "PROJ" | "HONORS" | "MINOR" | "OTHER";
export type SubjectCategory = StandardSubjectCategory | (string & {});

export const SUBJECT_CATEGORY_LABELS: Record<string, string> = {
  HSMC: "Humanities & Social Sciences (HSMC)",
  BSC: "Basic Science (BSC)",
  ESC: "Engineering Science (ESC)",
  PCC: "Professional Core (PCC)",
  PEC: "Professional Elective (PEC)",
  OEC: "Open Elective (OEC)",
  MC: "Mandatory Courses (MC)",
  PROJ: "Project / Seminar / Internship (PROJ)",
  HONORS: "Honors (HONORS)",
  MINOR: "Minor (MINOR)",
  OTHER: "Other",
};

// Two independent shapes share this collection (see api/college/subjects/route.ts):
// master subjects (courseId + regulation, no department/year) and
// semester-scoped subjects (semester set, no course link).
export interface Subject {
  id: string;
  collegeId: string;
  // The Course Catalog entry (course) this subject belongs to, with `regulation`
  // the subject's identity scope: catalogId + regulation + code (and + name) is
  // unique. `courseId` below is only the Course doc the subject was filed under.
  catalogId?: string;
  // Normalized name (lib/subjects/subjectIdentity.ts) - what the name-uniqueness key is built from.
  nameKey?: string;
  courseId?: string;
  courseName?: string;
  // Legacy fields - populated on existing subjects from before
  // the master-subject restructuring. Not set on new subjects
  // (scoped by courseId + regulation only).
  department?: string;
  departmentId?: string;
  year?: number;
  semester?: number;           // semester-scoped subjects only
  // The calendar academic session this subject entry belongs to (e.g.
  // "2026-27"). Optional/absent on subjects created before this field
  // existed. Each session gets its own independent subject list per
  // course+regulation, filled in fresh by the Academics rather than
  // carried over or auto-reset.
  academicYear?: string;
  // The curriculum regulation this subject's syllabus follows (e.g. "R20",
  // "R23"), auto-resolved from the owning course's own Course Catalog
  // regulations (CourseCatalogItem.regulations/regulationBatches) when
  // unambiguous. Optional, not a gate on adding a subject - a course
  // with no (or more than one) regulation currently resolved can still
  // have subjects added; this is purely a tag, used elsewhere to match
  // a Subject to a Section on the same regulation
  // (TeachingAssignmentsEditor). Absent on semester-scoped subjects and
  // on subjects created before this field existed. Immutable once set.
  regulation?: string;
  // Curriculum category (e.g. Professional Core, Open Elective) - see
  // SUBJECT_CATEGORY_LABELS. Master subjects only.
  category?: SubjectCategory;
  // Free-text label when category is "OTHER" - the curriculum's own name for
  // a category outside the standard AICTE list above. Unset for every other
  // category value.
  customCategory?: string;
  name: string;
  code: string;
  // A short, human-readable mnemonic ("CHE" for Chemistry) - distinct from
  // `code` above (the formal registrar/curriculum code, e.g. "CS201").
  // Optional so existing subjects created before this field existed keep
  // showing their full name/code until someone fills it in; every display
  // surface that reads it falls back to `code`/`name` when absent.
  shortCode?: string;
  // An optional second short code for the same subject. The timetable editor asks which of
  // the two to show when a period of this subject is placed (stored on the slot as displayCode).
  altShortCode?: string;
  hoursPerWeek: number;
  totalHoursPerSemester?: number;
  // L-T-P breakdown (Lecture/Tutorial/Practical hours per week) alongside
  // `hoursPerWeek` and `type` above - a single subject's weekly load is
  // often split across more than one of these (e.g. 3 lecture + 2 lab
  // hours), which neither hoursPerWeek nor the single-valued `type` capture
  // on their own. Master subjects only.
  lectureHours?: number;
  tutorialHours?: number;
  practicalHours?: number;
  credits: number;
  type: SubjectType;
  // Reference-only exam metadata from the Course Structure XLSX upload -
  // purely decorative, NOT wired into ExamConfiguration/exam-cell (that
  // module is keyed per course+year+examType, shared across every subject
  // of that type, not per-subject - see examConfig.ts's own doc-comment).
  // Carried onto SubjectSemesterAssignment at instantiation, same
  // convention as hoursPerWeek/credits below.
  internalMarks?: number;
  externalMarks?: number;
  totalMarks?: number;
  isCustom?: boolean;
  isNonTeachingLoad?: boolean;
  excludeFromResume?: boolean;
  // Renamed while in use (Academics > Curriculum): earlier codes / names. A results file that still uses an old
  // code is matched to this subject.
  previousCodes?: string[];
  previousNames?: string[];
  renamedAt?: string;
  renamedByName?: string;
  // The department(s) that look after this subject (syllabus, question banks / papers and their HOD
  // approval - either HOD decides), set by Academics / Principal / VP; at most two. Not set = the
  // branch's own department, as before. Separate from the legacy `department` above and from the
  // semester assignments (the timetable). Master subjects only. `ownerDepartmentIds` mirrors the
  // ids (for array-contains queries).
  ownerDepartments?: { id: string; name: string }[];
  ownerDepartmentIds?: string[];
  // A single Subject Department saved before the list existed (read as a list of one; cleared on the next save).
  ownerDepartmentId?: string;
  ownerDepartmentName?: string;
  // Branches that prepare and approve their OWN Mid question papers / banks for this subject although it has a
  // Subject Department (e.g. AIML for C and Data Structures, looked after by CSE): in that branch the branch's own
  // HOD assigns the setters, the setters come from that branch, and that HOD approves. The syllabus, CIE plan and
  // every other branch stay with the Subject Department. Ignored while no Subject Department is set. Set by
  // Academics / Principal / VP (SubjectMasterService.setOwnBranchPapers); `ownBranchPaperIds` mirrors the ids.
  ownBranchPapers?: { id: string; name: string }[];
  ownBranchPaperIds?: string[];
  // Taught in two parts by two departments (e.g. BEEE: Electrical units 1-3 by EEE, Electronics units 4-6 by ECE),
  // set by Academics (lib/subjects/parts.ts). `partFirst` = per section, the part taught first (default "A"):
  // Mid 1 covers that part's units, Mid 2 the other's. Absent = not taught in parts.
  parts?: import("@/lib/subjects/parts").SubjectPart[];
  partFirst?: Record<string, import("@/lib/subjects/parts").PartKey>;
  // The subject's syllabus document (Academics / Principal / VP or the subject department's HOD).
  syllabusUrl?: string;
  syllabusFileName?: string;
  syllabusUpdatedAt?: Timestamp;
  syllabusUpdatedByName?: string;
  isActive: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Subject Semester Assignment ────────────────────────────────────
// Used by the teaching-assignments page (HOD) and the faculty modules
// route to list subjects assigned for a specific semester.

export interface SubjectSemesterAssignment {
  id: string;
  collegeId: string;
  department?: string;
  departmentName?: string;
  departmentId?: string;
  // Narrows this row's own `departmentId`/`departmentName` (a feeder
  // sub-department managing several core branches - see subjectCoverage.ts's
  // managed-department fallback) down to specific core department NAMES, for
  // when a core branch isn't itself scoped to teach this year (a shared
  // first year) and so can't be `departmentId` directly. Unset means the
  // row covers every department `departmentId` manages, as before.
  secondaryDepartmentNames?: string[];
  courseId?: string;
  courseName?: string;
  regulation?: string;
  year?: number;
  semester: number;
  academicYear?: string;
  subjectId: string; // References master subject id
  masterSubjectId?: string; // Explicit provenance pointer
  subjectName: string;
  subjectCode: string;
  // Position in the curriculum as the Dean Academics uploaded it (Course
  // Structure import: the file's row order) or last edited it - lists show a
  // semester's subjects in this order, by code only when it is absent.
  serialNumber?: number;
  shortCode?: string; // Snapshot of Subject.shortCode - see its own doc-comment
  // Snapshot attributes copied from Master Subject
  type?: SubjectType;
  category?: SubjectCategory;
  customCategory?: string;
  lectureHours?: number;
  tutorialHours?: number;
  practicalHours?: number;
  hoursPerWeek?: number;
  totalHoursPerSemester?: number | null;
  credits?: number;
  // Snapshot of Subject.internalMarks/externalMarks/totalMarks - see that
  // field's own doc-comment. Decorative only.
  internalMarks?: number;
  externalMarks?: number;
  totalMarks?: number;
  isCustom?: boolean;
  isNonTeachingLoad?: boolean;
  excludeFromResume?: boolean;
  isActive?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Teaching Assignment ──────────────────────────────────────────────────────
// Links a faculty member to a subject. Two independent shapes share this collection
// (see api/college/teaching-assignments/route.ts): course/section-scoped (courseId +
// sectionId set) and semester-scoped (academicYear + semester set, no section link).

export interface TeachingAssignment {
  id: string;
  collegeId: string;
  facultyId: string;
  facultyName: string;
  department: string;
  departmentId?: string;
  courseId?: string;
  courseName?: string;
  year?: number;                 // academic year within the course - course/section-scoped only
  sectionId?: string;
  sectionName?: string;
  academicYear?: string;         // semester-scoped only
  semester?: number;             // semester-scoped only
  section?: string;              // semester-scoped only (free-text, unlike sectionId)
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  shortCode?: string; // Snapshot of Subject.shortCode at assignment-creation time - see its own doc-comment
  hoursPerWeek: number;
  totalHoursAllotted?: number;
  // For a subject taught in parts: the part this faculty teaches in this section (set by Academics).
  part?: import("@/lib/subjects/parts").PartKey;
  assignedBy: string;
  assignedByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;

  // Joined from the Subject doc at read time only (never stored on this doc
  // itself) by GET college/teaching-assignments - lets the Timetable editor's
  // Theory/Practical filter and its lab-only split gate work without a
  // separate subjects fetch. Absent from any write payload.
  subjectType?: SubjectType;

  // Course/section-scoped rows only - every such row (current or past) carries
  // which academic year/semester it belongs to, for the resume/Teaching Load
  // table. Named distinctly from `academicYear`/`semester` above (which belong to
  // the independent semester-scoped shape this collection also stores, and are
  // typed differently - semester there is a number) to keep the two shapes
  // unambiguous. `isPast` additionally marks a historical assignment (no weekly
  // schedule/timetable slots), which is the only thing that unlocks `passPercentage`.
  isPast?: boolean;
  assignmentAcademicYear?: string;
  assignmentSemester?: string;
  passPercentage?: number;
  studentFeedback?: number;   // average student feedback rating for this teaching period, as a %
  /** A Counselling assignment (lib/counselling): the faculty member is the counsellor `counsellorUid` of the section's students and takes attendance of those only. */
  counselling?: boolean;
  counsellorUid?: string;
  /**
   * A CRT overlay assignment (lib/crt): `facultyId` is the marker's own record id (faculty OR supporting staff, `markerType`),
   * `markerUid` their login. It shares a cell with the regular subject (`hostAssignmentId`, absent when the period is empty);
   * `countsForSubject` = its attendance is also the subject's for that period; `replacesSubjectLoad` = the subject
   * faculty's load drops by it; `inTeachingLoad` = it is an ordinary row in the marker's Teaching Assignments / load
   * (then `isNonTeachingLoad` / `excludeFromResume` are false, otherwise true).
   */
  crt?: boolean;
  crtItemId?: string;
  markerUid?: string;
  markerType?: "FACULTY" | "STAFF";
  hostAssignmentId?: string;
  countsForSubject?: boolean;
  replacesSubjectLoad?: boolean;
  inTeachingLoad?: boolean;
  activeFrom?: string;
  activeTo?: string;
  isNonTeachingLoad?: boolean;
  excludeFromResume?: boolean;

  // Course/section-scoped rows only - which of the course-year's configured
  // CourseYearTiming.semesters (src/types/core.ts) this assignment is
  // for, e.g. Semester 1 vs Semester 2 of Year 2 - see lib/college/semester.ts.
  // Absent when the course-year has no semesters configured at all (single
  // continuous timetable, the common case) - never silently hidden by
  // filtering once a course-year DOES turn semesters on elsewhere (same
  // null-matches-everything convention as TimetableSlot.semester). Distinct
  // from the free-text `assignmentSemester` above (a resume-only label the
  // HOD types by hand, unrelated to CourseYearTiming) and from `semester`
  // near the top of this interface (the independent semester-scoped shape).
  timetableSemester?: number;

  // Cell color picked in the timetable editor (key of SUBJECT_COLORS); absent = default.
  cellColor?: string;

  // Set on the per-section copies of an elective batch assignment (lib/openElectives): the elective group and the
  // batch (one faculty, students of several sections). Such a period is placed pinned, once for every section.
  electiveGroupId?: string;
  electiveBatch?: string;

  // Who taught it before each "Replace Faculty" (lib/teaching/replaceFaculty.ts), oldest first. The assignment, its
  // timetable and its attendance stay; classes marked before `at` keep the earlier faculty's name on them.
  facultyHistory?: { facultyId: string; facultyName: string; replacedBy: string; replacedByName: string; at: string; reason?: string }[];
}

// ─── Faculty Assignment Request ────────────────────────────────────────────────
// When an HOD's own/managed/feeder faculty pool has nobody free for a subject on
// one of their sections, they can ask a different, unrelated department to lend
// a faculty member instead of assigning one directly (see college/
// faculty-assignment-requests/route.ts). The target department's HOD picks one
// of their own faculty to fulfill it, which creates the actual TeachingAssignment
// (still filed under the requesting section's own department) - periods for it
// are then picked the normal way, via the Timetable page's "Add a subject".

// REPLACED: a lend whose assignment was later given to someone outside it (Replace Faculty) - kept as history only.
export type FacultyAssignmentRequestStatus = "PENDING" | "ALLOCATED" | "DECLINED" | "REPLACED";

export interface RequestAllocation {
  facultyId: string;
  facultyName: string;
  teachingAssignmentId: string;
  busyPeriods: { day: DayOfWeek; period: number; year?: number }[];
  allocatedBy?: string;
}

export interface FacultyAssignmentRequest {
  id: string;
  /** Set by GET: true when the request is addressed to a department the viewer heads / is Timetable Incharge for (even if they raised it themselves). */
  incomingForMe?: boolean;
  collegeId: string;
  courseId: string;
  courseName: string;
  year: number;
  sectionId: string;
  sectionName: string;
  requestingDepartment: string;   // the section's own department - who this request is for
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  hoursPerWeek: number;
  /** The semester the request is for. Requests made before this existed carry none and apply to every semester. */
  timetableSemester?: number | null;
  targetDepartmentId: string;     // the department being asked to lend a faculty member
  targetDepartmentName: string;
  requestedBy: string;            // uid
  requestedByName: string;
  status: FacultyAssignmentRequestStatus;
  allocatedFacultyId?: string;
  allocatedFacultyName?: string;
  allocatedBy?: string;           // uid of the target department's HOD who fulfilled it
  teachingAssignmentId?: string;  // the TeachingAssignment created once allocated
  // The lending department's own declaration of when this faculty member is
  // already busy (their own department's classes) - expressed in the
  // REQUESTING section's own period numbering (see AssignmentRequestsPanel,
  // which shows each period's clock time so the lending side can pick the
  // right one), not the lending department's. Merged into loadTimetableContext's
  // busyFaculty so the requesting HOD's own "Add a subject" placement is
  // blocked at these cells exactly like a real double-booking - see
  // src/lib/timetable/loadContext.ts.
  // `year` is the course-year whose period numbering `period` is expressed in
  // (the lender picks it explicitly); absent on entries written before it was
  // stored, which are read in the requesting section's own numbering. Entries
  // for another year are mapped by clock time - see lib/timetable/declaredBusy.ts.
  busyPeriods?: { day: DayOfWeek; period: number; year?: number }[];
  // A request may be fulfilled by MORE THAN ONE faculty (the lender allocates one,
  // marks their busy periods, adds another, ...). `allocations` holds every one;
  // `allocatedFacultyId/Name`, `teachingAssignmentId` and `busyPeriods` above keep
  // mirroring the FIRST, so a request allocated before this existed (single
  // faculty, no `allocations`) reads exactly as before - see
  // lib/teaching/requestAllocations.ts, which every reader goes through.
  // `allocatedFacultyIds` / `teachingAssignmentIds` are query helpers
  // (array-contains) kept in step with `allocations`.
  allocations?: RequestAllocation[];
  allocatedFacultyIds?: string[];
  teachingAssignmentIds?: string[];
  // The lending side is done with the busy-periods step: set by "Notify &
  // close" (notify_timetable_updated), cleared by "Edit" (reopen_busy_periods).
  // While closed the declared periods are view-only; they keep blocking the
  // requester's placement either way. Absent = still open.
  busyClosed?: boolean;
  busyClosedAt?: Timestamp;
  declineReason?: string;
  // A Replace Faculty request (another department's faculty takes over an EXISTING assignment): the
  // assignment and who teaches it now, the faculty the requester picked, and why. Accepting it moves
  // that same assignment to the allocated faculty (lib/teaching/replaceFaculty.ts) - nothing new is created.
  replaceAssignmentId?: string;
  replaceFromFacultyId?: string;
  replaceFromFacultyName?: string;
  proposedFacultyId?: string;
  proposedFacultyName?: string;
  reason?: string;
  replacedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Timetable Slot ───────────────────────────────────────────────────────────

export type DayOfWeek = "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT";

export const DAY_LABELS: Record<DayOfWeek, string> = {
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
};

// How a slot got here. MANUAL slots come from the per-faculty "Weekly Schedule"
// grid in TeachingAssignmentsEditor and are treated as PINNED: the generator
// schedules around them and publishing never deletes them. GENERATED slots are
// produced by the solver and are replaced wholesale on each publish.
export type TimetableSlotSource = "MANUAL" | "GENERATED";

export interface TimetableSlot {
  /** Set on a Honors / Minor class's period (lib/programmes). */
  programme?: "HONORS" | "MINOR";
  id: string;
  collegeId: string;
  department: string;
  assignmentId: string;
  facultyId: string;
  facultyName: string;
  courseId: string;
  year: number;
  sectionId: string;
  subjectId: string;
  subjectName: string;
  day: DayOfWeek;
  periodNumber: number;         // resolved against that course-year's CourseYearTiming for clock time
  classroom?: string;
  /**
   * The lab this period is held in (colleges/{id}/labs/{labId}), set for a practical period the HOD placed in a lab.
   * `classroom` then holds the lab's display name ("C-307 Data Analytics Lab") so every timetable view shows it
   * unchanged; `labId` is what the weekly lab view and the clash check read. Absent on every ordinary period.
   */
  labId?: string;
  /** Display-only, attached on read from the slot's TeachingAssignment.cellColor - never stored on the slot. */
  cellColor?: string;
  // Free-text lab sub-group label (e.g. "Batch 1") for a PRACTICAL subject
  // split across parallel sessions - set only at creation time, via the
  // per-row "Lab Batch" field in TeachingAssignmentsEditor (see
  // teaching-assignments/route.ts POST and timetable-slots/route.ts POST).
  // Two rows sharing the same section+day+period with different labBatch
  // values are a deliberate split period (see StagedSlot.allowSplit) - there
  // is no dedicated batch-scheduling logic, this is purely a display label
  // MANUAL slots carry through untouched. Never set by the generator/publish
  // flow, which has no concept of batches.
  labBatch?: string;
  // Set only by the flexible-cell dialog: this slot's own `labBatch` wins over the faculty's default batch
  // (sectionLabBatchSettings.batchByFaculty), so one faculty can take Batch 1 one day and Batch 2 on another.
  batchPinned?: boolean;
  /** A Counselling period's counsellor (login uid), stamped by lib/counselling: each takes their own students. */
  counsellorUid?: string;
  // Set only by the flexible-cell dialog: the mid exam (1, 2, ...) whose teaching stretch this slot is in force
  // for - from the end of the previous mid (or the semester start) to the day before this mid begins (see
  // lib/timetable/slotScope.ts). Absent = the whole semester, as every slot always was.
  midScope?: number;
  // The "w.e.f" date entered when this slot was published (YYYY-MM-DD); printed
  // on the timetable's title line. Absent on slots published before it was asked.
  effectiveDate?: string;
  /** Merged with the NEXT period into one cell (chosen in the timetable editor; carried from the draft on publish). */
  mergeWithNext?: boolean;
  /** Which of the subject's short codes this period shows (picked when it was placed). */
  displayCode?: string;
  /** An elective batch's period (placed once for every section its students sit in): attendance, the student timetable
   *  and marks read these. Only the pinned placement (timetable-slots POST) writes them - never the draft / publish. */
  electiveGroupId?: string;
  electiveBatch?: string;
  source?: TimetableSlotSource; // absent on rows written before this field existed - treat as MANUAL
  isPinned?: boolean;
  // Which of the course-year's configured semesters (CourseYearTiming.
  // semesters) this slot was published/placed under - null/absent when that
  // course-year has no semesters configured at all. Set either at publish
  // time (see publish/route.ts, from lib/college/semester.ts's
  // resolveCurrentSemester) or - for a slot booked directly through Teaching
  // Assignments rather than the auto-generator - at creation time from
  // whichever semester the HOD had picked there (see
  // teaching-assignments/route.ts POST); not otherwise user-editable. A
  // prior semester's slots are never deleted on the next publish (see
  // matchesCurrentSemester's own doc-comment) - they stay in Firestore as
  // history, just excluded from every live "current timetable" read.
  semester?: number | null;
  // Which calendar academic session (e.g. "2026-27") this slot was
  // published/placed under - see lib/college/academicSession.ts's
  // currentTimetableAcademicYear. Absent on a slot written before this field
  // existed. A Section is a fixed year-slot a new cohort occupies every
  // session (see Section.batch), so without this a new cohort's published
  // timetable would be indistinguishable from - and previously WOULD have
  // silently deleted, see publish/route.ts's staleGenerated filter - the
  // previous cohort's own slots for the exact same sectionId/courseId/year.
  // Never deleted on a later session's publish; excluded from every live
  // "current timetable" read the same way a prior semester's slots are (see
  // matchesCurrentAcademicYear) - this is what Timetable History reads.
  academicYear?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;

  // Attached at read time only (never persisted on the doc itself) when this
  // slot's own day, within the currently-displayed week, has an APPROVED
  // leave's PeriodSubstitution covering it - see lib/leave/periodCoverage.ts's
  // getActiveSubstitutionsForDates, applied by GET college/timetable-slots,
  // college/class-leader/timetable, and college/teaching-assignments. Absent
  // for a slot nobody's covering this week even if `day` matches.
  substituteFacultyId?: string;
  substituteFacultyName?: string;
  substituteForName?: string; // the regularly-scheduled faculty's name, on leave that day
  // The actual calendar date (YYYY-MM-DD) this substitution applies to - the
  // overlay window now looks past the current week (see
  // getActiveSubstitutionsForDates), so this may be a future date rather
  // than "today's occurrence of this weekday"; the UI shows it so a
  // heads-up for next week's Tuesday, say, isn't mistaken for a permanent
  // reassignment of every Tuesday.
  substituteDate?: string;
  // Joined from the Subject doc at read time only (never persisted on this
  // doc itself), the same way the class-leader Timetable route already did
  // for its own Theory/Lab filter - GET college/timetable-slots and GET
  // college/teaching-assignments both attach it now too, so every read-only
  // timetable view can filter by Theory vs Practical without a second fetch.
  subjectType?: SubjectType;
  /** Written by overlay features (counselling, CRT). Absent on ordinary periods. */
  kind?: "COUNSELLING" | "CRT";
  /** A CRT slot that takes its cell over (lib/timetable/overlay.ts), from `replacesFrom`. */
  replacesInTimetable?: boolean;
  replacesFrom?: string;
  /** CRT overlay: the slot of the regular subject in the same cell, and who takes the attendance. */
  hostSlotId?: string;
  hostAssignmentId?: string;
  markerUid?: string;
  markerType?: "FACULTY" | "STAFF";
  /** CRT overlay: the period is active only from / to these dates (YYYY-MM-DD), inclusive. */
  activeFrom?: string;
  activeTo?: string;
}

// ─── Timetable Rules ──────────────────────────────────────────────────────────
// Per-college scheduling constraints, stored at
// colleges/{collegeId}/settings/timetableRules. Rules differ college to college,
// so nothing here is hard-coded in the solver - DEFAULT_TIMETABLE_RULES is only
// the starting point shown before anyone configures them.
//
// The first four are HARD constraints: the solver fails (with diagnostics)
// rather than violate them. The `prefer*` flags are soft - used only to rank
// otherwise-valid placements.

export interface TimetableRules {
  workingDays: DayOfWeek[];
  /** No longer enforced - a faculty member may teach any number of periods in a day. Kept so stored rules docs still type-check. */
  maxPeriodsPerFacultyPerDay: number;
  /** No longer enforced - a faculty member may teach any number of back-to-back periods. Kept so stored rules docs still type-check. */
  maxConsecutivePeriodsPerFaculty: number;
  /** No longer enforced - a subject may repeat any number of times in a day. Kept so stored rules docs still type-check. */
  maxPeriodsPerSubjectPerDay: number;
  /** Contiguous periods a THEORY subject occupies when placed (default 1). */
  theoryBlockSize?: number;
  /** Contiguous periods a PRACTICAL subject occupies (e.g. a 3-hour lab). */
  labBlockSize: number;
  /** Per-subject overrides of the above, keyed by subjectBlockKey(). */
  subjectBlockSizes?: Record<string, number>;
  /** When false, a lab block may not straddle lunch or a short break. */
  allowLabAcrossBreaks: boolean;
  // Soft preferences
  preferTheoryInMorning: boolean;
  spreadSubjectsAcrossWeek: boolean;
  updatedAt?: Timestamp;
  updatedByName?: string;
}

export const DEFAULT_TIMETABLE_RULES: TimetableRules = {
  workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
  maxPeriodsPerFacultyPerDay: 4,
  maxConsecutivePeriodsPerFaculty: 3,
  maxPeriodsPerSubjectPerDay: 1,
  theoryBlockSize: 1,
  labBlockSize: 3,
  allowLabAcrossBreaks: false,
  preferTheoryInMorning: true,
  spreadSubjectsAcrossWeek: true,
};

// ─── Timetable Draft ──────────────────────────────────────────────────────────
// doc path: colleges/{collegeId}/timetableDrafts/{sectionId}
//
// Drafts deliberately live OUTSIDE the `timetableSlots` collection. The Class
// Leader route (api/college/class-leader/timetable) and the faculty view
// (panel/teaching) read timetableSlots directly with no published/unpublished
// filter, so writing a draft there would expose a half-finished timetable to
// students and faculty the moment it is generated. Only `publish` materialises
// a draft into timetableSlots.

export type TimetableDraftStatus = "DRAFT" | "PUBLISHED";

/** A proposed placement. Mirrors the fields of TimetableSlot needed to
 *  materialise one, without the server-assigned id/timestamps. */
export interface DraftSlot {
  assignmentId: string;
  facultyId: string;
  facultyName: string;
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  subjectType: SubjectType;
  /** The subject's curriculum category (OEC / PEC lift the two-subject cap of a cell). Absent on older drafts. */
  subjectCategory?: string;
  day: DayOfWeek;
  periodNumber: number;
  /** True for the 2nd..Nth period of a lab block - kept together when moved. */
  isBlockContinuation?: boolean;
  /** Set by "Merge cells": this period is drawn as ONE cell with the next period (same subject). */
  mergeWithNext?: boolean;
  /** Which of the subject's short codes this period shows (picked when it was placed). */
  displayCode?: string;
  /** Lab batch / mid scope of this period - see the same fields on TimetableSlot. Carried through publish. */
  labBatch?: string;
  batchPinned?: boolean;
  midScope?: number;
  /** The lab this period is held in (see TimetableSlot.labId). Only the id is kept here; publish reads the lab's current name. */
  labId?: string;
}

export interface TimetableDraft {
  // == sectionId when the course-year has no semesters configured (or never
  // did) - `${sectionId}_sem${semester}` once it does, one draft per
  // semester so building Semester 2 never clobbers Semester 1's own draft.
  // See timetable/draft/route.ts's draftDocId.
  id: string;
  collegeId: string;
  department: string;
  courseId: string;
  year: number;
  sectionId: string;
  sectionName: string;
  // Resolved once at draft-start time (lib/college/semester.ts's
  // resolveCurrentSemester) - null when the course-year has no semesters
  // configured. Carried onto every published TimetableSlot on publish.
  semester?: number | null;
  // Stamped at publish time (lib/college/academicSession.ts's
  // currentTimetableAcademicYear) - which cohort's session this published
  // draft belongs to. Absent on a draft still being worked on (only set once
  // it's actually gone live) and on any draft from before this field
  // existed. NOTE: unlike `semester`, this draft DOC ITSELF (see `id`'s own
  // doc-comment) is reused across academic sessions for the same section -
  // reopening "Edit" the following year starts from last year's published
  // slots as a seed and then overwrites this same doc on the next publish.
  // This field records which session is CURRENTLY live in it, not a history
  // of every session it's ever represented - past sessions' own published
  // TimetableSlots (which this field also gets stamped onto, and which are
  // never deleted by a later publish - see publish/route.ts) are the actual
  // source of Timetable History, not this doc.
  academicYear?: string;
  status: TimetableDraftStatus;
  slots: DraftSlot[];
  /**
   * Distinct facultyId of every slot in `slots`, kept in step with it by every
   * writer (timetable/draft POST/PATCH). Exists only so another section's
   * editor can find the drafts that involve a given faculty member without
   * reading every draft in the college (lib/timetable/loadContext.ts) -
   * `slots` is an array and can't be queried by faculty. Absent on drafts
   * written before it existed; scripts/backfill-timetable-draft-faculty-ids.mjs
   * stamps those, and only then does the reader start relying on it.
   */
  facultyIds?: string[];
  /** Human-readable notes from the solver - why it failed, or what it relaxed. */
  diagnostics: string[];
  generatedAt: Timestamp;
  generatedByName: string;
  publishedAt?: Timestamp;
  publishedByName?: string;
}

// ─── Internal Marks ───────────────────────────────────────────────────────────
// A faculty's internal-assessment marks for their own students, scoped to a
// (section, subject) they actively teach per TeachingAssignment. `examType` is
// picked explicitly by the faculty at entry time (independent of the subject's
// own SubjectType) since a single subject can carry both a theory and a lab
// internal. Doc id is deterministic —
// `${sectionId}_${subjectId}_${examType}_${assessmentName}_${studentId}` — so
// re-saving the same assessment upserts instead of duplicating rows.
// `department`/`facultyName` are denormalized from the TeachingAssignment at
// write time so the HOD oversight view can query/display without extra joins.

export type ExamType = "THEORY" | "LAB";

export const EXAM_TYPE_LABELS: Record<ExamType, string> = {
  THEORY: "Theory",
  LAB: "Lab",
};

export interface InternalMark {
  id: string;
  collegeId: string;
  department: string;
  facultyId: string;
  facultyName: string;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  examType: ExamType;
  assessmentName: string;   // e.g. "IA1", "IA2", "Assignment 1"
  maxMarks: number;
  marksObtained: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Workload Summary ─────────────────────────────────────────────────────────
// Computed aggregate of total hours assigned per faculty per semester

export interface WorkloadSummary {
  id: string;                   // `${facultyId}_${academicYear}_${semester}`
  collegeId: string;
  facultyId: string;
  facultyName: string;
  department: string;
  academicYear: string;
  semester: number;
  totalHoursPerWeek: number;
  theoryHours: number;
  practicalHours: number;
  tutorialHours: number;
  subjectCount: number;
  updatedAt: Timestamp;
}

// Whether one LAB (PRACTICAL subject) of one section runs batch by batch. The
// section's faculty incharge decides it per lab (Students -> Lab Batches). Two states only:
// `batchWise: false` = "no batch" (the default - a lab with no document is treated the same): the whole
// section attends that lab together, so the lab's periods ignore their batch label; `true` = batch-wise.
export interface SectionLabBatchSetting {
  id: string; // `${sectionId}_${subjectId}`
  collegeId: string;
  sectionId: string;
  subjectId: string;
  batchWise: boolean;
  // When batch-wise: which lab batch each of the lab's faculty takes (facultyMembers
  // doc id -> the batch label students carry in StudentRecord.labBatch), e.g.
  // Faculty A -> "Batch 1", Faculty B -> "Batch 2" (two faculty may also share a batch).
  // That faculty marks only that batch's students, whatever batch label the
  // timetable period itself carries. Absent/empty for a faculty = the period's own label.
  batchByFaculty?: Record<string, string>;
  // Periods where this lab runs beside another lab of the section (Physics lab + Chemistry lab in the same
  // period): the batch this lab takes in that period, decided by the class in-charge. Key `${day}_${periodNumber}`
  // (labPeriodKey). Wins over batchByFaculty, the period's own label and "no batch"; the same every week.
  batchByPeriod?: Record<string, string>;
  // Same idea when ONE lab is shared by two faculty in a period (each takes a batch, and they swap the next day):
  // `${day}_${periodNumber}` -> facultyMembers doc id -> batch. Wins over batchByPeriod for that faculty.
  batchByPeriodFaculty?: Record<string, Record<string, string>>;
  updatedBy: string;
  updatedAt: unknown;
}

// The dates each faculty of a LAB teaches it in one section, set by the section's faculty
// incharge: Faculty A from..to, Faculty B another from..to. Outside its own dates a faculty
// does not see the lab in their Teaching Load and cannot take its attendance. A faculty with
// no window teaches it throughout. Windows of two faculty of one lab may not overlap.
export interface LabFacultyWindow {
  from: string; // "YYYY-MM-DD", inclusive
  to: string;   // "YYYY-MM-DD", inclusive
}

export interface SectionLabFacultyWindows {
  id: string; // `${sectionId}_${subjectId}`
  collegeId: string;
  sectionId: string;
  subjectId: string;
  /** facultyMembers doc id -> that faculty's dates. */
  windowByFaculty: Record<string, LabFacultyWindow>;
  updatedBy: string;
  updatedAt: unknown;
}
