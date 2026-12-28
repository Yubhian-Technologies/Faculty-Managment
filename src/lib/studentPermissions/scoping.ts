import type { Firestore } from "firebase-admin/firestore";
import type { RequestStatus, SearchSpec } from "@/lib/approvals";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { oversees, viewsCollege } from "./roles";
import { byOwnerDepartments, byScopes, spec, type PermissionFilter } from "./specs";
import type { ActingUser } from "./types";

// Department scoping, expressed as query filters. A HOD owns a request when
//   (a) its section's department is one of the HOD's true sub-departments (owned outright, whatever the year), or
//   (b) the department that answers for the students' YEAR (payload.ownerDepartment) is one of the HOD's own or child
//       departments - a shared first year belongs to the department that manages it, later years to the branch's HOD.
// That is exactly hodOwnsItem (departments/yearOwnership), but as two indexed filters, so a CSE HOD can never be sent a row of another
// department and no result has to be thrown away afterwards.

export interface HodOwnership { owned: string[]; children: string[]; editable: string[] }

/** `activeOnly`: narrow to the department picked in "Working as" (lists on the HOD pages); false = every department headed. */
export async function hodOwnership(db: Firestore, collegeId: string, uid: string, activeOnly = false): Promise<HodOwnership> {
  const scope = await getHodDepartmentScope(db, collegeId, uid, { activeOnly });
  const children = [...scope.childDepartmentNames];
  const owned = Array.from(new Set([...scope.ownDepartmentNames, ...children]));
  return { owned, children, editable: Array.from(new Set([...owned, ...scope.managedDepartmentNames])) };
}

/**
 * The specs whose union is "every request this login may oversee", each narrowed by `extra` (single-value filters only:
 * a spec carries one multi-value filter and the department filter already uses it) and an optional status.
 * Principal / Vice Principal / College Office: the whole college. HOD: their own and year-owned departments. Anyone else: none.
 */
export async function oversightSpecs(db: Firestore, user: ActingUser, extra: readonly PermissionFilter[] = [], status?: RequestStatus): Promise<SearchSpec[]> {
  if (oversees(user.roles) || viewsCollege(user.roles)) return [spec(extra, status)];
  if (!user.roles.includes("HOD")) return [];
  const own = await hodOwnership(db, user.collegeId, user.uid, !!user.hodActiveOnly);
  const out: SearchSpec[] = [];
  if (own.owned.length > 0) out.push(spec([byOwnerDepartments(own.owned), ...extra], status));
  if (own.children.length > 0) out.push(spec([byScopes(own.children), ...extra], status));
  return out;
}
