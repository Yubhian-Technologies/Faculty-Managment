import { loadEffectiveTiming, resolveCurrentSemester, writableSemester } from "@/lib/college/semester";
import { semesterOfYear } from "@/lib/students/principalView";

// The semester (I / II of the year of study) each student is in now, for the Principal Students list and export.
// Resolved exactly like the section cards: the student's section (department | year | name) gives the course, and that
// course-year's semester dates give the running semester. A student with no section uses their own courseId.
// No semesters configured, or all ended = no `semesterOfYear`, so the label simply leaves it out.

interface SemesterStudent { department?: string; year?: number; section?: string; courseId?: string }

export async function withSemesters<T extends SemesterStudent>(
  db: FirebaseFirestore.Firestore, collegeId: string, students: T[]
): Promise<(T & { semesterOfYear?: number })[]> {
  if (students.length === 0) return students;
  const sections = await db.collection("colleges").doc(collegeId).collection("sections").select("name", "department", "year", "courseId").get();
  const sectionCourse = new Map(sections.docs.map((d) => [`${d.get("department")}|${Number(d.get("year"))}|${d.get("name")}`, String(d.get("courseId") ?? "")]));
  // One timing read per course-year, however many students share it.
  const running = new Map<string, Promise<number | null>>();
  const semesterOf = (courseId: string, year: number) => {
    const key = `${courseId}_${year}`;
    let hit = running.get(key);
    if (!hit) {
      hit = loadEffectiveTiming(db, collegeId, courseId, year)
        .then((t) => writableSemester(resolveCurrentSemester(t, new Date())))
        .catch(() => null);
      running.set(key, hit);
    }
    return hit;
  };
  return Promise.all(students.map(async (s) => {
    const year = Number(s.year);
    const courseId = (s.section && sectionCourse.get(`${s.department}|${year}|${s.section}`)) || s.courseId;
    const semester = courseId && year ? await semesterOf(courseId, year) : null;
    return semester ? { ...s, semesterOfYear: semesterOfYear(semester) } : s;
  }));
}
