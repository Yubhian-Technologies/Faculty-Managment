import type { Firestore } from "firebase-admin/firestore";
import type { RecipientResolver } from "@/types";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { seatTitleOf } from "@/lib/roles/seatRoles";
import { postOnlyHolderUids } from "@/lib/roles/leadershipPosts";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import type { StudentRecord } from "@/types";

export interface RecipientContext {
  studentDepartment: string;
  /** Needed by the mentor / class in-charge resolvers. */
  studentId?: string;
}

// The one function every step/branch/issuer "who can act" question goes
// through - the abstraction that keeps transitions.ts/service.ts ignorant of
// WHERE a resolver's answer comes from (a code constant today; a Firestore
// config doc in a later phase would change only this function).
async function isActiveCollegeUser(db: Firestore, collegeId: string, uid: string): Promise<boolean> {
  if (!uid) return false;
  const u = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
  if (!u.exists || u.data()?.isActive === false) return false;
  const facSnap = await db.collection("colleges").doc(collegeId).collection("facultyMembers").where("userUid", "==", uid).limit(1).get();
  if (!facSnap.empty) {
    const status = (facSnap.docs[0].data() as { status?: string }).status;
    if (status === "RESIGNED" || status === "RETIRED" || status === "INACTIVE") return false;
  }
  return true;
}

export async function resolveRecipientUids(
  db: Firestore,
  collegeId: string,
  resolver: RecipientResolver,
  context: RecipientContext
): Promise<string[]> {
  if (resolver.kind === "ROLE") {
    const docs = await findUsersByRoles(db, collegeId, [resolver.role]);
    // A "Principal" step means the Principal, not the leadership posts that share the role.
    const skip = resolver.role === "PRINCIPAL" ? await postOnlyHolderUids(db, collegeId) : new Set<string>();
    return docs.map((d) => d.id).filter((id) => !skip.has(id));
  }
  if (resolver.kind === "USER") {
    return (await isActiveCollegeUser(db, collegeId, resolver.uid)) ? [resolver.uid] : [];
  }
  if (resolver.kind === "POST") {
    // A leadership or Vice Principal post: the person holding that seat now (it follows the post when the holder changes).
    const seats = await db.collection("colleges").doc(collegeId).collection("roleSeats").where("role", "in", ["PRINCIPAL", "VICE_PRINCIPAL"]).get();
    const uids: string[] = [];
    for (const d of seats.docs) {
      const seat = d.data() as { role: string; isActive?: boolean; label?: string; holderUid?: string | null };
      if (seat.isActive === false || !seat.holderUid || seatTitleOf(seat.role, seat.label) !== resolver.title) continue;
      if (await isActiveCollegeUser(db, collegeId, seat.holderUid)) uids.push(seat.holderUid);
    }
    return uids;
  }
  if (resolver.kind === "STUDENT_MENTOR" || resolver.kind === "CLASS_INCHARGE") {
    if (!context.studentId) return [];
    const snap = await db.collection("colleges").doc(collegeId).collection("students").doc(context.studentId).get();
    const student = snap.data() as StudentRecord | undefined;
    if (!student) return [];
    if (resolver.kind === "STUDENT_MENTOR") {
      return student.mentorUid && (await isActiveCollegeUser(db, collegeId, student.mentorUid)) ? [student.mentorUid] : [];
    }
    const section = await findCurrentSectionDoc(db, collegeId, student);
    const incharge = (section?.data() as { facultyInchargeUid?: string } | undefined)?.facultyInchargeUid;
    // Stored as the login uid, or (older data) the faculty record id - resolve either to the login.
    const uid = incharge ? await resolveLoginUidForFacultyMember(db, collegeId, incharge) : "";
    return uid && (await isActiveCollegeUser(db, collegeId, uid)) ? [uid] : [];
  }
  // STUDENT_DEPARTMENT_HOD: the HOD of THIS request's own student department -
  // never every HOD in the college. Resolved via the same department-scoping
  // helper leave/budget/studentPermissions already use, by checking every HOD
  // login's scope rather than trusting a single stored hodUid pointer (an HOD
  // can head more than one department, and a sub-HOD's scope differs from a
  // parent HOD's - see scope.ts's own doc-comments).
  //
  // Discovery goes through findUsersByRoles (not a raw role==="HOD" query) so
  // a faculty login holding the HOD SEAT (role e.g. "PANEL_MEMBER" with
  // seatRoles including "HOD") is found too - a raw primary-role query missed
  // every seat-held HOD, which was silently dropping every certificate
  // request off that department's HOD inbox.
  const hodDocs = await findUsersByRoles(db, collegeId, ["HOD"]);
  // The student's year decides between the branch's HOD and the department that runs its shared year.
  const studentSnap = context.studentId ? await db.collection("colleges").doc(collegeId).collection("students").doc(context.studentId).get() : null;
  const who = studentSnap?.data() as { year?: number; courseId?: string } | undefined;
  const uids: string[] = [];
  for (const doc of hodDocs) {
    const scope = await getHodDepartmentScope(db, collegeId, doc.id, { activeOnly: false });
    if (await hodOwnsYear(db, collegeId, scope, { department: context.studentDepartment, year: who?.year, courseId: who?.courseId })) uids.push(doc.id);
  }
  return uids;
}
