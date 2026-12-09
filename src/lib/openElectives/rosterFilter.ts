import type { Firestore } from "firebase-admin/firestore";

// Attendance roster of an elective period: only the students enrolled in that subject (like a lab batch, but
// across sections - the section's own students are intersected with the enrolled set by the caller).
// A subject that is in no elective group is untouched (null = no filtering).

const TTL_MS = 60_000;
const groupCache = new Map<string, { at: number; byGroup: Map<string, string> }>();

/** subjectId -> elective group id for the college (60 s cache; groups change rarely). */
async function groupOfSubject(db: Firestore, collegeId: string): Promise<Map<string, string>> {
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
  q: { subjectId: string; academicYear: string; semester?: number | null },
): Promise<Set<string> | null> {
  const groupId = (await groupOfSubject(db, collegeId)).get(q.subjectId);
  if (!groupId) return null;
  let query = db.collection("colleges").doc(collegeId).collection("openElectiveEnrollments")
    .where("groupId", "==", groupId).where("subjectId", "==", q.subjectId).where("academicYear", "==", q.academicYear);
  if (q.semester != null) query = query.where("semester", "==", q.semester);
  const snap = await query.get();
  return new Set(snap.docs.map((d) => d.get("studentId") as string));
}

/** Keeps the enrolled students; `enrolled` null (not an elective) keeps everyone. */
export function onlyEnrolled<T extends { id: string }>(students: T[], enrolled: Set<string> | null): T[] {
  return enrolled ? students.filter((s) => enrolled.has(s.id)) : students;
}

export const NO_ENROLLED_MESSAGE =
  "No students are enrolled in this elective for this section. Ask the HOD or Timetable Incharge to enroll students.";
