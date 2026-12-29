import type { Timestamp } from "firebase/firestore";
import type { ExamType } from "./teaching";

// ─── Exam Cell configuration ────────────────────────────────────────────────
// One document per (Course, Year, Branch, Exam Type) — the single source of
// truth for every subject taught under that course/year/branch's Internal/
// External maximum marks and how Internal marks break down into components.
// Deliberately NOT scoped to a subject: the Exam Cell sets one breakdown per
// Theory/Lab that applies to every subject of that kind in that
// course-year-branch (e.g. DSA, DBMS, ... all share the Theory one), mirroring
// the existing per-(courseId,year) CourseYearTiming doc id pattern. Theory and
// Lab are stored as two entirely separate documents (see `examType` and
// examConfigId in lib/exams/internalExamMarks.ts) - never merged into one.
// The Faculty Dashboard's Internal Exam module reads this live (never copies/
// snapshots it), so an Exam Cell edit is reflected there immediately with no
// faculty-side code change; which of the two documents it reads is resolved
// from the subject's own SubjectType (PRACTICAL -> Lab, everything else ->
// Theory - see subjectTypeToExamType), never picked by the faculty.

export interface ExamConfigComponent {
  id: string;
  name: string;
  maxMarks: number;
  description?: string;
  order: number;
  isActive: boolean;
  /**
   * A college that prepares question papers: this component's marks come from Mid N's paper - entered question by
   * question for descriptive parts (one total per objective part), then scaled to `maxMarks`. Absent = typed as one number.
   */
  midNumber?: number;
  /**
   * R26 Continuous Evaluation: this component's marks are the student's CEA unit marks added up and scaled to
   * `maxMarks` (lib/cea/marks.ts) - worked out by the server, never typed.
   */
  cea?: boolean;
  /**
   * With `midCombine: "BEST_80_20"`: this component is Mid I (1) or Mid II (2) of the pair the internal total takes as
   * Best x 0.8 + Least x 0.2 (lib/exams/midCombine.ts). Ignored under "ADD".
   */
  combineAs?: 1 | 2;
}

/**
 * How the two Mid components count in the internal total: ADD (missing = ADD, every component added up) or BEST_80_20
 * (the better of the two Mid components x 0.8 + the other x 0.2, the rest added on). Chosen with the breakdown.
 */
export type MidCombineRule = "ADD" | "BEST_80_20";

export type ExamConfigurationStatus = "ACTIVE" | "INACTIVE";

export interface ExamConfiguration {
  id: string; // == `${courseId}_year${year}_${examType}` — one configuration per course+year+examType (branch is implied by courseId)
  collegeId: string;
  courseId: string;
  courseName: string;
  department: string;
  year: number;
  // Absent on documents written before Theory/Lab were split into separate
  // configurations - such a legacy doc sits at the old `${courseId}_year${year}`
  // id, which current code never looks up, so it's effectively orphaned
  // rather than silently misread as one type or the other.
  examType?: ExamType;
  internalMaxMarks: number;
  externalMaxMarks: number;
  components: ExamConfigComponent[];
  midCombine?: MidCombineRule;
  status: ExamConfigurationStatus;
  createdBy: string;
  createdByName: string;
  updatedBy?: string;
  updatedByName?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// A named internal marks breakdown shared by a group of subjects (e.g. "Theory
// - no Quiz": Mid 25 + Assignment 5), used for those subjects in every branch
// instead of the branch + year configuration. A subject belongs to at most one
// category per exam type. colleges/{c}/examMarksCategories/{id}
export interface ExamMarksCategory {
  id: string;
  name: string;
  examType: ExamType;
  internalMaxMarks: number;
  externalMaxMarks: number;
  components: ExamConfigComponent[];
  midCombine?: MidCombineRule;
  subjectIds: string[];
  subjects: { id: string; code: string; name: string; regulation: string }[];
  updatedBy: string;
  updatedByName: string;
  updatedAt: Timestamp;
}
