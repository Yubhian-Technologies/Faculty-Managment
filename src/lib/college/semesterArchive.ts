import type { Firestore } from "firebase-admin/firestore";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { fromStored, istDay, type SemesterDates } from "@/lib/college/semesterDates";
import { getInChunks } from "@/lib/firestore/inQuery";
import type { CourseYearTiming } from "@/types";

// The frozen copy of a finished semester (Past Semesters). After a semester's Semester End, the daily job
// (api/cron/semester-close) copies, per course-year: every section's timetable (published slots) and teaching
// assignments with their hours, and each faculty member's teaching load - as they stood. The live records stay
// exactly where they are (nothing is moved or deleted); this copy only guarantees the semester's numbers never
// drift when something is edited later. Written once per semester (an existing archive is never rewritten).
//
//   colleges/{c}/semesterArchives/{courseId}_y{year}__s{n}__{start}            summary + faculty load
//   colleges/{c}/semesterArchives/{id}/sections/{sectionId}                    that section's assignments + slots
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
  archivedAt: string;
}

export const archiveId = (courseId: string, year: number, s: Pick<SemesterDates, "semester" | "start">) => `${courseId}_y${year}__s${s.semester}__${s.start}`;

/** Pure: a section's copy and its load contribution. */
export function buildSectionCopy(
  assignments: { id: string; data: Record<string, unknown> }[],
  slots: Record<string, unknown>[],
  sem: Pick<SemesterDates, "semester" | "academicYear">,
) {
  const yearOk = (ay: unknown) => !ay || !sem.academicYear || ay === sem.academicYear;
  const a: ArchivedAssignment[] = assignments
    .filter(({ data }) => !data.isPast && data.timetableSemester === sem.semester)
    .map(({ id, data }) => ({
      id, facultyId: String(data.facultyId ?? ""), facultyName: String(data.facultyName ?? ""), subjectId: String(data.subjectId ?? ""),
      subjectName: String(data.subjectName ?? ""), subjectCode: String(data.subjectCode ?? ""), hoursPerWeek: Number(data.hoursPerWeek) || 0,
      ...(data.labBatch ? { labBatch: String(data.labBatch) } : {}),
      ...(data.isNonTeachingLoad || data.excludeFromResume ? { nonTeaching: true } : {}),
    }));
  const s: ArchivedSlot[] = slots
    .filter((x) => x.semester === sem.semester && yearOk(x.academicYear))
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

/** Archives every ended, not-yet-archived semester of a college. Idempotent; returns how many were written. */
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
    const ended = [...fromStored(timing?.pastSemesters), ...fromStored(timing?.semesters)].filter((s) => s.end < today);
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
      const archive: Omit<SemesterArchive, "id"> = {
        courseId: g.courseId, courseName: g.courseName, year: g.year, semester: sem.semester, academicYear: sem.academicYear ?? "",
        start: sem.start, classWorkStart: sem.classWorkStart, classWorkEnd: sem.classWorkEnd, end: sem.end,
        sections: copies.map((c) => ({ id: c.id, name: c.name, department: c.department, assignments: c.assignments.length, periods: c.slots.length })),
        facultyLoad: facultyLoadOf(copies),
        archivedAt: now.toISOString(),
      };
      // Sections first, the summary last: a run cut short leaves no summary, so the next run redoes it whole.
      const batch = db.batch();
      for (const c of copies) batch.set(ref.collection("sections").doc(c.id), { sectionName: c.name, department: c.department, assignments: c.assignments, slots: c.slots });
      await batch.commit();
      await ref.set(archive);
      written++;
    }
  }
  return written;
}
