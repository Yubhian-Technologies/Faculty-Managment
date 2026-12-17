import type { Firestore } from "firebase-admin/firestore";

// Attendance roster of an elective period: only the students enrolled in that subject (like a lab batch, but
// across sections - the section's own students are intersected with the enrolled set by the caller).
// A subject that is in no elective group is untouched (null = no filtering).

const TTL_MS = 60_000;
const groupCache = new Map<string, { at: number; byGroup: Map<string, string> }>();

/** subjectId -> elective group id for the college (60 s cache; groups change rarely). */
export async function groupOfSubject(db: Firestore, collegeId: string): Promise<Map<string, string>> {
  const hit = groupCache.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.byGroup;
  const snap = await db.collection("colleges").doc(collegeId).collection("openElectiveGroups").get();
  const byGroup = new Map<string, string>();
  for (const d of snap.docs) for (const sid of (d.data().subjectIds ?? []) as string[]) byGroup.set(sid, d.id);
  groupCache.set(collegeId, { at: Date.now(), byGroup });
  return byGroup;
}

/** Ids of the students enrolled in `subjectId` this term, or null when the subject is not an elective in a group. */
export async function enrolledStudentIds(
  db: Firestore,
  collegeId: string,
  q: { subjectId: string; academicYear: string; semester?: number | null; batch?: string | null },
): Promise<Set<string> | null> {
  const groupId = (await groupOfSubject(db, collegeId)).get(q.subjectId);
  if (!groupId) return null;
  let query = db.collection("colleges").doc(collegeId).collection("openElectiveEnrollments")
    .where("groupId", "==", groupId).where("subjectId", "==", q.subjectId).where("academicYear", "==", q.academicYear);
  if (q.semester != null) query = query.where("semester", "==", q.semester);
  // A batch of the elective (taught by one faculty): only the students given that batch.
  if (q.batch) query = query.where("electiveBatch", "==", q.batch);
  const snap = await query.get();
  return new Set(snap.docs.map((d) => d.get("studentId") as string));
}

/** Electives among `subjectIds`, with who is enrolled in each this academic year (null when none is an elective). */
export async function loadElectiveEnrollments(
  db: Firestore, collegeId: string, q: { subjectIds: string[]; academicYear: string },
): Promise<{ subjects: Set<string>; enrolled: Map<string, Set<string>> } | null> {
  const groups = await groupOfSubject(db, collegeId);
  const electives = [...new Set(q.subjectIds)].filter((id) => groups.has(id));
  if (electives.length === 0) return null;
  const col = db.collection("colleges").doc(collegeId).collection("openElectiveEnrollments");
  const enrolled = new Map<string, Set<string>>();
  for (let i = 0; i < electives.length; i += 30) {
    const snap = await col.where("academicYear", "==", q.academicYear).where("subjectId", "in", electives.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const studentId = d.get("studentId") as string;
      enrolled.set(studentId, (enrolled.get(studentId) ?? new Set()).add(d.get("subjectId") as string));
    }
  }
  return { subjects: new Set(electives), enrolled };
}

/** Keeps the enrolled students; `enrolled` null (not an elective) keeps everyone. */
export function onlyEnrolled<T extends { id: string }>(students: T[], enrolled: Set<string> | null): T[] {
  return enrolled ? students.filter((s) => enrolled.has(s.id)) : students;
}

export const NO_ENROLLED_MESSAGE =
  "No students are enrolled in this elective for this section. Ask the HOD or Timetable Incharge to enroll students.";
