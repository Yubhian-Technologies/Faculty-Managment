import type { Firestore } from "firebase-admin/firestore";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { fromStored, istDay, type SemesterDates } from "@/lib/college/semesterDates";
import { getInChunks } from "@/lib/firestore/inQuery";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import type { CourseYearTiming, PeriodTiming } from "@/types";

// The frozen copy of a finished semester (Past Semesters). After a semester's Class-Work End (its teaching load is
// over then - lib/teaching/assignmentSemester.ts loadSemester), the daily job (api/cron/semester-close) copies, per
// course-year: every section's timetable (published slots) and teaching assignments with their hours, each faculty
// member's teaching load, and each faculty member's own timetable + assignments (for their past timetable sheet) -
// as they stood. The live records stay
// exactly where they are (nothing is moved or deleted); this copy only guarantees the semester's numbers never
// drift when something is edited later. Written once per semester (an existing archive is never rewritten).
//
//   colleges/{c}/semesterArchives/{courseId}_y{year}__s{n}__{start}            summary + faculty load
//   colleges/{c}/semesterArchives/{id}/sections/{sectionId}                    that section's assignments + slots
//   colleges/{c}/semesterArchives/{id}/faculty/{facultyId}                     that faculty member's assignments + slots
//                                                                              (the live records' fields, dates as ISO)
//
// Untagged legacy assignments / slots (no semester) can't be told apart and are not copied; tag them first
// (scripts/backfill-semester-tags.mjs).

export interface ArchivedAssignment { id: string; facultyId: string; facultyName: string; subjectId: string; subjectName: string; subjectCode: string; hoursPerWeek: number; labBatch?: string; /** Not counted in the teaching load (non-teaching / custom subject). */ nonTeaching?: boolean }
export interface ArchivedSlot { day: string; periodNumber: number; subjectName: string; facultyId: string; facultyName: string; labBatch?: string }
export interface FacultyLoadRow { facultyId: string; facultyName: string; subjects: number; hours: number }

export interface SemesterArchive {
  id: string;
  courseId: string;
  courseName: string;
  year: number;
  semester: number;
  academicYear: string;
  start: string; classWorkStart: string; classWorkEnd: string; end: string;
  sections: { id: string; name: string; department: string; assignments: number; periods: number }[];
  facultyLoad: FacultyLoadRow[];
  /** Everyone with an assignment or a period in the copy (finds a faculty member's past semesters). */
  facultyIds?: string[];
  /** The course-year's period times and the periods a break follows, as they stood (the past timetable sheet). */
  timing?: { periods: PeriodTiming[]; breaksAfter: number[] };
  archivedAt: string;
}

/** One faculty member's copy of a semester: their assignments and periods with the live records' own fields. */
export interface FacultyArchive {
  facultyId: string;
  facultyName: string;
  assignments: (Record<string, unknown> & { id: string })[];
  slots: (Record<string, unknown> & { id: string })[];
}

/** A stored copy of a record: Firestore Timestamps / Dates as ISO strings, undefined left out. */
export function plain(v: unknown): unknown {
  if (v == null) return v ?? null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && typeof (v as { toDate?: unknown }).toDate === "function") return ((v as { toDate: () => Date }).toDate()).toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x !== undefined) out[k] = plain(x);
    return out;
  }
  return v;
}

const assignmentInSemester = (data: Record<string, unknown>, sem: Pick<SemesterDates, "semester">) => !data.isPast && data.timetableSemester === sem.semester;
const slotInSemester = (x: Record<string, unknown>, sem: Pick<SemesterDates, "semester" | "academicYear">) =>
  x.semester === sem.semester && (!x.academicYear || !sem.academicYear || x.academicYear === sem.academicYear);

/** Pure: each faculty member's own copy over the course-year's sections (their assignments and periods). */
export function buildFacultyCopies(
  sections: { id: string; name: string; department: string; assignments: { id: string; data: Record<string, unknown> }[]; slots: { id: string; data: Record<string, unknown> }[] }[],
  sem: Pick<SemesterDates, "semester" | "academicYear">,
): FacultyArchive[] {
  const by = new Map<string, FacultyArchive>();
  const of = (id: string, name: string) => {
    const f = by.get(id) ?? { facultyId: id, facultyName: name, assignments: [], slots: [] };
    if (!f.facultyName && name) f.facultyName = name;
    by.set(id, f);
    return f;
  };
  for (const sec of sections) {
    for (const a of sec.assignments) {
      const fid = String(a.data.facultyId ?? "");
      if (!fid || !assignmentInSemester(a.data, sem)) continue;
      of(fid, String(a.data.facultyName ?? "")).assignments.push({ ...(plain(a.data) as Record<string, unknown>), id: a.id, sectionName: a.data.sectionName ?? sec.name });
    }
    for (const x of sec.slots) {
      const fid = String(x.data.facultyId ?? "");
      if (!fid || !slotInSemester(x.data, sem)) continue;
      of(fid, String(x.data.facultyName ?? "")).slots.push({ ...(plain(x.data) as Record<string, unknown>), id: x.id, sectionName: x.data.sectionName ?? sec.name });
    }
  }
  return [...by.values()].sort((x, y) => x.facultyName.localeCompare(y.facultyName));
}

/** The course-year's period times and break positions, as the timetable sheet draws them. */
export function timingCopy(t: CourseYearTiming | null): { periods: PeriodTiming[]; breaksAfter: number[] } {
  if (!t) return { periods: [], breaksAfter: [] };
  const periods = t.periods?.length ? t.periods : t.collegeStartTime && t.numberOfPeriods ? defaultPeriodTimings(t) : [];
  const breaksAfter = [...new Set([t.lunchBreak?.afterPeriod, ...(t.shortBreaks ?? []).map((b) => b.afterPeriod)].filter((n): n is number => n != null))];
  return { periods: periods.map((p) => ({ period: p.period, startTime: p.startTime, endTime: p.endTime })), breaksAfter };
}

export const archiveId = (courseId: string, year: number, s: Pick<SemesterDates, "semester" | "start">) => `${courseId}_y${year}__s${s.semester}__${s.start}`;

/** Pure: a section's copy and its load contribution. */
export function buildSectionCopy(
  assignments: { id: string; data: Record<string, unknown> }[],
  slots: Record<string, unknown>[],
  sem: Pick<SemesterDates, "semester" | "academicYear">,
) {
  const a: ArchivedAssignment[] = assignments
    .filter(({ data }) => assignmentInSemester(data, sem))
    .map(({ id, data }) => ({
      id, facultyId: String(data.facultyId ?? ""), facultyName: String(data.facultyName ?? ""), subjectId: String(data.subjectId ?? ""),
      subjectName: String(data.subjectName ?? ""), subjectCode: String(data.subjectCode ?? ""), hoursPerWeek: Number(data.hoursPerWeek) || 0,
      ...(data.labBatch ? { labBatch: String(data.labBatch) } : {}),
      ...(data.isNonTeachingLoad || data.excludeFromResume ? { nonTeaching: true } : {}),
    }));
  const s: ArchivedSlot[] = slots
    .filter((x) => slotInSemester(x, sem))
    .map((x) => ({
      day: String(x.day ?? ""), periodNumber: Number(x.periodNumber) || 0, subjectName: String(x.subjectName ?? ""),
      facultyId: String(x.facultyId ?? ""), facultyName: String(x.facultyName ?? ""), ...(x.labBatch ? { labBatch: String(x.labBatch) } : {}),
    }))
    .sort((p, q) => p.day.localeCompare(q.day) || p.periodNumber - q.periodNumber);
  return { assignments: a, slots: s };
}

/** Pure: each faculty member's load over the sections (teaching subjects only, as the Teaching Load counts). */
export function facultyLoadOf(sections: { assignments: ArchivedAssignment[] }[]): FacultyLoadRow[] {
  const by = new Map<string, FacultyLoadRow>();
  for (const sec of sections) for (const a of sec.assignments) {
    if (!a.facultyId || a.nonTeaching) continue;
    const row = by.get(a.facultyId) ?? { facultyId: a.facultyId, facultyName: a.facultyName, subjects: 0, hours: 0 };
    row.subjects += 1;
    row.hours += a.hoursPerWeek;
    by.set(a.facultyId, row);
  }
  return [...by.values()].sort((x, y) => x.facultyName.localeCompare(y.facultyName));
}

const MAX_ARCHIVES_PER_RUN = 25;

/** Archives every semester whose class work has ended and is not archived yet, of a college. Idempotent; returns how many were written. */
export async function archiveEndedSemesters(db: Firestore, collegeId: string, now: Date = new Date()): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  const today = istDay(now);
  const sectionDocs = (await college.collection("sections").get()).docs;
  const groups = new Map<string, { courseId: string; year: number; courseName: string; sections: FirebaseFirestore.QueryDocumentSnapshot[] }>();
  for (const d of sectionDocs) {
    const x = d.data() as { courseId?: string; year?: number; courseName?: string };
    if (!x.courseId || x.year == null) continue;
    const key = `${x.courseId}_${x.year}`;
    const g = groups.get(key) ?? { courseId: x.courseId, year: Number(x.year), courseName: x.courseName ?? "", sections: [] };
    g.sections.push(d);
    groups.set(key, g);
  }

  let written = 0;
  for (const g of groups.values()) {
    if (written >= MAX_ARCHIVES_PER_RUN) break;
    const timing = (await loadEffectiveTiming(db, collegeId, g.courseId, g.year)) as CourseYearTiming | null;
    // Class work over = the teaching load is history (loadSemester); attendance posting may still run to its End.
    const ended = [...fromStored(timing?.pastSemesters), ...fromStored(timing?.semesters)].filter((s) => (s.classWorkEnd || s.end) < today);
    if (ended.length === 0) continue;
    const refs = ended.map((s) => college.collection("semesterArchives").doc(archiveId(g.courseId, g.year, s)));
    const existing = await db.getAll(...refs);
    const todo = ended.filter((_, i) => !existing[i].exists);
    if (todo.length === 0) continue;

    const sectionIds = g.sections.map((d) => d.id);
    const [assignmentDocs, slotDocs] = await Promise.all([
      getInChunks(sectionIds, (chunk) => college.collection("teachingAssignments").where("sectionId", "in", chunk)),
      getInChunks(sectionIds, (chunk) => college.collection("timetableSlots").where("sectionId", "in", chunk)),
    ]);
    for (const sem of todo) {
      if (written >= MAX_ARCHIVES_PER_RUN) break;
      const id = archiveId(g.courseId, g.year, sem);
      const ref = college.collection("semesterArchives").doc(id);
      const copies = g.sections.map((d) => {
        const sx = d.data() as { name?: string; department?: string };
        const copy = buildSectionCopy(
          assignmentDocs.filter((a) => a.get("sectionId") === d.id).map((a) => ({ id: a.id, data: a.data() })),
          slotDocs.filter((s) => s.get("sectionId") === d.id).map((s) => s.data()),
          sem,
        );
        return { id: d.id, name: sx.name ?? "", department: sx.department ?? "", ...copy };
      });
      const faculty = buildFacultyCopies(g.sections.map((d) => {
        const sx = d.data() as { name?: string; department?: string };
        return {
          id: d.id, name: sx.name ?? "", department: sx.department ?? "",
          assignments: assignmentDocs.filter((a) => a.get("sectionId") === d.id).map((a) => ({ id: a.id, data: a.data() })),
          slots: slotDocs.filter((x) => x.get("sectionId") === d.id).map((x) => ({ id: x.id, data: x.data() })),
        };
      }), sem);
      const archive: Omit<SemesterArchive, "id"> = {
        courseId: g.courseId, courseName: g.courseName, year: g.year, semester: sem.semester, academicYear: sem.academicYear ?? "",
        start: sem.start, classWorkStart: sem.classWorkStart, classWorkEnd: sem.classWorkEnd, end: sem.end,
        sections: copies.map((c) => ({ id: c.id, name: c.name, department: c.department, assignments: c.assignments.length, periods: c.slots.length })),
        facultyLoad: facultyLoadOf(copies),
        facultyIds: faculty.map((f) => f.facultyId),
        timing: timingCopy(timing),
        archivedAt: now.toISOString(),
      };
      // Sections and faculty first, the summary last: a run cut short leaves no summary, so the next run redoes it whole.
      const writes: [FirebaseFirestore.DocumentReference, Record<string, unknown>][] = [
        ...copies.map((c) => [ref.collection("sections").doc(c.id), { sectionName: c.name, department: c.department, assignments: c.assignments, slots: c.slots }] as [FirebaseFirestore.DocumentReference, Record<string, unknown>]),
        ...faculty.map((f) => [ref.collection("faculty").doc(f.facultyId), { ...f }] as [FirebaseFirestore.DocumentReference, Record<string, unknown>]),
      ];
      for (let i = 0; i < writes.length; i += 400) {
        const batch = db.batch();
        for (const [r, data] of writes.slice(i, i + 400)) batch.set(r, data);
        await batch.commit();
      }
      await ref.set(archive);
      written++;
    }
  }
  return written;
}
