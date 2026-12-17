import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";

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

/**
 * Collections that keep a COPY of the section name beside the section id (teaching load, the timetable editor's drafts,
 * assignment requests - these are what the timetable screens list). The section timetable itself reads the section
 * document live, so it follows the rename on its own.
 */
export const SECTION_NAME_COPIES = ["teachingAssignments", "facultyAssignmentRequests", "timetableDrafts"] as const;

export interface SectionCodeRenameResult {
  renamed: { sectionId: string; from: string; to: string; students: number }[];
  /** Sections left as they were because the new name would land on an existing section. */
  skipped: { sectionId: string; name: string; reason: string }[];
}

/**
 * Renames a department's sections after its short code changed, and carries each section's already-enrolled students
 * along (students are keyed by department + section NAME + year + course, not by section id - the same reason
 * sections/[id] PATCH moves them). Run AFTER any department-name cascade, with the department's CURRENT name.
 * Idempotent: a section already on the new code no longer matches the old prefix.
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
  const sectionsSnap = await college.collection("sections").where("department", "==", departmentName).get();
  const sections = sectionsSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...(d.data() as { name?: string; year?: number; courseId?: string; secondaryDepartments?: string[] }) }));

  const taken = new Set(sections.map((s) => `${s.courseId ?? ""}|${s.year ?? 0}|${(s.name ?? "").toUpperCase()}|${(s.secondaryDepartments?.[0] ?? "").toLowerCase()}`));
  const batch = new ChunkedBatch(db);
  const now = new Date();

  for (const s of sections) {
    const next = renamedSectionName(s.name, oldCode, newCode);
    if (!next) continue;
    const secondary = (s.secondaryDepartments?.[0] ?? "").toLowerCase();
    const key = `${s.courseId ?? ""}|${s.year ?? 0}|${next.toUpperCase()}|${secondary}`;
    if (taken.has(key)) {
      result.skipped.push({ sectionId: s.id, name: s.name ?? "", reason: `${next} already exists for this year` });
      continue;
    }
    taken.add(key);

    const studentsCol = college.collection("students");
    const scoped = (q: FirebaseFirestore.Query) => (s.courseId ? q.where("courseId", "==", s.courseId) : q);
    const [primary, secondaryMatch] = await Promise.all([
      scoped(studentsCol.where("department", "==", departmentName).where("section", "==", s.name ?? "").where("year", "==", s.year ?? 0)).get(),
      scoped(studentsCol.where("secondaryDepartment", "==", departmentName).where("section", "==", s.name ?? "").where("year", "==", s.year ?? 0)).get(),
    ]);
    const ids = new Set<string>();
    for (const d of [...primary.docs, ...secondaryMatch.docs]) {
      if (ids.has(d.id)) continue;
      ids.add(d.id);
      batch.update(d.ref, { section: next, updatedAt: now });
    }
    for (const coll of SECTION_NAME_COPIES) {
      const copies = await college.collection(coll).where("sectionId", "==", s.id).get();
      for (const d of copies.docs) {
        if ((d.get("sectionName") ?? "") === (s.name ?? "")) batch.update(d.ref, { sectionName: next });
      }
    }
    batch.update(s.ref, { name: next, updatedAt: now });
    result.renamed.push({ sectionId: s.id, from: s.name ?? "", to: next, students: ids.size });
  }

  await batch.commit();
  return result;
}
