import type { Firestore } from "firebase-admin/firestore";
import { sectionLabel } from "@/lib/exams/seatingSections";
import type { Section, StudentRecord } from "@/types";
import type { SeatingStudent } from "@/types/examSeating";

// A section's current students (not graduated, with a Regd. No) shaped for
// a seating plan.
export async function loadSectionStudents(
  db: Firestore,
  collegeId: string,
  section: Section
): Promise<SeatingStudent[]> {
  const col = db.collection("colleges").doc(collegeId).collection("students");
  const inSection = (field: "department" | "secondaryDepartment") => col
    .where(field, "==", section.department)
    .where("section", "==", section.name)
    .where("year", "==", section.year)
    .get();
  // A shared-first-year student is filed under the common department with this branch as `secondaryDepartment`
  // (as on the marks list, lib/exams/sectionRoster.ts).
  const [own, shared] = await Promise.all([inSection("department"), inSection("secondaryDepartment")]);
  const docs = new Map([...own.docs, ...shared.docs].map((d) => [d.id, d]));
  const label = sectionLabel(section);
  return [...docs.values()]
    .map((d) => ({ id: d.id, ...d.data() }) as StudentRecord)
    // A department can run a same-named section under another course. A record with no course stored is kept.
    .filter((st) => !st.courseId || !section.courseId || st.courseId === section.courseId)
    .filter((st) => st.status !== "GRADUATED" && st.status !== "DETAINED" && st.rollNumber)
    .map((st): SeatingStudent => ({ id: st.id, rollNumber: st.rollNumber, name: st.name, sectionId: section.id, sectionLabel: label }));
}
