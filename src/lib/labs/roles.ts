import { DEFAULT_LAB_ROLES, MAX_LAB_ROLES, type LabPersonType, type LabRoleDefinition } from "@/types";

// Lab roles are data, not code: a department starts with the defaults (Lab In-charge, Lab Programmer) and its HOD
// can add, rename or remove roles. This module is the one place that knows what a valid role list looks like.

const MAX_LABEL_LENGTH = 40;
const ALLOWED: ReadonlySet<string> = new Set(["FACULTY", "SUPPORTING_STAFF", "ANY"]);

/** The roles a department uses: its saved list, or the defaults while it has never customised them. */
export function resolveRoleDefinitions(stored: readonly LabRoleDefinition[] | null | undefined): LabRoleDefinition[] {
  const usable = (stored ?? []).filter((r) => r && r.key && r.label);
  return (usable.length > 0 ? usable : DEFAULT_LAB_ROLES).map((r) => ({ ...r }));
}

/** "Lab Assistant" -> "lab-assistant": the stable key a role keeps for life (renaming changes the label only). */
export function roleKeyFromLabel(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

type RoleInput = { key?: string; label?: string; allows?: string };
export type RoleValidation = { ok: true; roles: LabRoleDefinition[] } | { ok: false; error: string };

/**
 * Cleans a list typed into the settings screen. A role that already has a key keeps it (so people already holding it
 * stay attached); a new one gets a key from its label. Labels must be unique, ignoring case. At least one role is
 * required: a lab with no roles could never name anyone.
 */
export function validateRoleDefinitions(input: readonly RoleInput[]): RoleValidation {
  if (input.length === 0) return { ok: false, error: "Keep at least one lab role." };
  if (input.length > MAX_LAB_ROLES) return { ok: false, error: `Add at most ${MAX_LAB_ROLES} lab roles.` };

  const roles: LabRoleDefinition[] = [];
  const labels = new Set<string>();
  const keys = new Set<string>();
  for (const r of input) {
    const label = (r.label ?? "").trim().replace(/\s+/g, " ");
    if (!label) return { ok: false, error: "Enter a name for every lab role." };
    if (label.length > MAX_LABEL_LENGTH) return { ok: false, error: `A lab role name can be at most ${MAX_LABEL_LENGTH} characters.` };
    const lower = label.toLowerCase();
    if (labels.has(lower)) return { ok: false, error: `"${label}" is listed twice. Role names must be different.` };
    labels.add(lower);

    const allows = r.allows && ALLOWED.has(r.allows) ? (r.allows as LabPersonType | "ANY") : "ANY";
    let key = (r.key ?? "").trim() || roleKeyFromLabel(label);
    if (!key) return { ok: false, error: `"${label}" needs at least one letter or number.` };
    // Two new roles can slug to the same key ("Lab-Tech" and "Lab Tech"): number the later one.
    for (let n = 2; keys.has(key); n++) key = `${roleKeyFromLabel(label)}-${n}`;
    keys.add(key);
    roles.push({ key, label, allows });
  }
  return { ok: true, roles };
}

/** True when `personType` may hold `role` (a role set to ANY accepts both). */
export function roleAcceptsPerson(role: LabRoleDefinition, personType: LabPersonType): boolean {
  return role.allows === "ANY" || role.allows === personType;
}
