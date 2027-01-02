import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { LIBRARY_MODULES, type LibraryModule } from "@/lib/officeUnits/config";
import { loadUnitConfigs, unitHeadOf } from "@/lib/officeUnits/server";
import { coveredUids } from "@/lib/officeUnits/cover";

/** A login's own library modules, or null when they are not in the Library unit. */
async function ownLibraryModules(collegeId: string, uid: string): Promise<LibraryModule[] | null> {
  const db = getAdminDb();
  const unit = unitLabelForHeadRole("LIBRARY")!;
  const u = (await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get()).data() as { department?: string; isActive?: boolean } | undefined;
  if (!u || u.isActive === false || u.department !== unit) return null;
  const configs = await loadUnitConfigs(db, collegeId);
  const picked = configs[unit]?.access?.[uid];
  if (!picked || (await unitHeadOf(db, collegeId, unit, configs))?.uid === uid) return [...LIBRARY_MODULES];
  return picked;
}

/**
 * The library modules a login may use, or null for none. Everyone added to the Library unit has all of them until the
 * Librarian narrows it (Office Units > Library > Settings); the Unit Head keeps all. Someone covering for a colleague on
 * leave also has that colleague's modules while the leave runs (lib/officeUnits/cover.ts).
 */
export async function libraryModulesOf(collegeId: string, uid: string): Promise<LibraryModule[] | null> {
  const covered = await coveredUids(getAdminDb(), collegeId, uid);
  const lists = await Promise.all([uid, ...covered].map((who) => ownLibraryModules(collegeId, who)));
  const held = LIBRARY_MODULES.filter((m) => lists.some((list) => list?.includes(m)));
  return lists.every((list) => list === null) ? null : held;
}

/**
 * Books, loans and reservations: the Librarian (Library role), Principal / Vice Principal, and Library unit staff who
 * have one of `modules` (none named = any library module). Budget, staff and attendance stay with the Librarian.
 */
export async function requireLibraryDesk(...modules: LibraryModule[]) {
  const session = await requireCollegeMember("LIBRARY", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF");
  if (session.role === "COLLEGE_STAFF") {
    const mine = await libraryModulesOf(session.collegeId, session.uid);
    if (!mine?.some((m) => !modules.length || modules.includes(m))) throw new Error("UNAUTHORIZED");
  }
  return session;
}
