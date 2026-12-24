import type { Firestore } from "firebase-admin/firestore";
import { isNonTeachingFaculty } from "@/lib/faculty/facultyGroup";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";

export const OFFICE_MANAGED_MESSAGE = "The College Office records attendance and leave for your faculty group.";

/**
 * True when this login is a plain faculty member of the College or Admin group: no check-in and no leave requests.
 * Seat holders (HOD, Principal ...) keep theirs, whatever their Employee Category.
 */
export async function isOfficeManaged(db: Firestore, collegeId: string, session: { uid: string; role: string }): Promise<boolean> {
  // Off until the college switches faculty groups on: nobody loses check-in or leave requests before then.
  if (session.role !== "PANEL_MEMBER" || !(await facultyGroupsOn(db, collegeId))) return false;
  const snap = await db.collection("colleges").doc(collegeId).collection("facultyMembers").where("userUid", "==", session.uid).limit(1).get();
  return isNonTeachingFaculty(snap.docs[0]?.data(), true); // the switch is on (checked above)
}
