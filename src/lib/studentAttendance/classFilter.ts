// The Department / Course / Year / Section filter of the Pending Attendance
// report. The page builds its dropdowns with it and the API picks the classes
// with it, so what can be chosen and what is reported can't disagree.

/** The fields of a section the filter reads. */
export interface ClassRow {
  id: string;
  name?: string;
  year?: number;
  /** The department the section is filed under. */
  department?: string;
  /** Every department that runs it (classOwners.ts); the filing department alone when absent. */
  departments?: string[];
  courseName?: string;
}

/** A missing field means "All". */
export interface ClassFilter {
  department?: string;
  /** Course NAME - a department can hold two course documents of one programme (its own and a shared year's). */
  course?: string;
  year?: number;
  sectionId?: string;
}

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

export function matchingClasses<T extends ClassRow>(rows: T[], f: ClassFilter): T[] {
  return rows.filter(
    (r) =>
      (!f.department || (r.departments ?? [r.department]).some((d) => norm(d) === norm(f.department))) &&
      (!f.course || norm(r.courseName) === norm(f.course)) &&
      (!f.year || Number(r.year) === f.year) &&
      (!f.sectionId || r.id === f.sectionId)
  );
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** What each dropdown offers: narrowed by the choices above it only. */
export function classOptions<T extends ClassRow>(rows: T[], f: ClassFilter): { courses: string[]; years: number[]; sections: T[] } {
  const inDepartment = matchingClasses(rows, { department: f.department });
  const courses = [...new Map(inDepartment.filter((r) => r.courseName?.trim()).map((r) => [norm(r.courseName), r.courseName!.trim()])).values()];
  const inCourse = matchingClasses(inDepartment, { course: f.course });
  return {
    courses: courses.sort(collator.compare),
    years: [...new Set(inCourse.map((r) => Number(r.year)).filter((y) => y > 0))].sort((a, b) => a - b),
    sections: matchingClasses(inCourse, { year: f.year }).sort(
      (a, b) => Number(a.year) - Number(b.year) || collator.compare(a.name ?? "", b.name ?? "") || collator.compare(a.department ?? "", b.department ?? "")
    ),
  };
}
