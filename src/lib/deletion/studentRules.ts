import type { DocumentData, Firestore } from "firebase-admin/firestore";
import type { DeletionBlocker } from "@/lib/people/blockers";

/** What must be settled before a student can be deleted, in every college: a library book out, a refund due. */
export async function studentDeletionBlockers(db: Firestore, collegeId: string, studentId: string): Promise<DeletionBlocker[]> {
  const college = db.collection("colleges").doc(collegeId);
  const [loans, payments] = await Promise.all([
    college.collection("bookLoans").where("studentId", "==", studentId).where("status", "in", ["ACTIVE", "OVERDUE"]).get(),
    college.collection("payments").where("studentId", "==", studentId).get(),
  ]);
  const out: DeletionBlocker[] = loans.docs.map((d) => ({ label: "Library book not returned", detail: String(d.get("bookTitle") ?? "") }));
  const refunds = payments.docs.filter((d) => d.get("needsRefund") && d.get("status") !== "REFUNDED");
  if (refunds.length) out.push({ label: "Refund pending", detail: `${refunds.length} payment${refunds.length === 1 ? "" : "s"}` });
  return out;
}

/** A restored student goes back to their section, or to Unassigned when it is gone or has moved to another year. */
export async function placeRestoredStudent(db: Firestore, collegeId: string, data: DocumentData): Promise<DocumentData> {
  if (!data.section) return data;
  const sections = await db.collection("colleges").doc(collegeId).collection("sections").where("name", "==", data.section).where("year", "==", data.year).get();
  const stillThere = sections.docs.some((d) => {
    const s = d.data();
    const departments = [s.department, ...((s.secondaryDepartments as string[] | undefined) ?? [])];
    return (!data.courseId || !s.courseId || s.courseId === data.courseId)
      && (departments.includes(data.department) || departments.includes(data.secondaryDepartment));
  });
  return stillThere ? data : { ...data, section: "", labBatch: "" };
}
