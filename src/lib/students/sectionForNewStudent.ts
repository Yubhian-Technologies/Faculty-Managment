import type { Firestore } from "firebase-admin/firestore";
import { resolveDepartmentByNameOrCode } from "@/lib/departments/codeOrNameResolver";
import type { Section } from "@/types";

// The section a student is being added into. A section NAME is only unique inside one department's one course, so when
// several match the name and year, the department and course sent with the student must single one out - never "the first".

export const SECTION_AMBIGUOUS = "Select the department and course for this section.";
const NOT_FOUND = "Section not found. It may have been deleted.";

interface Wanted {
  sectionId?: unknown; section?: unknown; year: number; department?: unknown; departmentId?: unknown; course?: unknown;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function sectionForNewStudent(
  college: FirebaseFirestore.DocumentReference,
  wanted: Wanted,
): Promise<{ section: Section } | { error: string }> {
  const sectionId = text(wanted.sectionId);
  if (sectionId) {
    if (sectionId.includes("/")) return { error: NOT_FOUND };
    const doc = await college.collection("sections").doc(sectionId).get();
    const section = doc.data() as Section | undefined;
    return section && section.year === wanted.year ? { section } : { error: NOT_FOUND };
  }

  const snap = await college.collection("sections")
    .where("name", "==", text(wanted.section).toUpperCase())
    .where("year", "==", wanted.year)
    .get();
  let matches = snap.docs.map((d) => d.data() as Section);
  if (matches.length === 0) return { error: NOT_FOUND };
  if (matches.length === 1) return { section: matches[0] };

  const departmentId = text(wanted.departmentId);
  const typed = text(wanted.department);
  if (departmentId || typed) {
    const departments = (await college.collection("departments").get()).docs
      .map((d) => ({ id: d.id, ...(d.data() as { name: string; code?: string }) }));
    const name = departmentId ? departments.find((d) => d.id === departmentId)?.name : resolveDepartmentByNameOrCode(departments, typed);
    if (!name) return { error: SECTION_AMBIGUOUS };
    // The department that owns the section first; only then one it is cross-listed to.
    const own = matches.filter((s) => s.department === name);
    matches = own.length ? own : matches.filter((s) => s.secondaryDepartments?.includes(name));
  }

  const course = text(wanted.course).toLowerCase();
  if (matches.length > 1 && course) {
    const courses = new Map((await college.collection("courses").get()).docs.map((d) => [d.id, d.data() as { name?: string; code?: string }]));
    matches = matches.filter((s) => {
      const c = courses.get(s.courseId ?? "");
      return [c?.name, c?.code].some((v) => (v ?? "").trim().toLowerCase() === course);
    });
  }
  return matches.length === 1 ? { section: matches[0] } : { error: SECTION_AMBIGUOUS };
}
