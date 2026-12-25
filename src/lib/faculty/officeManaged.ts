import type { Firestore } from "firebase-admin/firestore";
import { isNonTeachingFaculty } from "@/lib/faculty/facultyGroup";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";

export const OFFICE_MANAGED_MESSAGE = "The College Office records attendance and leave for your staff group.";

/**
 * True when this login is a plain faculty member of the College or Admin group, or Admin-group supporting staff: no
 * check-in and no leave requests. Seat holders and unit heads (HOD, Principal, Library ...) keep theirs.
 */
export async function isOfficeManaged(db: Firestore, collegeId: string, session: { uid: string; role: string }): Promise<boolean> {
  const faculty = session.role === "PANEL_MEMBER";
  // Off until the college switches staff groups on: nobody loses check-in or leave requests before then.
  if ((!faculty && session.role !== "COLLEGE_STAFF") || !(await facultyGroupsOn(db, collegeId))) return false;
  const snap = await db.collection("colleges").doc(collegeId).collection(faculty ? "facultyMembers" : "supportingStaff")
    .where("userUid", "==", session.uid).limit(1).get();
  const record = snap.docs[0]?.data();
  if (faculty) return isNonTeachingFaculty(record, true); // the switch is on (checked above)
  return !!record && staffGroupOf(record) === "ADMIN";
}
