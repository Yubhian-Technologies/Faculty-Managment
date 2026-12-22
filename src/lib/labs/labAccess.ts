import type { Firestore } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import type { SessionPayload } from "@/lib/auth/verifySession";
import { editableDepartmentNames, facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";

// Who may see labs and who may change them. Reading is open to every signed-in college role (a lab's free slots are
// useful to students and faculty too); changing is the HOD's, within the departments they run, and the Principal / VP's
// across the college. The API is the enforcement - hiding the menu entry is only cosmetic.

export const LAB_READ_ROLES = [
  "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "PANEL_MEMBER", "COLLEGE_STAFF",
  "EXAM_CELL", "ACADEMICS", "STUDENT", "CLASS_LEADER", "SUPER_ADMIN",
] as const;
export const LAB_WRITE_ROLES = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL"] as const;

/** `all` = the whole college (Principal / VP); otherwise only the listed department names. */
export type DepartmentGrant = { all: true } | { all: false; departments: string[] };

/** The departments this login may CHANGE labs in. */
export async function writableDepartments(db: Firestore, session: Pick<SessionPayload, "role" | "uid" | "collegeId">): Promise<DepartmentGrant> {
  if (session.role !== "HOD") return { all: true };
  // activeOnly:false - the department is named explicitly on each request, so this is "do I have any authority
  // over it", not "what does the Working-as switcher show right now".
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
  return { all: false, departments: editableDepartmentNames(scope) };
}

/** The departments whose PEOPLE this login may put in a lab role (faculty never come from a managed branch). */
export async function pickablePeopleDepartments(db: Firestore, session: Pick<SessionPayload, "role" | "uid" | "collegeId">): Promise<DepartmentGrant> {
  if (session.role !== "HOD") return { all: true };
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
  return { all: false, departments: facultyManageableDepartmentNames(scope) };
}

export const grantAllows = (grant: DepartmentGrant, department: string): boolean => grant.all || grant.departments.includes(department);

export const FORBIDDEN_DEPARTMENT = "That department is not yours to manage.";

export const unauthorizedResponse = () =>
  NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });

export const serverErrorResponse = () =>
  NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });

/** Maps a guard's sentinel error to the 401 every route returns; null means "not a guard error". */
export function guardErrorResponse(err: unknown): NextResponse | null {
  return err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT") ? unauthorizedResponse() : null;
}
