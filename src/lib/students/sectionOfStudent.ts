import type { Section, StudentRecord } from "@/types";

/** The section doc a student sits in (for the class in-charge and the Class Representatives), or null. */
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

/**
 * A student who is no longer in their section (discontinued, detained and taken out) gives up a Class Representative
 * place there. Adds the section update to `batch`; returns true when the student held one.
 */
export async function releaseClassRepresentative(
  collegeRef: FirebaseFirestore.DocumentReference,
  batch: FirebaseFirestore.WriteBatch,
  student: Pick<StudentRecord, "section" | "year" | "courseId" | "department" | "secondaryDepartment"> & { id: string },
  now: Date,
  knownSection?: Section | null,
): Promise<boolean> {
  const section = knownSection === undefined ? await sectionOf(collegeRef, student) : knownSection;
  const reps = (section?.classRepresentatives ?? []) as { studentId?: string }[];
  if (!section || !reps.some((r) => r.studentId === student.id)) return false;
  const mine = reps.find((r) => r.studentId === student.id);
  batch.update(collegeRef.collection("sections").doc(section.id), { classRepresentatives: reps.filter((r) => r.studentId !== student.id), updatedAt: now });
  // Kept aside so a Remove can give the place back.
  batch.update(collegeRef.collection("students").doc(student.id), { classRepBeforeExit: { sectionId: section.id, rep: mine } });
  return true;
}

/** Puts back the Class Representative place a student gave up, when the section still has room and they aren't on it. */
export async function restoreClassRepresentative(
  collegeRef: FirebaseFirestore.DocumentReference,
  batch: FirebaseFirestore.WriteBatch,
  student: { id: string; classRepBeforeExit?: { sectionId: string; rep?: { studentId: string; name: string; rollNumber?: string } } | null },
  now: Date,
): Promise<boolean> {
  const kept = student.classRepBeforeExit;
  if (!kept?.sectionId || !kept.rep) return false;
  const ref = collegeRef.collection("sections").doc(kept.sectionId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const sec = snap.data() as Section;
  const reps = sec.classRepresentatives ?? [];
  const limit = typeof sec.classRepresentativeCount === "number" ? sec.classRepresentativeCount : 2;
  if (reps.some((r) => r.studentId === student.id) || reps.length >= limit) return false;
  batch.update(ref, { classRepresentatives: [...reps, kept.rep], updatedAt: now });
  return true;
}
