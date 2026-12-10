import type { Firestore } from "firebase-admin/firestore";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import type { StudentRecord } from "@/types";

// Who may download a student's Student Profile (the full record PDF):
//   HOD (incl. Department Office) - students of their departments (the mentoring scope, loadHodStudentScope)
//   the student's Mentor          - student.mentorUid
//   Principal / VP / College Admin - every student of the college (College Admin / Director normalize to PRINCIPAL)
//   T&P / Placement Department    - every student of the college
// Anyone else is told the student was not found (no probing).

export type ProfileViewer = "LEADERSHIP" | "PLACEMENT" | "HOD" | "MENTOR";
export const PROFILE_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER", "T_AND_P", "PLACEMENT_DEPT"] as const;

/** The pure rule: what the viewer is to this student, or null. `hodCanManage` is asked only when needed. */
export async function profileViewerOf(roles: readonly string[], isMentor: boolean, hodCanManage: () => Promise<boolean>): Promise<ProfileViewer | null> {
  const held = new Set(roles.map((r) => (r === "COLLEGE_ADMIN" || r === "DIRECTOR" ? "PRINCIPAL" : r === "DEPARTMENT_OFFICE" ? "HOD" : r)));
  if (held.has("PRINCIPAL") || held.has("VICE_PRINCIPAL")) return "LEADERSHIP";
  if (held.has("T_AND_P") || held.has("PLACEMENT_DEPT")) return "PLACEMENT";
  if (held.has("HOD") && (await hodCanManage())) return "HOD";
  if (isMentor) return "MENTOR";
  return null;
}

export async function canDownloadProfile(
  db: Firestore,
  session: { uid: string; role: string; realRole?: string; roles?: string[]; collegeId: string },
  student: Pick<StudentRecord, "department" | "year" | "courseId" | "mentorUid">,
): Promise<ProfileViewer | null> {
  const roles = [session.role, session.realRole, ...(session.roles ?? [])].filter((r): r is string => !!r);
  return profileViewerOf(roles, !!student.mentorUid && student.mentorUid === session.uid,
    async () => (await loadHodStudentScope(db, session.collegeId, session.uid)).canManage(student));
}
