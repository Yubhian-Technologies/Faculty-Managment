import { matchOption } from "@/lib/import/fieldConstraints";
import type { DesignationCategory } from "@/types";

const CATEGORY_LABELS: Record<DesignationCategory, string> = {
  FACULTY: "Faculty",
  TECHNICAL: "Technical",
  NON_TECHNICAL: "Non-Technical",
};

// The active designation names this college has curated for one category
// (colleges/{id}/designations - see DesignationCatalogCard). Fetched ONCE per
// caller (a single manual Add/Edit request, or once per whole CSV import
// rather than once per row) and handed to matchDesignation below - kept
// separate from it so a bulk import's per-row loop doesn't refetch the same
// catalog on every row.
export async function fetchActiveDesignationNames(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  category: DesignationCategory,
  // Given = only the designations open to that department (a designation with no `departmentNames` is open to all).
  department?: string
): Promise<string[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("designations")
    .where("category", "==", category).where("isActive", "==", true).get();
  return snap.docs
    .map((d) => d.data() as { name?: string; departmentNames?: string[] })
    .filter((d) => !department || designationOpenTo(d.departmentNames, department))
    .map((d) => d.name)
    .filter((n): n is string => !!n);
}

// A designation tagged with departments (Technical only) is open to those departments; untagged = open to all.
// `strict` (pickers): an untagged designation is open to nobody until it is assigned to a department.
export function designationOpenTo(departmentNames: string[] | undefined, department: string, strict = false): boolean {
  if (!departmentNames?.length) return !strict;
  const want = department.trim().toLowerCase();
  return departmentNames.some((n) => n.trim().toLowerCase() === want);
}

// Matches a raw designation string against an already-fetched catalog list -
// matchOption normalizes case/punctuation/spacing (so "assistant professor"
// and "Assistant Professor" resolve the same), but only a name the admin
// actually added is accepted - anything else is rejected rather than stored
// as whatever text was typed. Pure (no I/O), so a bulk import can call this
// once per row against one shared list instead of hitting Firestore per row.
export function matchDesignation(
  raw: string,
  allowedDesignations: string[],
  category: DesignationCategory
): { name: string } | { error: string } {
  const trimmed = raw.trim();
  const matched = matchOption(trimmed, allowedDesignations);
  if (!matched) {
    const categoryLabel = CATEGORY_LABELS[category];
    return {
      error: allowedDesignations.length > 0
        ? `Designation "${trimmed}" is not one of the ${categoryLabel} titles your college allows (${allowedDesignations.join(" / ")})`
        : `No ${categoryLabel} designations have been added yet - add at least one under Settings before this can be saved`,
    };
  }
  return { name: matched };
}

// Convenience wrapper for a single-record caller (the manual Faculty/
// Supporting Staff Add/Edit routes) that needs to validate exactly one
// designation and doesn't have a pre-fetched catalog list to reuse - fetches
// then matches. Bulk import routes should call fetchActiveDesignationNames
// once outside their row loop and matchDesignation per row instead, to avoid
// refetching the same catalog on every row.
export async function resolveDesignation(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  category: DesignationCategory,
  raw: string,
  department?: string
): Promise<{ name: string } | { error: string }> {
  const allowedDesignations = await fetchActiveDesignationNames(db, collegeId, category, department);
  return matchDesignation(raw, allowedDesignations, category);
}

/**
 * Faculty designation name -> the Employee Categories it is meant for (only entries that have a list). Fetched once per
 * caller (a single Add Faculty request, or once per CSV import). Used only when CREATING faculty - an existing record
 * is never checked against it (lib/designations/categoryMap.ts).
 */
export function fetchFacultyDesignationCategories(db: FirebaseFirestore.Firestore, collegeId: string): Promise<Map<string, string[]>> {
  return fetchDesignationCategories(db, collegeId, "FACULTY");
}

/** The same for any catalog: Faculty, Technical or Non-Technical (Supporting Staff: Regular / Voucher). */
export async function fetchDesignationCategories(db: FirebaseFirestore.Firestore, collegeId: string, category: DesignationCategory): Promise<Map<string, string[]>> {
  const snap = await db.collection("colleges").doc(collegeId).collection("designations")
    .where("category", "==", category).where("isActive", "==", true).get();
  const out = new Map<string, string[]>();
  for (const d of snap.docs) {
    const x = d.data() as { name?: string; employeeCategories?: string[] };
    if (x.name && x.employeeCategories?.length) out.set(x.name, x.employeeCategories);
  }
  return out;
}
