import type { Firestore } from "firebase-admin/firestore";
import { officeAccessRef } from "@/lib/attendance/officeCorrectionAccess";

// Who, among the HOD-level users of a department, should be TOLD about something that belongs to one HOD module.
//
// A Department Office delegate is found by the same "HOD" role lookup as the HOD, but their HOD gave them only some
// modules (departmentOfficeAccess/{department}: the department's `hrefs`, or the person's own `members.{uid}.hrefs`;
// none saved = every module). Someone given only attendance editing must not be sent student permission requests.
// The real HOD, and a login that is not a delegate, always get it. Notifications only: a delegate who opens the page
// anyway is judged by that page's own guard, as before.

export interface OfficeAccessDoc {
  hrefs?: string[] | null;
  members?: Record<string, { hrefs?: string[] | null } | undefined>;
}

export interface UserLike { role?: string; seatRoles?: string[]; department?: string; departments?: string[] }

/** Is this user a Department Office delegate (a dedicated office login, or a faculty member holding the seat)? */
export function isOfficeDelegate(u: UserLike): boolean {
  return u.role === "DEPARTMENT_OFFICE" || (u.seatRoles ?? []).includes("DEPARTMENT_OFFICE");
}

/** The pure rule: may this delegate use `href`, given the department's access document? */
export function delegateMayUse(access: OfficeAccessDoc | undefined, uid: string, href: string): boolean {
  const own = access?.members?.[uid]?.hrefs;
  const list = own ?? access?.hrefs ?? null; // their own list, else the department's, else unrestricted
  return list === null || list.includes(href);
}

/**
 * The uids among `docs` to notify for `href`: everyone who is not a delegate, and each delegate whose modules include it.
 * `owner` is the department the matter belongs to. One read of the access document per department (not per person).
 */
export async function recipientsForModule(
  db: Firestore, collegeId: string, docs: { id: string; data(): unknown }[], owner: string, href: string,
): Promise<string[]> {
  const accessByDept = new Map<string, Promise<OfficeAccessDoc | undefined>>();
  const accessOf = (dept: string) => {
    if (!accessByDept.has(dept)) accessByDept.set(dept, officeAccessRef(db, collegeId, dept).get().then((s) => s.data() as OfficeAccessDoc | undefined));
    return accessByDept.get(dept)!;
  };
  const out: string[] = [];
  for (const doc of docs) {
    const u = doc.data() as UserLike;
    if (!(u.department === owner || u.departments?.includes(owner))) continue;
    if (!isOfficeDelegate(u)) { out.push(doc.id); continue; }
    // The access document is kept under the delegate's own department.
    if (delegateMayUse(await accessOf(u.department ?? owner), doc.id, href)) out.push(doc.id);
  }
  return out;
}
