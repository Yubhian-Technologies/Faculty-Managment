import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { sectionKeyDocId } from "@/lib/sections/sectionKeys";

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
 * The same rename applied to a stored copy of the section name: the name itself, or the shared-year form that leads
 * with the common department's code ("BSM-CSD-A" for section "CSD-A"). Anything else is left alone - returns null.
 */
export function renamedSectionCopy(value: unknown, from: string, to: string): string | null {
  if (typeof value !== "string") return null;
  if (value === from) return to;
  return value.endsWith(`-${from}`) ? `${value.slice(0, -from.length)}${to}` : null;
}

/** Collections that keep a COPY of the section name beside the section id, and are listed or looked up by it. */
export const SECTION_NAME_COPIES = [
  "teachingAssignments",
  "facultyAssignmentRequests",
  "timetableDrafts",
  "studentAttendance",
  "studentAttendanceSetAside",
  "crtAttendance",
  "attendanceBroughtForward",
  "midMarksSheets",
  "ceaMarks",
  "internalExamMarks",
  "users",
] as const;

/** Collections that keep the copy inside a list, one entry per class period. */
const SECTION_NAME_LISTS = [
  ["classAdjustments", "legs"],
  ["leaveRequests", "periodSubstitutions"],
  ["midQuestionBanks", "sections"],
  ["feedbackForms", "targets"],
] as const;

export interface SectionCodeRenameResult {
  renamed: { sectionId: string; from: string; to: string; students: number }[];
  /** Sections left as they were because the new name would land on an existing section. */
  skipped: { sectionId: string; name: string; reason: string }[];
}

interface SectionDoc {
  id: string;
  ref: FirebaseFirestore.DocumentReference;
  name?: string;
  department?: string;
  year?: number;
  courseId?: string;
  secondaryDepartments?: string[];
}

/**
 * Renames a department's sections after its short code changed, and carries along every record that copies the name:
 * students and their fee accounts (keyed by department + section NAME + year + course, not by section id), then the
 * collections above. Run AFTER any department-name cascade, with the department's CURRENT name.
 *
 * Safe to run again after a failure: the sections are renamed last, so until everything else is written they still
 * match the old prefix, and a copy already renamed no longer matches.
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
  const sections = [...new Map([...own.docs, ...listed.docs].map((d) => [d.id, { id: d.id, ref: d.ref, ...d.data() } as SectionDoc])).values()];

  const keyOf = (s: SectionDoc, name: string) =>
    sectionKeyDocId({ department: s.department ?? "", courseId: s.courseId ?? "", year: s.year ?? 0, name, secondaryDepartment: s.secondaryDepartments?.[0] ?? "" });
  const taken = new Set(sections.map((s) => keyOf(s, s.name ?? "")));
  const planned = new Map<string, { section: SectionDoc; from: string; to: string }>();
  for (const s of sections) {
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

  const batch = new ChunkedBatch(db);
  const now = new Date();

  for (const { section: s, from, to } of planned.values()) {
    const scoped = (q: FirebaseFirestore.Query) => (s.courseId ? q.where("courseId", "==", s.courseId) : q);
    const named = (name: string, field: string) => scoped(college.collection(name).where(field, "==", s.department ?? "").where("section", "==", from)).get();
    const inYear = (d: FirebaseFirestore.QueryDocumentSnapshot) => d.get("year") == null || Number(d.get("year")) === Number(s.year ?? 0);
    const [primary, secondary, fees] = await Promise.all([named("students", "department"), named("students", "secondaryDepartment"), named("studentFees", "department")]);
    const students = [...new Map([...primary.docs, ...secondary.docs].filter(inYear).map((d) => [d.id, d])).values()];
    for (const d of students) batch.update(d.ref, { section: to, updatedAt: now });
    for (const d of fees.docs.filter(inYear)) batch.update(d.ref, { section: to });

    // Students who have left the section keep where they left from.
    for (const [departmentField, sectionField] of [["detainedFromDepartment", "detainedFromSection"], ["discontinuedFrom.department", "discontinuedFrom.section"]]) {
      const left = await college.collection("students").where(departmentField, "==", s.department ?? "").where(sectionField, "==", from).get();
      for (const d of left.docs) {
        const year = d.get(departmentField.startsWith("detained") ? "detainedFromYear" : "discontinuedFrom.year");
        if (year == null || Number(year) === Number(s.year ?? 0)) batch.update(d.ref, { [sectionField]: to });
      }
    }

    for (const name of SECTION_NAME_COPIES) {
      for (const d of (await college.collection(name).where("sectionId", "==", s.id).get()).docs) {
        const next = renamedSectionCopy(d.get("sectionName"), from, to);
        if (next) batch.update(d.ref, { sectionName: next });
      }
    }
    result.renamed.push({ sectionId: s.id, from, to, students: students.length });
  }

  for (const [name, field] of SECTION_NAME_LISTS) {
    for (const d of (await college.collection(name).get()).docs) {
      const list = d.get(field) as { sectionId?: string; sectionName?: string }[] | undefined;
      if (!Array.isArray(list)) continue;
      let changed = false;
      const next = list.map((item) => {
        const plan = planned.get(item?.sectionId ?? "");
        const sectionName = plan && renamedSectionCopy(item.sectionName, plan.from, plan.to);
        if (!sectionName) return item;
        changed = true;
        return { ...item, sectionName };
      });
      if (changed) batch.update(d.ref, { [field]: next });
    }
  }

  for (const { section: s, to } of planned.values()) {
    batch.update(s.ref, { name: to, updatedAt: now });
    // The duplicate-name lock for the new name (the old one is stale once the section is renamed).
    batch.set(college.collection("sectionKeys").doc(keyOf(s, to)), { sectionId: s.id, updatedAt: now });
  }

  await batch.commit();
  return result;
}
