import type { Firestore } from "firebase-admin/firestore";
import { getInChunks } from "@/lib/firestore/inQuery";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { sectionDisplayLabel } from "@/lib/sections/sectionLabel";
import { loadTimingLookup, type TimingLookup } from "@/lib/timetable/facultyOverlap";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { DEFAULT_TIMETABLE_RULES, type CourseYearTiming, type DayOfWeek, type Department, type Lab, type LabWeekSchedule, type TimetableRules } from "@/types";
import { findClashes, periodBands, toOccupancyEntry, type LabSlotInput, type PeriodBand } from "@/lib/labs/occupancy";

// Reads what a weekly lab view needs and hands it to the pure occupancy functions. Cost for N labs: one slot query
// per 30 labs (single-field `labId in`, projected to the fields shown), one timings read, one batched read of the
// sections named, one departments read. No per-slot and no per-lab round trips.

const SLOT_FIELDS = [
  "labId", "day", "periodNumber", "courseId", "year", "sectionId", "subjectName", "facultyName", "department", "labBatch",
  "semester", "academicYear", "kind", "assignmentId", "subjectId",
] as const;

type StoredSlot = LabSlotInput & { semester?: number | null; academicYear?: string | null; kind?: string; assignmentId?: string; subjectId?: string };

export interface LabScheduleBundle {
  schedules: LabWeekSchedule[];
  /** The college's distinct period bands, earliest first: the columns of the weekly grid. */
  bands: PeriodBand[];
  workingDays: DayOfWeek[];
  /** Clock times of every course-year the slots (and `extraCourseYears`) belong to. */
  lookup: TimingLookup;
}

/**
 * `extraCourseYears`: course-years that are not in any slot yet but whose clock the caller needs (a cell about to be
 * placed - see the availability route), so a candidate period is compared on the same clock as the booked ones.
 */
export async function loadLabSchedules(
  db: Firestore,
  collegeId: string,
  labs: readonly Lab[],
  extraCourseYears: readonly { courseId: string; year: number }[] = []
): Promise<LabScheduleBundle> {
  const college = db.collection("colleges").doc(collegeId);
  const [rulesSnap, timingsSnap, departmentsSnap, academicYear] = await Promise.all([
    college.collection("settings").doc("timetableRules").get(),
    college.collection("courseYearTimings").get(),
    college.collection("departments").select("name", "code").get(),
    resolveCollegeAcademicYear(db, collegeId),
  ]);
  const rules: TimetableRules = rulesSnap.exists ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) } : DEFAULT_TIMETABLE_RULES;
  const timings = timingsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as CourseYearTiming);
  const bands = periodBands(timings);
  const workingDays = rules.workingDays;

  const slotsCol = college.collection("timetableSlots");
  const docs = labs.length === 0 ? [] : await getInChunks(labs.map((l) => l.id), (chunk) => slotsCol.where("labId", "in", chunk).select(...SLOT_FIELDS));
  const stored = docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as StoredSlot);

  const needed = [...stored.map((s) => ({ courseId: s.courseId, year: Number(s.year) })), ...extraCourseYears.map((c) => ({ courseId: c.courseId, year: Number(c.year) }))];
  const { lookup } = await loadTimingLookup(db, collegeId, Array.from(new Map(needed.map((n) => [`${n.courseId}_${n.year}`, n])).values()), timings);
  if (labs.length === 0) return { schedules: [], bands, workingDays, lookup };
  // History (a past semester / session) is never "booked now": the same live rule the timetable and the overlap checks use.
  const isLive = makeLiveSlotPredicate(lookup, academicYear);
  const live = stored.filter((s) => s.labId && !isOverlaySlot(s) && isLive(s));

  const sectionIds = Array.from(new Set(live.map((s) => s.sectionId).filter(Boolean)));
  const sectionLabel = new Map<string, string>();
  if (sectionIds.length > 0) {
    const departments = departmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as Department[];
    const snaps = await db.getAll(...sectionIds.map((id) => college.collection("sections").doc(id)), { fieldMask: ["name", "department", "secondaryDepartments"] });
    for (const s of snaps) {
      if (!s.exists) continue;
      const sec = s.data() as { name?: string; department?: string; secondaryDepartments?: string[] };
      sectionLabel.set(s.id, sectionDisplayLabel({ name: sec.name ?? "", department: sec.department, secondaryDepartments: sec.secondaryDepartments }, departments));
    }
  }

  const byLab = new Map<string, StoredSlot[]>();
  for (const s of live) {
    const list = byLab.get(s.labId as string);
    if (list) list.push(s); else byLab.set(s.labId as string, [s]);
  }

  const schedules: LabWeekSchedule[] = labs.map((lab) => {
    const entries = (byLab.get(lab.id) ?? []).map((s) => toOccupancyEntry(s, lookup, sectionLabel.get(s.sectionId) ?? s.sectionId));
    return {
      lab: { id: lab.id, name: lab.name, roomCode: lab.roomCode, department: lab.department, sharedWith: lab.sharedWith, staff: lab.staff, isActive: lab.isActive },
      entries,
      clashes: findClashes(entries, lookup),
    };
  });
  return { schedules, bands, workingDays, lookup };
}
