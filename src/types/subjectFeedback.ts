// Student feedback on faculty, subject-wise (lib/subjectFeedback). A form is opened for one or more teaching
// assignments (subject + section + faculty) by the HOD, the faculty themselves, or the Principal / VP for a
// college-wide round; students of those sections rate each subject on the college's question set.
//  - Named: the student's name + Regd. No are kept with their answers (the faculty sees them).
//  - Anonymous: answers are stored with NO student id / name / Regd. No and only the day; a separate receipt
//    (no answers) records that the student submitted, so nobody can submit twice and nobody can see who wrote what.

export type FeedbackFormKind = "HOD" | "FACULTY" | "COLLEGE";
export type FeedbackFormStatus = "OPEN" | "CLOSED";

export interface FeedbackQuestion {
  id: string;
  text: string;
  /** The heading it is asked and reported under (e.g. "Class Management"). */
  category?: string;
}

/** colleges/{c}/settings/subjectFeedback - the college's question set (each question rated 1-5). */
export interface FeedbackQuestionSet {
  questions: FeedbackQuestion[];
  version: number;
  updatedAt?: string;
  updatedByName?: string;
}

/** One teaching assignment a form covers. */
export interface FeedbackTarget {
  assignmentId: string;
  facultyId: string;
  facultyName: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  sectionId: string;
  sectionName: string;
  department: string;
  courseId: string;
  year: number;
  /** Printed on the feedback sheet; absent on forms opened before they were kept. */
  courseName?: string;
  semester?: number;
  /** Students in the section when the form was opened. */
  strength: number;
}

/** colleges/{c}/feedbackForms/{id} */
export interface FeedbackForm {
  id: string;
  kind: FeedbackFormKind;
  title: string;
  anonymous: boolean;
  questions: FeedbackQuestion[];
  targets: FeedbackTarget[];
  /** Section ids of the targets (array-contains lookup for students). */
  sectionIds: string[];
  /** Faculty ids of the targets (array-contains lookup for faculty). */
  facultyIds: string[];
  /** Departments of the targets (array-contains-any lookup for HODs). */
  departments: string[];
  /** YYYY-MM-DD, IST, inclusive. */
  opensOn: string;
  closesOn: string;
  status: FeedbackFormStatus;
  /** assignmentId -> students who submitted. */
  responded: Record<string, number>;
  openedBy: { uid: string; name: string; role: string };
  academicYear: string;
  history: { at: string; byUid: string; byName: string; action: string; note?: string | null }[];
  createdAt: string;
  updatedAt: string;
}

/** colleges/{c}/feedbackResponses/{randomId} */
export interface FeedbackResponse {
  formId: string;
  assignmentId: string;
  facultyId: string;
  sectionId: string;
  ratings: Record<string, number>;
  comment: string | null;
  /** YYYY-MM-DD only - never the time (an anonymous response must not be matchable to its receipt). */
  day: string;
  /** Named forms only. */
  student?: { id: string; rollNumber: string; name: string } | null;
}

/** What a viewer gets for one form + target. */
export interface FeedbackTargetSummary {
  formId: string;
  formTitle: string;
  kind: FeedbackFormKind;
  anonymous: boolean;
  status: FeedbackFormStatus;
  opensOn: string;
  closesOn: string;
  target: FeedbackTarget;
  responses: number;
  /** false = anonymous with too few answers to show (see MIN_ANONYMOUS_RESPONSES). */
  visible: boolean;
  academicYear: string;
  overall: number | null;
  /** Out of 100 (stars averaged and scaled): in total, per heading and per question. */
  score: number | null;
  categories: { name: string; score: number }[];
  questions: { id: string; text: string; category?: string; average: number | null; score: number | null; spread: number[] }[];
  comments: { text: string; student?: { rollNumber: string; name: string } | null }[];
  /** Named forms: each student's own ratings. */
  rows?: { rollNumber: string; name: string; ratings: Record<string, number>; average: number }[];
}
