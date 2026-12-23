import type { Firestore } from "firebase-admin/firestore";
import { isReadOnlyFacultyStatus, READ_ONLY_FACULTY_STATUSES } from "@/lib/auth/readOnlyAccess";
import { FACULTY_STATUS_LABELS, isFacultyAvailable } from "@/types";

/**
 * Whether this login's linked faculty record (facultyMembers.userUid == uid) is
 * RESIGNED or RETIRED. facultyMembers.status is the only source of truth.
 *
 * One single-field equality query (served by the automatic index), limit 1 - one
 * document read. Throws if Firestore fails; the caller decides the fail-closed
 * behaviour (see liveRoles.ts). A login with no linked faculty record is simply
 * not read-only.
 */
export async function isFacultyExited(db: Firestore, collegeId: string, uid: string): Promise<boolean> {
  const snap = await db
    .collection("colleges").doc(collegeId)
    .collection("facultyMembers")
    .where("userUid", "==", uid)
    .limit(1)
    .get();
  if (snap.empty) return false;
  return isReadOnlyFacultyStatus((snap.docs[0].data() as { status?: unknown }).status);
}

/**
 * Logins of every RESIGNED/RETIRED faculty member in the college - for the "who can I pick?" lists only
 * (Department Office, Sub-HOD, Leave Handover, Role Assignments), which must not offer someone who can no
 * longer be given a post. One query (status in [...]), never a per-person read. Throws if Firestore fails.
 */
export async function exitedFacultyUids(db: Firestore, collegeId: string): Promise<Set<string>> {
  const snap = await db
    .collection("colleges").doc(collegeId)
    .collection("facultyMembers")
    .where("status", "in", [...READ_ONLY_FACULTY_STATUSES])
    .get();
  const uids = new Set<string>();
  for (const d of snap.docs) {
    const uid = (d.data() as { userUid?: unknown }).userUid;
    if (typeof uid === "string" && uid) uids.add(uid);
  }
  return uids;
}

/**
 * exitedFacultyUids, but a lookup failure means "exclude nobody": a picker would rather show everyone (the
 * server still refuses the appointment itself - see lib/roles/seatEligibility.ts) than hide people by mistake.
 */
export async function exitedFacultyUidsOrNone(db: Firestore, collegeId: string): Promise<Set<string>> {
  try { return await exitedFacultyUids(db, collegeId); }
  catch (e) { console.error("[exitedFacultyUids] lookup failed - not filtering the picker:", e); return new Set(); }
}

/**
 * Logins of every faculty member who is not working now (any status but Active / Retainership) - attendance
 * rosters and figures leave them out. A login with no status on record is kept, and a failed lookup excludes
 * nobody.
 */
export async function unavailableFacultyUidsOrNone(db: Firestore, collegeId: string): Promise<Set<string>> {
  try {
    const statuses = Object.keys(FACULTY_STATUS_LABELS).filter((s) => !isFacultyAvailable(s));
    const snap = await db.collection("colleges").doc(collegeId).collection("facultyMembers").where("status", "in", statuses).get();
    return new Set(snap.docs.map((d) => (d.data() as { userUid?: unknown }).userUid).filter((u): u is string => typeof u === "string" && !!u));
  } catch (e) {
    console.error("[unavailableFacultyUids] lookup failed - not filtering:", e);
    return new Set();
  }
}

/**
 * Whether this STUDENT login's student record (students.uid == uid) is DETAINED - its login is read-only until the
 * student is placed in a junior batch (lib/auth/liveRoles.ts). One single-field query, limit 1. Throws if Firestore
 * fails; the caller decides.
 */
export async function isStudentDetained(db: Firestore, collegeId: string, uid: string): Promise<boolean> {
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("uid", "==", uid).limit(1).get();
  return !snap.empty && (snap.docs[0].data() as { status?: unknown }).status === "DETAINED";
}
