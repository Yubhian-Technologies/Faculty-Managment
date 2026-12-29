// Exam fees: the Exam Cell releases a notification (course, year, semester, exam type) with a fee per
// subject and a last date; students tick their subjects and pay online (lib/examFees).
//
//   colleges/{c}/settings/examFee                       { enabled } - set by the Super Admin
//   colleges/{c}/paymentSettings/examCcavenue           the exam fee CCAvenue account (CcavenueSettings)
//   colleges/{c}/examNotifications/{id}                 one released (or draft) notification
//   colleges/{c}/examRegistrations/{notification}__{student}   what a student has paid for
import type { ExamResultType } from "./examResults";

export type ExamFeeStatus = "DRAFT" | "PUBLISHED" | "CLOSED";

export interface ExamFeeSlab {
  /** Last day of this slab, "YYYY-MM-DD" (IST, inclusive). */
  lastDate: string;
  /** Fine in whole rupees for a payment made after the previous last date and up to this one. */
  fine: number;
}

export interface ExamFeeSubject {
  subjectId: string;
  code: string;
  name: string;
  /** Whole rupees; 0 = not priced yet (cannot be paid). */
  fee: number;
  /** False = no exam fee for this subject in this notification (students don't see it). */
  offered: boolean;
  /** Branches (department names) whose list it came from. */
  branches: string[];
  elective?: "PROFESSIONAL" | "OPEN";
}

export interface ExamFeeCircular {
  url: string;
  /** Storage path, to remove the file when it is replaced or removed. */
  path: string;
  name: string;
  size: number;
  uploadedAt: string;
  uploadedByName: string;
}

export interface ExamFeeNotification {
  id: string;
  collegeId: string;
  title: string;
  instructions: string;
  /** The Exam Cell's declaration the student must tick before paying ("" / missing = none). Editable after release. */
  declaration?: string;
  /** The printed circular (PDF) the Exam Cell attached; students open it from Exam Fees. Can be added, replaced or removed any time. */
  circular?: ExamFeeCircular | null;
  /** When the Exam Cell last sent a payment reminder to the pending students (at most once every 6 hours). */
  lastRemindedAt?: string | null;
  courseKey: string;
  courseName: string;
  courseIds: string[];
  year: number;
  semester: number;
  /** "" = every regulation. */
  regulation: string;
  /** Empty = every branch. */
  branches: string[];
  examType: ExamResultType;
  /** Month of the exam, "YYYY-MM". */
  examMonth: string;
  /** REVALUATION only: the published exam being revalued. */
  target?: { examType: "REGULAR" | "SUPPLEMENTARY"; examHeld: string };
  /** Last day without a fine, "YYYY-MM-DD". */
  lastDate: string;
  slabs: ExamFeeSlab[];
  subjects: ExamFeeSubject[];
  status: ExamFeeStatus;
  /** Subjects someone has paid for: their fee can no longer change. */
  paidSubjectIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string | null;
}

export interface ExamFeeItem {
  subjectId: string;
  code: string;
  name: string;
  fee: number;
}

export interface ExamFeePaidSubject extends ExamFeeItem {
  paymentId: string;
  receiptNo: string;
  paidAt: string;
}

export interface ExamFeeRegistrationPayment {
  paymentId: string;
  receiptNo: string;
  amount: number;
  fine: number;
  subjectIds: string[];
  at: string;
  refundedAt?: string;
}

export interface ExamRegistration {
  id: string;
  collegeId: string;
  notificationId: string;
  studentId: string;
  studentUid: string;
  rollNumber: string;
  name: string;
  branch: string;
  paid: Record<string, ExamFeePaidSubject>;
  finePaid: number;
  payments: ExamFeeRegistrationPayment[];
  /** Set by the Exam Cell: this student cannot pay. */
  blocked?: { reason: string; byName: string; at: string } | null;
  /** Added by the Exam Cell: payable even if the lists don't give them to this student. */
  extraSubjectIds?: string[];
  updatedAt: string;
}
