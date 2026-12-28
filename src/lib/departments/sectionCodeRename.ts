import { sectionKeyDocId } from "@/lib/sections/sectionKeys";
import { applySectionRenames, sectionRefOf, type RenamePlan, type SectionRef } from "@/lib/sections/sectionRename";

/**
 * Section names are "<department short code>-<letter>" (CAD-A, CAD-B; see hod/sections/new). When a department's
 * short code changes, its sections must follow, or the old code lingers in every list (CSD-A under a department whose
 * code is now CAD).
 *
 * `renamedSectionName` is the pure rule: the name carries the code as its prefix ("CSD-A", or the bare code "CSD" for a
 * department with one section), so only that prefix is swapped. A name that does not start with the old code (a
 * hand-typed name, or a shared-year name that leads with a different department's code such as "BS-CSE-A") is left as
 * it is - returns null.
 */
export function renamedSectionName(name: string | undefined, oldCode: string, newCode: string): string | null {
  const current = (name ?? "").trim();
  const from = oldCode.trim().toUpperCase();
  const to = newCode.trim().toUpperCase();
  if (!current || !from || !to || from === to) return null;
  const upper = current.toUpperCase();
  if (upper === from) return to;
  if (upper.startsWith(`${from}-`)) return `${to}${current.slice(from.length)}`;
  return null;
}

// The copy rule and the collections it covers live in the shared rename engine (lib/sections/sectionRename.ts).
export { renamedSectionCopy, SECTION_NAME_COPIES } from "@/lib/sections/sectionRename";

export interface SectionCodeRenameResult {
  renamed: { sectionId: string; from: string; to: string; students: number }[];
  /** Sections left as they were because the new name would land on an existing section. */
  skipped: { sectionId: string; name: string; reason: string }[];
}

type SectionDoc = SectionRef;

/**
 * Renames a department's sections after its short code changed. The planning (which sections, which are skipped
 * because the new name is taken) is here; the rename itself - students, fee accounts and every record that copies the
 * name - is the shared engine `applySectionRenames`. Run AFTER any department-name cascade, with the department's
 * CURRENT name.
 *
 * Safe to run again after a failure: each section keeps `pendingRename` until everything is written, and a run picks
 * those sections up first, with the names they were planned with.
 */
export async function cascadeSectionCodeRename(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  departmentName: string,
  oldCode: string,
  newCode: string
): Promise<SectionCodeRenameResult> {
  const result: SectionCodeRenameResult = { renamed: [], skipped: [] };
  const college = db.collection("colleges").doc(collegeId);
  const sectionsCol = college.collection("sections");
  // Its own sections, and shared-year sections filed under a common department that list it.
  const [own, listed] = await Promise.all([
    sectionsCol.where("department", "==", departmentName).get(),
    sectionsCol.where("secondaryDepartments", "array-contains", departmentName).get(),
  ]);
  const sections = [...new Map([...own.docs, ...listed.docs].map((d) => [d.id, sectionRefOf(d) as SectionDoc])).values()];

  const keyOf = (s: SectionDoc, name: string) =>
    sectionKeyDocId({ department: s.department ?? "", courseId: s.courseId ?? "", year: s.year ?? 0, name, secondaryDepartment: s.secondaryDepartments?.[0] ?? "" });
  const taken = new Set(sections.map((s) => keyOf(s, s.name ?? "")));
  const planned = new Map<string, RenamePlan>();
  for (const s of sections) {
    // A rename that stopped part-way (this one run again, or an Edit Section rename) is finished first, as it was planned.
    if (s.pendingRename) {
      planned.set(s.id, { section: s, from: s.pendingRename.from, to: s.pendingRename.to });
      taken.add(keyOf(s, s.pendingRename.to));
      continue;
    }
    const to = renamedSectionName(s.name, oldCode, newCode);
    if (!to) continue;
    if (taken.has(keyOf(s, to))) {
      result.skipped.push({ sectionId: s.id, name: s.name ?? "", reason: `${to} already exists for this year` });
      continue;
    }
    taken.add(keyOf(s, to));
    planned.set(s.id, { section: s, from: s.name ?? "", to });
  }
  if (planned.size === 0) return result;

  // Students and every record that copies the name, in the shared engine (same order, marker and caches as Edit Section).
  const plans = [...planned.values()];
  const counts = await applySectionRenames(db, collegeId, plans);
  for (const p of plans) result.renamed.push({ sectionId: p.section.id, from: p.from, to: p.to, students: counts.studentsBySection[p.section.id] ?? 0 });
  return result;
}
