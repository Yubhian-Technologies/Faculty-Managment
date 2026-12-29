// Who a document reaches. Everything is read from the college's own data (users, students, supporting staff) -
// no role list or college detail is written down here beyond which roles count as teaching.

import type { Firestore } from "firebase-admin/firestore";
import type { RecipientSpec } from "@/types/officialDocument";
import { COLLEGE_LEVEL_ROLES } from "./rules";

// Roles that teach / lead teaching. Anyone else with a college login who is not a student is non-teaching.
export const TEACHING_ROLES = [
  "PANEL_MEMBER", "HOD", "DEPARTMENT_OFFICE", "DEAN", "PRINCIPAL", "VICE_PRINCIPAL", "SPECIAL_FACULTY",
];

const STUDENT_STATUSES_REACHED = new Set(["REGULAR", "DETAINED"]);

export interface ResolvedRecipients {
  uids: string[];
  /** Those of `uids` reached only as students: they get no stored notification (lib/studentNotices). */
  studentUids: string[];
  counts: { roles: number; teaching: number; supporting: number; students: number };
  /** Students the filters matched who have no login yet (cannot be reached in the app). */
  studentsWithoutLogin: number;
}

const inList = (list: string[], v: unknown) => list.length === 0 || (typeof v === "string" && list.includes(v));
/** A department choice filters department staff only; the Principal, Vice Principal and Dean belong to the whole college. */
const deptOk = (list: string[], role: string, v: unknown) => COLLEGE_LEVEL_ROLES.includes(role) || inList(list, v);

export async function resolveRecipients(db: Firestore, collegeId: string, spec: RecipientSpec): Promise<ResolvedRecipients> {
  const college = db.collection("colleges").doc(collegeId);
  const uids = new Set<string>();
  const counts = { roles: 0, teaching: 0, supporting: 0, students: 0 };
  let studentsWithoutLogin = 0;
  const studentUids: string[] = [];

  const needUsers = spec.roles.length > 0 || spec.staff.kind === "ALL" || spec.staff.kind === "TEACHING";
  if (needUsers) {
    const snap = await college.collection("users").get();
    for (const d of snap.docs) {
      const u = d.data() as { role?: string; seatRoles?: string[]; department?: string; isActive?: boolean };
      if (!u.role || u.role === "STUDENT" || u.isActive === false) continue;
      // A person is reached through every role they hold, a seat (HOD, Academics ...) as well as their login's own role -
      // the same roles their inbox is matched with (personMatches), so the bell and the inbox agree.
      const held = [u.role, ...(Array.isArray(u.seatRoles) ? u.seatRoles : [])];
      if (spec.roles.some((r) => held.includes(r))) { if (!uids.has(d.id)) counts.roles++; uids.add(d.id); }
      if (spec.staff.kind === "ALL" || spec.staff.kind === "TEACHING") {
        const hit = held.find((r) => (spec.staff.teachingRoles.length ? spec.staff.teachingRoles.includes(r) : TEACHING_ROLES.includes(r)) && deptOk(spec.staff.departments, r, u.department));
        if (hit) { if (!uids.has(d.id)) counts.teaching++; uids.add(d.id); }
      }
    }
  }

  if (spec.staff.kind === "ALL" || spec.staff.kind === "SUPPORTING") {
    const snap = await college.collection("supportingStaff").get();
    for (const d of snap.docs) {
      const s = d.data() as { userUid?: string; staffCategory?: string; department?: string; status?: string };
      if (!s.userUid) continue;
      if (s.status === "RESIGNED" || s.status === "RETIRED") continue;
      if (spec.staff.supportingCategory !== "ALL" && s.staffCategory !== spec.staff.supportingCategory) continue;
      if (!inList(spec.staff.departments, s.department)) continue;
      if (!uids.has(s.userUid)) counts.supporting++;
      uids.add(s.userUid);
    }
  }

  if (spec.students.enabled) {
    const f = spec.students;
    const snap = await college.collection("students").get();
    for (const d of snap.docs) {
      const s = d.data() as { uid?: string; status?: string; year?: number; department?: string; secondaryDepartment?: string; course?: string; hosteller?: boolean };
      if (!STUDENT_STATUSES_REACHED.has(s.status ?? "")) continue;
      if (f.years.length && !f.years.includes(Number(s.year))) continue;
      if (f.departments.length && !(f.departments.includes(s.department ?? "") || f.departments.includes(s.secondaryDepartment ?? ""))) continue;
      if (f.courses.length && !f.courses.includes(s.course ?? "")) continue;
      if (f.residence === "HOSTELLER" && s.hosteller !== true) continue;
      if (f.residence === "DAY_SCHOLAR" && s.hosteller === true) continue;
      if (!s.uid) { studentsWithoutLogin++; continue; }
      if (!uids.has(s.uid)) { counts.students++; studentUids.push(s.uid); }
      uids.add(s.uid);
    }
  }

  return { uids: Array.from(uids), studentUids, counts, studentsWithoutLogin };
}

/** Does a signed-in person fall under a recipient spec? Used for the inbox (cheap per-person check, no scan). */
export function personMatches(
  spec: RecipientSpec,
  p: { role: string; department?: string; kind: "STAFF" | "STUDENT"; student?: { year?: number; department?: string; secondaryDepartment?: string; course?: string; hosteller?: boolean }; supporting?: { staffCategory?: string; department?: string } },
): boolean {
  if (p.kind === "STUDENT") {
    const f = spec.students;
    if (!f.enabled) return false;
    const s = p.student ?? {};
    if (f.years.length && !f.years.includes(Number(s.year))) return false;
    if (f.departments.length && !(f.departments.includes(s.department ?? "") || f.departments.includes(s.secondaryDepartment ?? ""))) return false;
    if (f.courses.length && !f.courses.includes(s.course ?? "")) return false;
    if (f.residence === "HOSTELLER" && s.hosteller !== true) return false;
    if (f.residence === "DAY_SCHOLAR" && s.hosteller === true) return false;
    return true;
  }
  if (spec.roles.includes(p.role)) return true;
  const st = spec.staff;
  if ((st.kind === "ALL" || st.kind === "TEACHING") && (st.teachingRoles.length ? st.teachingRoles.includes(p.role) : TEACHING_ROLES.includes(p.role)) && deptOk(st.departments, p.role, p.department)) return true;
  if ((st.kind === "ALL" || st.kind === "SUPPORTING") && p.supporting) {
    if (st.supportingCategory === "ALL" || st.supportingCategory === p.supporting.staffCategory) {
      if (inList(st.departments, p.supporting.department)) return true;
    }
  }
  return false;
}
