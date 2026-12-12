import type { Firestore } from "firebase-admin/firestore";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import { inchargeCovers } from "@/lib/openElectives/enrollmentRules";
import type { StudentRecord } from "@/types";

// Who may enroll / place which students in an Open Elective: the HOD (own departments, the same scope as
// mentoring) or a Timetable Incharge (their department + year). Shared by the enrolment and group-slot routes.

type Cell = { departmentName: string; year: number };

async function inchargeCells(db: Firestore, collegeId: string, uid: string): Promise<Cell[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("timetableIncharges").where("uid", "==", uid).get();
  return snap.docs.map((d) => d.data() as Cell);
}

/** What this caller may enroll: a per-student check, plus the departments to list candidates from. */
export async function enrollAuthority(db: Firestore, collegeId: string, uid: string, role: string) {
  const cells = await inchargeCells(db, collegeId, uid);
  const hod = role === "HOD" ? await loadHodStudentScope(db, collegeId, uid) : null;
  const canEnroll = async (s: StudentRecord) =>
    inchargeCovers(cells, s) || (hod ? await hod.canAssign(s) : false);
  const departments = [...new Set([...cells.map((c) => c.departmentName), ...(hod?.scope.ownDepartmentNames ?? [])])];
  return { canEnroll, departments, any: departments.length > 0 };
}
