import type { Firestore } from "firebase-admin/firestore";

export interface ReporterId { label: "Regd. No" | "Employee ID"; number: string }

/**
 * The reporter's Regd. No (a student) or Employee ID (faculty / staff), read from their own records by the login's uid -
 * never typed by the person. Returns null when no record holds one (e.g. a login with no college).
 */
export async function resolveReporterId(db: Firestore, session: { uid: string; role: string; realRole?: string; collegeId?: string }): Promise<ReporterId | null> {
  const collegeId = session.collegeId;
  if (!collegeId) return null;
  const college = db.collection("colleges").doc(collegeId);
  const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  if (session.role === "STUDENT" || session.role === "CLASS_LEADER") {
    const snap = await college.collection("students").where("uid", "==", session.uid).limit(1).get();
    const roll = trimmed(snap.docs[0]?.data().rollNumber);
    return roll ? { label: "Regd. No", number: roll } : null;
  }

  // Faculty record first (the Employee ID is kept there), then the login's own profile for other staff.
  const faculty = await college.collection("facultyMembers").where("userUid", "==", session.uid).limit(1).get();
  const fromFaculty = trimmed(faculty.docs[0]?.data().employeeId);
  if (fromFaculty) return { label: "Employee ID", number: fromFaculty };
  const user = await college.collection("users").doc(session.uid).get();
  const fromUser = trimmed(user.data()?.employeeId);
  return fromUser ? { label: "Employee ID", number: fromUser } : null;
}
