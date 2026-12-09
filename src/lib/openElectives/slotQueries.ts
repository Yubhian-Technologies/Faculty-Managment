import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { narrowToFaculty, narrowToStudent, type ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";

// Reads the group's elective periods (openElectiveSlots, stored once) for a student's or a faculty member's own
// timetable. A failed read returns nothing - the regular timetable must never break because of this.

function currentTerm(docs: FirebaseFirestore.QueryDocumentSnapshot[], academicYear: string, semester: number | null): ElectiveSlotDoc[] {
  return docs
    .map((d) => ({ id: d.id, ...d.data() }) as ElectiveSlotDoc)
    .filter((s) => s.academicYear === academicYear && matchesCurrentSemester(s.semester, semester));
}

/** The group periods of the student's own section, narrowed to the subject (and batch) they are enrolled in. */
export async function studentElectiveSlots(
  db: Firestore, collegeId: string, studentId: string, sectionId: string, semester: number | null,
): Promise<ElectiveSlotDoc[]> {
  try {
    const academicYear = await resolveCollegeAcademicYear(db, collegeId);
    const college = db.collection("colleges").doc(collegeId);
    const [slots, enrolled] = await Promise.all([
      college.collection("openElectiveSlots").where("memberSectionIds", "array-contains", sectionId).get(),
      college.collection("openElectiveEnrollments").where("studentId", "==", studentId).where("academicYear", "==", academicYear).get(),
    ]);
    const enrolments = enrolled.docs
      .filter((d) => matchesCurrentSemester(d.get("semester") as number, semester))
      .map((d) => ({ groupId: String(d.get("groupId")), subjectId: String(d.get("subjectId")), electiveBatch: String(d.get("electiveBatch") ?? "") }));
    return narrowToStudent(currentTerm(slots.docs, academicYear, semester), enrolments);
  } catch (err) {
    console.error("[openElectives studentElectiveSlots]", err);
    return [];
  }
}

/** The group periods where one of the faculty member's batches is taught by them. */
export async function facultyElectiveSlots(
  db: Firestore, collegeId: string, facultyId: string, semester: number | null,
): Promise<ElectiveSlotDoc[]> {
  try {
    const academicYear = await resolveCollegeAcademicYear(db, collegeId);
    const snap = await db.collection("colleges").doc(collegeId).collection("openElectiveSlots").where("academicYear", "==", academicYear).get();
    return narrowToFaculty(currentTerm(snap.docs, academicYear, semester), facultyId);
  } catch (err) {
    console.error("[openElectives facultyElectiveSlots]", err);
    return [];
  }
}
