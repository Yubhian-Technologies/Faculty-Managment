import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError, applyConfigEdit } from "@/lib/approvals";
import type { ConfigEditor } from "@/lib/approvals";
import { appendPermissionAudit } from "./audit";
import { loadPermissionConfig, savePermissionConfig } from "./configStore";
import { ownDepartmentsOf } from "@/lib/departments/yearOwnership";
import { clampLimits } from "./rules";
import { allowedStages, type ActingUser, type PermissionConfig } from "./types";

const isCollegeHead = (user: ActingUser) => user.roles.includes("PRINCIPAL") || user.roles.includes("VICE_PRINCIPAL"); // the Vice Principal edits like the Principal

// Use-cases for the routing configuration: who may edit it, and saving an edit.

/** Who the acting login is, for editing configuration: the Principal, or an HOD for their own departments. */
async function configEditor(db: Firestore, user: ActingUser): Promise<ConfigEditor> {
  if (isCollegeHead(user)) return { role: "PRINCIPAL" };
  if (user.roles.includes("HOD")) return { role: "HOD", departments: await ownDepartmentsOf(db, user) };
  throw new ApprovalError("FORBIDDEN", "Only the Principal, Vice Principal or an HOD can change this", 403);
}

/** What the acting login may edit, for the screen: everything (Principal), their own departments (HOD), or nothing. */
export async function describeEditor(db: Firestore, user: ActingUser): Promise<{ college: boolean; departments: string[] | "ALL" }> {
  if (isCollegeHead(user)) return { college: true, departments: "ALL" };
  if (user.roles.includes("HOD")) return { college: false, departments: await ownDepartmentsOf(db, user) };
  return { college: false, departments: [] };
}

/** The config as this login is allowed to see it (HODs see the college rules too, read-only). */
export const readConfig = (db: Firestore, user: ActingUser) => loadPermissionConfig(db, user.collegeId);

export async function writeConfig(db: Firestore, user: ActingUser, proposed: PermissionConfig): Promise<PermissionConfig> {
  const editor = await configEditor(db, user);
  const current = await loadPermissionConfig(db, user.collegeId);
  const next = applyConfigEdit(current, proposed, editor, allowedStages);
  // Keep limits in range, at college level and in every department override.
  if (next.college.limits) next.college = { ...next.college, limits: clampLimits(next.college.limits) };
  for (const [d, dc] of Object.entries(next.departments)) {
    if (dc.override?.limits) next.departments[d] = { ...dc, override: { ...dc.override, limits: clampLimits(dc.override.limits) } };
  }
  await checkSpecificFaculty(db, user.collegeId, next);
  const saved = await savePermissionConfig(db, user.collegeId, next, user.name);
  await appendPermissionAudit(db, user.collegeId, {
    requestId: "config", action: "HIERARCHY_CHANGED", actorUid: user.uid, actorName: user.name, actorRoles: [...user.roles],
    changes: { config: { from: { college: current.college, departments: current.departments }, to: { college: saved.college, departments: saved.departments } } },
  });
  return saved;
}

/**
 * A route that names the "Specific Faculty" level needs somebody chosen for it (in the department's rules, else the
 * college's), and that somebody must be an active login of this college.
 */
async function checkSpecificFaculty(db: Firestore, collegeId: string, config: PermissionConfig): Promise<void> {
  const usesIt = (routes: Record<string, Record<string, string[]>> | undefined) => Object.values(routes ?? {}).some((byType) => Object.values(byType).some((c) => c.includes("DELEGATED_FACULTY")));
  const collegeChoice = config.college.limits?.delegatedFaculty;
  const sets = [config.college, ...Object.values(config.departments).flatMap((d) => (d.override ? [d.override] : []))];
  const chosen = new Set<string>();
  for (const rs of sets) {
    const pick = rs.limits?.delegatedFaculty ?? collegeChoice;
    if (usesIt(rs.routes) && !pick?.uid) throw new ApprovalError("INVALID", "Select the faculty member for the Specific Faculty level.", 400);
    if (rs.limits?.delegatedFaculty?.uid) chosen.add(rs.limits.delegatedFaculty.uid);
  }
  for (const uid of chosen) {
    const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    if (!snap.exists || snap.data()?.isActive === false) throw new ApprovalError("INVALID", "The selected faculty member is not an active login of this college.", 400);
  }
}
