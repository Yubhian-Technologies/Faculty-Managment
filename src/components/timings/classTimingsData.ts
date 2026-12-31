import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { resolveDepartmentCourseScope } from "@/lib/college/academicStructure";
import { classYearLabel } from "@/lib/academic/format";
import { toDateInputValue } from "@/lib/utils";
import type { Course, CourseYearTiming, Department, SemesterDuration } from "@/types";

export type StoredTiming = CourseYearTiming & { inheritedFromCourseId?: string };

// One department course-year. A type (not an interface) so DataTable accepts it.
export type TimingRow = {
  key: string;
  departmentId: string;
  departmentName: string;
  courseId: string;
  year: number;
  courseName: string;
  label: string;
  status: "SET" | "SHARED" | "NOT_SET";
  timing?: StoredTiming;
  /** The department whose timings a SHARED year follows. */
  sharedFrom?: string;
};

async function getJson<T>(url: string, res?: Response): Promise<T> {
  const r = res ?? (await fetch(url));
  if (!r.ok) throw new Error();
  return (await r.json()) as T;
}

/** Every course-year a top-level department teaches, with its timings. Throws if any part fails to load. */
export async function loadTimingRows(): Promise<{ rows: TimingRow[]; withoutYears: string[] }> {
  const [{ departments }, { courses }] = await Promise.all([
    fetchDepartments().then((r) => getJson<{ departments: Department[] }>("", r)),
    getJson<{ courses: Course[] }>("/api/college/courses"),
  ]);
  const active = courses.filter((c) => c.isActive);
  // The API fills in shared-year timings only when courses are named, at most 30 at a time.
  const chunks = Array.from({ length: Math.ceil(active.length / 30) }, (_, i) => active.slice(i * 30, i * 30 + 30));
  const lists = await Promise.all(
    chunks.map((list) => getJson<{ timings: StoredTiming[] }>(`/api/college/course-year-timings?courseId=${encodeURIComponent(list.map((c) => c.id).join(","))}`)),
  );
  const byKey = new Map(lists.flatMap((l) => l.timings).map((t) => [`${t.courseId}_${Number(t.year)}`, t]));

  const names = new Map(departments.map((d) => [d.id, d.name]));
  const rows: TimingRow[] = [];
  const withoutYears: string[] = [];
  const top = departments.filter((d) => !d.parentDepartmentId).sort((a, b) => a.name.localeCompare(b.name));
  for (const dept of top) {
    const own = active.filter((c) => c.departmentId === dept.id).sort((a, b) => a.name.localeCompare(b.name));
    for (const course of own) {
      const assigned = resolveDepartmentCourseScope(dept, course.catalogId).assignedYears;
      // No Years Taught = no years - never every year of the course.
      const years = Array.from({ length: course.durationYears }, (_, i) => i + 1).filter((y) => assigned.includes(y));
      if (years.length === 0) withoutYears.push(`${dept.name} (${course.name})`);
      for (const year of years) {
        const timing = byKey.get(`${course.id}_${year}`);
        rows.push({
          key: `${course.id}_${year}`,
          departmentId: dept.id,
          departmentName: dept.name,
          courseId: course.id,
          year,
          courseName: course.name,
          label: classYearLabel(year, course.name),
          status: !timing ? "NOT_SET" : timing.inheritedFromCourseId ? "SHARED" : "SET",
          timing,
          sharedFrom: timing?.inheritedFromCourseId ? names.get(timing.departmentId) : undefined,
        });
      }
    }
  }
  return { rows, withoutYears };
}

/** The two Class-Work End boxes of a stored semester: the planned end, and the extension when there is one. */
export function classWorkEndFields(s: Pick<SemesterDuration, "classWorkEnd" | "classWorkPlannedEnd">) {
  const inForce = s.classWorkEnd ? toDateInputValue(s.classWorkEnd) : "";
  return s.classWorkPlannedEnd
    ? { classWorkEnd: toDateInputValue(s.classWorkPlannedEnd), classWorkExtendedTo: inForce }
    : { classWorkEnd: inForce, classWorkExtendedTo: "" };
}

/** The save body that gives `target` the hours, periods and breaks of `source`, keeping the target's own semester dates. */
export function copyBody(source: Pick<CourseYearTiming, "collegeStartTime" | "collegeEndTime" | "numberOfPeriods" | "periodDurationMinutes" | "lunchBreak" | "shortBreaks">, target: TimingRow) {
  return {
    departmentId: target.departmentId,
    courseId: target.courseId,
    year: target.year,
    collegeStartTime: source.collegeStartTime,
    collegeEndTime: source.collegeEndTime,
    numberOfPeriods: source.numberOfPeriods,
    periodDurationMinutes: source.periodDurationMinutes,
    lunchBreak: source.lunchBreak,
    shortBreaks: source.shortBreaks ?? [],
    semesters: (target.timing?.semesters ?? []).map((s) => ({
      semester: s.semester,
      startDate: toDateInputValue(s.startDate),
      classWorkStart: s.classWorkStart ? toDateInputValue(s.classWorkStart) : "",
      ...classWorkEndFields(s),
      endDate: toDateInputValue(s.endDate),
    })),
  };
}
