import type { Firestore } from "firebase-admin/firestore";
import { isHodOfItem, type DepartmentScopedItem } from "@/lib/departments/yearOwnership";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import type { StudentRecord } from "@/types";

// What the permission module needs to know about a student's SECTION: who approves for it and who represents it. The
// shared reads (students, year owners, a HOD's departments) live in lib/students and lib/departments/yearOwnership.

export type SectionOwner = { department: string; inchargeUid?: string };

/** The section this student represents as a Class Representative, or null when they are not one (or their section can't be resolved). */
export async function representedSectionOf(db: Firestore, collegeId: string, student: StudentRecord & { id: string }) {
  const sec = await findCurrentSectionDoc(db, collegeId, student);
  const data = sec?.data() as { department: string; name: string; year: number; classRepresentatives?: { studentId: string }[] } | undefined;
  return data?.classRepresentatives?.some((r) => r.studentId === student.id) ? data : null;
}

/** The department that actually owns the student's section (the approver's department), and its class incharge. */
export async function ownershipOf(db: Firestore, collegeId: string, s: StudentRecord, cache: Map<string, SectionOwner>): Promise<SectionOwner> {
  const key = `${s.department}|${s.secondaryDepartment ?? ""}|${s.section}|${s.year}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const sec = await findCurrentSectionDoc(db, collegeId, s);
  const data = sec?.data() as { department?: string; facultyInchargeUid?: string } | undefined;
  const out = { department: data?.department || s.department, inchargeUid: data?.facultyInchargeUid || undefined };
  // The approving department is the one that owns the section. If that is neither the student's own department nor their
  // core branch, the data is inconsistent and the request goes to a department the student isn't in - make that visible.
  if (out.department !== s.department && out.department !== s.secondaryDepartment) {
    console.warn(`[studentPermissions] routing to "${out.department}" for a student of "${s.department}"${s.secondaryDepartment ? ` / "${s.secondaryDepartment}"` : ""} (section ${s.section}, year ${s.year})`);
  }
  cache.set(key, out);
  return out;
}

/** Is this login an HOD for this request? */
export const headsRequest = (db: Firestore, collegeId: string, uid: string, roles: readonly string[], req: DepartmentScopedItem) =>
  isHodOfItem(db, collegeId, uid, roles, req);
