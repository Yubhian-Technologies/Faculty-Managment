import { compareStudentsForList } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import type { StudentRecord } from "@/types";
import { enrolledStudentIds, onlyEnrolled } from "@/lib/openElectives/rosterFilter";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";

// A section's students for marks entry (internal marks, CEA), in Regd. No order. Section-scoped teaching
// assignments resolve to a real section (department + section + year); a shared-first-year student filed under
// their common department carries this section's branch as `secondaryDepartment` - matched separately and merged,
// or the roster would come up empty. Pass `subjectId` (+ `semester`) and an Open / Professional Elective subject lists only
// the students enrolled in it this academic year (needs `db`); any other subject is unchanged. Scoped by `courseId` too: a department can run a same-named section under
// more than one course. Detained students are left out (they sit no exams of the semester).

export async function sectionRoster(
  collegeRef: FirebaseFirestore.DocumentReference,
  q: { department: string; sectionName: string; courseId: string; year?: number | null; db?: Firestore; subjectId?: string; semester?: number | null; batch?: string | null },
): Promise<StudentRecord[]> {
  let primary = collegeRef.collection("students").where("department", "==", q.department).where("section", "==", q.sectionName).where("courseId", "==", q.courseId);
  let secondary = collegeRef.collection("students").where("secondaryDepartment", "==", q.department).where("section", "==", q.sectionName).where("courseId", "==", q.courseId);
  if (q.year != null) {
    primary = primary.where("year", "==", q.year);
    secondary = secondary.where("year", "==", q.year);
  }
  const [a, b] = await Promise.all([primary.get(), secondary.get()]);
  const seen = new Set<string>();
  const students: StudentRecord[] = [];
  for (const d of [...a.docs, ...b.docs]) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    // A detained student writes none of this semester's exams and gets no marks sheet row for it.
    if ((d.data() as { status?: string }).status === "DETAINED") continue;
    students.push({ id: d.id, ...d.data() } as StudentRecord);
  }
  const enrolled = q.subjectId && q.db
    ? await enrolledStudentIds(q.db, collegeRef.id, {
        subjectId: q.subjectId, academicYear: await resolveCollegeAcademicYear(q.db, collegeRef.id), semester: q.semester, batch: q.batch,
      })
    : null;
  return onlyEnrolled(students, enrolled).sort((x, y) => compareStudentsForList({ id: x.id, rollNumber: x.rollNumber, name: x.name }, { id: y.id, rollNumber: y.rollNumber, name: y.name }));
}
