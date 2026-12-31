import type { Firestore } from "firebase-admin/firestore";
import { officeAccessRef } from "@/lib/attendance/officeCorrectionAccess";
import { officeCatalogHrefs } from "./officeAccess";

// A Department Office holder the HOD limited to some modules (departmentOfficeAccess/{department}) is not told
// about the others. Someone who is also an HOD always is. A notification belongs to the module its link opens;
// one whose link is no module (the dashboard, the person's own leave, a shared page) is always sent.

export interface OfficeAccessDoc { hrefs?: string[] | null; members?: Record<string, { hrefs?: string[] | null }> }
type Holder = { role?: string; seatRoles?: string[]; department?: string };

/** The HOD module a link opens ("/hod/indents/1?x" -> "/hod/indents"), or null. */
export function moduleOfLink(link: string, modules: readonly string[]): string | null {
  const path = link.split(/[?#]/)[0];
  const hits = modules.filter((m) => path === m || path.startsWith(`${m}/`));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

const officeOnly = (user: Holder) => {
  const held = [user.role, ...(user.seatRoles ?? [])];
  return held.includes("DEPARTMENT_OFFICE") && !held.includes("HOD");
};

export function mayHearAbout(uid: string, user: Holder, access: OfficeAccessDoc | undefined, href: string): boolean {
  if (!officeOnly(user)) return true;
  // Their own list, else the department's; none saved = every module.
  const allowed = access?.members?.[uid]?.hrefs ?? access?.hrefs;
  return !allowed || allowed.includes(href);
}

/** Whether a notification with this link should reach this person. A failed lookup sends it. */
export async function officeMayReceive(db: Firestore, collegeId: string, uid: string, link: string | undefined): Promise<boolean> {
  if (!link?.startsWith("/hod/")) return true;
  try {
    const opened = moduleOfLink(link, officeCatalogHrefs());
    if (!opened) return true;
    const user = (await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get()).data() as Holder | undefined;
    if (!user?.department || !officeOnly(user)) return true;
    const access = (await officeAccessRef(db, collegeId, user.department).get()).data() as OfficeAccessDoc | undefined;
    return mayHearAbout(uid, user, access, opened);
  } catch {
    return true;
  }
}
