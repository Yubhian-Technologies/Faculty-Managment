import { defaultPeriodTimings } from "./buildGrid";
import { buildFacultyTimetablePdfHtml, romanYear } from "./facultyTimetablePdf";
import { filterFacultyTimetableSlots } from "./facultyTimetableSlots";
import { formatDMY } from "@/lib/utils";
import type { Course, CourseYearTiming, DayOfWeek, Department, TeachingAssignment, TimetableSlot } from "@/types";
import { semLabel } from "@/lib/academic/format";
import { electiveFacultyView, type ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";
import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";

// The "include upcoming timetable" part of a faculty timetable download: one print-ready sheet per course-year
// semester whose class work has not started yet (`GET teaching-assignments?upcoming=1`, each slot stamped
// `upcomingFrom` = its Class-Work Start). The same sheets the "Upcoming Timetable" card shows on screen.

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
type Slot = TimetableSlot & { id: string; upcomingFrom?: string };

/** One course-year semester, the way a sheet is keyed. */
export const semesterSheetKey = (s: { courseId: string; year: number; semester?: number | null }) => `${s.courseId}|${s.year}|${s.semester}`;

/** The semesters a list of slots already covers - hand these to `skipSemesters` so they are not printed twice. */
export const semesterSheetKeys = (slots: { courseId: string; year: number; semester?: number | null }[]) => new Set(slots.map(semesterSheetKey));

export interface UpcomingSheetOptions {
  /** Another faculty member (HOD / Principal downloading for them); omitted = the signed-in faculty. */
  facultyId?: string;
  /**
   * Semesters (see `semesterSheetKeys`) the current-week sheet already shows. A semester whose class work starts inside the
   * week being printed is both "this week" and "upcoming"; without this it would be printed twice.
   */
  skipSemesters?: Set<string>;
  name: string;
  department?: string;
  courses: Course[];
  departments: Department[];
  college?: Parameters<typeof buildFacultyTimetablePdfHtml>[0]["college"];
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? "Unable to load the upcoming timetable.");
  return d as T;
}

export interface UpcomingSheetData {
  key: string;
  courseId: string;
  year: number;
  semester: number;
  from: string;
  pdfOptions: Parameters<typeof buildFacultyTimetablePdfHtml>[0];
}

/** Structured sheet inputs for every upcoming semester of the person, earliest start first. [] when nothing is placed. */
export async function fetchUpcomingSheetData(o: UpcomingSheetOptions): Promise<UpcomingSheetData[]> {
  const who = o.facultyId ? `facultyId=${encodeURIComponent(o.facultyId)}` : "myAssignments=true";
  const data = await getJson<{ assignments?: (TeachingAssignment & { id: string })[]; timetableSlots?: Slot[]; electiveSlots?: ElectiveSlotDoc[] }>(`/api/college/teaching-assignments?${who}&upcoming=1`);
  // The person's open-elective periods of a coming semester go on its sheet too, as they do on the running one.
  const electives = electiveFacultyView(data.electiveSlots ?? []);
  const slots = filterFacultyTimetableSlots([...(data.timetableSlots ?? []), ...(electives.slots as Slot[])])
    .filter((s) => !o.skipSemesters?.has(semesterSheetKey(s)));
  if (slots.length === 0) return [];

  const courseIds = Array.from(new Set(slots.map((s) => s.courseId).filter(Boolean))).slice(0, 30);
  const timings = courseIds.length
    ? (await getJson<{ timings?: CourseYearTiming[] }>(`/api/college/course-year-timings?courseId=${courseIds.join(",")}`).catch(() => ({ timings: [] as CourseYearTiming[] }))).timings ?? []
    : [];

  const groups = new Map<string, { key: string; courseId: string; year: number; semester: number; from: string; slots: Slot[] }>();
  for (const s of slots) {
    const key = semesterSheetKey(s);
    const g = groups.get(key) ?? { key, courseId: s.courseId, year: s.year, semester: Number(s.semester), from: s.upcomingFrom ?? "", slots: [] };
    g.slots.push(s);
    groups.set(key, g);
  }
  const assignmentById = new Map([...(data.assignments ?? []), ...electives.assignments].map((a) => [a.id, a as TeachingAssignment]));
  const courseCodeById = new Map(o.courses.map((c) => [c.id, c.code || c.name]));

  return Array.from(groups.values())
    .sort((a, b) => a.from.localeCompare(b.from) || a.semester - b.semester)
    .map((g) => {
      const timing = timings.find((t) => t.courseId === g.courseId && t.year === g.year);
      const periodList = timing ? (timing.periods && timing.periods.length > 0 ? timing.periods : defaultPeriodTimings(timing)) : [];
      const breaks = new Set<number>();
      if (timing?.lunchBreak?.afterPeriod != null) breaks.add(timing.lunchBreak.afterPeriod);
      for (const b of timing?.shortBreaks ?? []) breaks.add(b.afterPeriod);
      const maxPeriod = g.slots.reduce((m, s) => (isAfterCollegePeriod(s.periodNumber) ? m : Math.max(m, s.periodNumber)), periodList.length);
      const start = new Date(`${g.from}T00:00:00`);
      return {
        key: g.key,
        courseId: g.courseId,
        year: g.year,
        semester: g.semester,
        from: g.from,
        pdfOptions: {
          facultyName: o.name,
          departmentName: o.department,
          semesterLabel: String(g.semester),
          weekStart: start,
          weekEnd: start,
          days: DAYS,
          periods: Array.from({ length: maxPeriod }, (_, i) => i + 1),
          slots: g.slots,
          assignmentById,
          periodTimeFor: (_c, _y, period) => periodList.find((p) => p.period === period),
          breakAfter: () => breaks,
          courseCodeById,
          departments: o.departments,
          formatDMY,
          college: o.college,
          title: `Time Table : ${romanYear(g.year)} Year Semester ${semLabel(g.semester, g.year)} (Upcoming) - classes start ${formatDMY(start)}`,
        },
      };
    });
}

/** Sheets for every upcoming semester of the person, earliest start first. [] when nothing is placed for a coming semester. */
export async function fetchUpcomingSheetHtmls(o: UpcomingSheetOptions): Promise<string[]> {
  const sheets = await fetchUpcomingSheetData(o);
  return sheets.map((s) => buildFacultyTimetablePdfHtml(s.pdfOptions));
}
