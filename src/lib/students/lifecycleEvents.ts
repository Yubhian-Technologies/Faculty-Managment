import type { Firestore } from "firebase-admin/firestore";
import type { LifecycleAction, LifecycleActor } from "@/lib/students/lifecycleServer";

// Append-only trail of every detain / place / discontinue / reinstate, one document per step:
// colleges/{c}/students/{id}/lifecycleEvents/{auto}. The student document only holds the LATEST step
// (detainedBy, discontinuedBy ...); this keeps the whole history - who, when, why, and where the
// student was - for audit, including after a student is reinstated and detained again.
// Stays under the student document through Permanent Deletion (lib/deletion), like departmentHistory.

export interface LifecycleEvent {
  action: LifecycleAction;
  at: Date;
  by: LifecycleActor;
  reason: string;
  statusFrom: string;
  statusTo: string;
  year: number;
  department: string;
  /** The section the student was in when it happened ("" = none). */
  section: string;
  /** PLACE only: the section they were placed in. */
  toSection?: string;
}

export function lifecycleEventEntry(db: Firestore, collegeId: string, studentId: string, event: LifecycleEvent) {
  const data: Record<string, unknown> = { ...event };
  if (data.toSection === undefined) delete data.toSection;
  return {
    ref: db.collection("colleges").doc(collegeId).collection("students").doc(studentId).collection("lifecycleEvents").doc(),
    data,
  };
}
