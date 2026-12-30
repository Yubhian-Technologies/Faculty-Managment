import type { Section, StudentRecord } from "@/types";

/** The section doc a student sits in (for the class in-charge), or null. */
export async function sectionOf(
  collegeRef: FirebaseFirestore.DocumentReference,
  s: Pick<StudentRecord, "section" | "year" | "courseId" | "department" | "secondaryDepartment">,
): Promise<Section | null> {
  if (!s.section) return null;
  let q = collegeRef.collection("sections").where("name", "==", s.section).where("year", "==", s.year);
  if (s.courseId) q = q.where("courseId", "==", s.courseId);
  const snap = await q.get();
  const hit = snap.docs.find((d) => {
    const sec = d.data() as Section;
    return sec.department === s.department || sec.department === s.secondaryDepartment || (sec.secondaryDepartments ?? []).includes(s.department);
  }) ?? snap.docs[0];
  return hit ? ({ id: hit.id, ...hit.data() } as Section) : null;
}

