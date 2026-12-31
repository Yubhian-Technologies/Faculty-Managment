import { MAX_LAB_STAFF, type Lab, type LabRoleDefinition, type LabStaffAssignment } from "@/types";
import { roleAcceptsPerson } from "@/lib/labs/roles";

// Pure rules about a lab: what it is called, who may use it, and whether its staff list is valid. No Firestore here,
// so every rule is unit-tested and the routes only do I/O.

/** Names compare ignoring case and spacing, so "Data  Analytics Lab" and "data analytics lab" are one lab. */
export function normalizeLabName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}
export const labNameKey = (name: string): string => normalizeLabName(name).toLowerCase();

/** Owner first, then each shared department once. The shape `Lab.visibleTo` stores. */
export function computeVisibleTo(department: string, sharedWith: readonly string[]): string[] {
  return Array.from(new Set([department, ...sharedWith.filter((d) => d && d !== department)]));
}

/** `sharedWith` without the owner, blanks and repeats. */
export function cleanSharedWith(department: string, sharedWith: readonly string[]): string[] {
  return computeVisibleTo(department, sharedWith).slice(1);
}

/** True when a department may put a lab in its timetable: it owns the lab or the lab is shared with it. */
export function labUsableBy(lab: Pick<Lab, "department" | "sharedWith" | "isActive">, departments: readonly string[]): boolean {
  if (!lab.isActive) return false;
  return departments.includes(lab.department) || lab.sharedWith.some((d) => departments.includes(d));
}

export type StaffValidation = { ok: true; staff: LabStaffAssignment[] } | { ok: false; error: string };

interface StaffInput {
  roleKey?: string;
  personType?: string;
  personId?: string;
  personName?: string;
}

/**
 * Checks a lab's staff list against its department's roles: the role must exist, the person must be of a kind the
 * role accepts, and nobody holds the same role twice. The label is copied from the role so the list still reads
 * correctly if the role is later removed.
 */
export function validateStaff(input: readonly StaffInput[], roles: readonly LabRoleDefinition[]): StaffValidation {
  if (input.length > MAX_LAB_STAFF) return { ok: false, error: `A lab can have at most ${MAX_LAB_STAFF} staff entries.` };
  const byKey = new Map(roles.map((r) => [r.key, r]));
  const seen = new Set<string>();
  const staff: LabStaffAssignment[] = [];
  for (const s of input) {
    const role = s.roleKey ? byKey.get(s.roleKey) : undefined;
    if (!role) return { ok: false, error: "A staff entry names a role that this department does not have." };
    if (s.personType !== "FACULTY" && s.personType !== "SUPPORTING_STAFF") return { ok: false, error: `Select a person for ${role.label}.` };
    if (!s.personId) return { ok: false, error: `Select a person for ${role.label}.` };
    if (!roleAcceptsPerson(role, s.personType)) {
      return { ok: false, error: `${role.label} is for ${role.allows === "FACULTY" ? "Faculty" : "Supporting Staff"} only.` };
    }
    const id = `${role.key}|${s.personType}|${s.personId}`;
    if (seen.has(id)) return { ok: false, error: `${s.personName || "A person"} is listed twice as ${role.label}.` };
    seen.add(id);
    staff.push({ roleKey: role.key, roleLabel: role.label, personType: s.personType, personId: s.personId, personName: (s.personName ?? "").trim() });
  }
  return { ok: true, staff };
}

/** The labs that name this person in any role - "my labs" for someone who looks after them. */
export function labsStaffedBy<T extends Pick<Lab, "staff">>(labs: readonly T[], personType: LabStaffAssignment["personType"], personId: string): T[] {
  return labs.filter((l) => l.staff.some((s) => s.personType === personType && s.personId === personId));
}

/** A short room-plus-name label for timetables ("C-307 Data Analytics Lab"), stored on each slot as `classroom`. */
export function labDisplayName(lab: Pick<Lab, "name" | "roomCode">): string {
  return lab.roomCode?.trim() ? `${lab.roomCode.trim()} ${lab.name}` : lab.name;
}
