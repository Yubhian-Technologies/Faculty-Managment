import type { Firestore } from "firebase-admin/firestore";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import { classAdjustmentLegsBetween } from "@/lib/classAdjustments/inForce";
import { isGivenAway, type LegInForce } from "@/lib/classAdjustments/rules";
import { classRunsOn } from "@/lib/college/semesterPhase";
import { classScopeOf } from "@/lib/college/holidayScope";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { getActiveSubstitutionsForDates, type DateSubstitution } from "@/lib/leave/periodCoverage";
import { getNoClassReasonCached } from "@/lib/studentAttendance/classDay";
import { effectiveLabBatch, isLabSubjectType, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { isLiveAcademicYear, slotVisibleToStudent, type OwnSectionContext } from "@/lib/students/ownContext";
import { joinNames, lessonFor, mergeChanges, type ClassChange, type StudentClassChange } from "@/lib/students/classChanges";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { buildTimetableColumns } from "@/lib/timetable/gridModel";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import type { DayOfWeek, TeachingAssignment, TimetableSlot } from "@/types";
import { afterPeriodsOf } from "@/lib/timetable/afterCollege";

// A student's periods today, and the classes that change in the week ahead (substitutes, adjusted / swapped classes).

/** Today plus the next six days: every weekday once. */
const DAYS_AHEAD = 6;

export interface StudentPeriod {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  code: string;
  subjectName: string;
  faculty: string;
  room: string;
  labBatch: string;
  change: (ClassChange & { originalCode: string }) | null;
}

export interface StudentSchedule {
  periods: StudentPeriod[];
  changes: StudentClassChange[];
  /** Substitutions / adjustments could not be read: the plain timetable is shown, and the page says so. */
  changesUnavailable: boolean;
}

type Slot = TimetableSlot & { id: string };

// One section's week of slots, shared by its students for a minute.
const SLOTS_TTL_MS = 60_000;
const slotsCache = new Map<string, { at: number; value: Promise<Slot[]> }>();

export function sectionSlotsCached(db: Firestore, collegeId: string, sectionId: string): Promise<Slot[]> {
  const key = `${collegeId}/${sectionId}`;
  const hit = slotsCache.get(key);
  if (hit && Date.now() - hit.at < SLOTS_TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = db.collection("colleges").doc(collegeId).collection("timetableSlots").where("sectionId", "==", sectionId).get()
    .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Slot));
  if (slotsCache.size > 500) slotsCache.clear();
  slotsCache.set(key, { at: Date.now(), value });
  value.catch(() => { if (slotsCache.get(key)?.value === value) slotsCache.delete(key); });
  return value;
}

function addDays(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export async function currentAssignmentsByFaculty(db: Firestore, collegeId: string, sectionId: string): Promise<Map<string, TeachingAssignment[]>> {
  const snap = await db.collection("colleges").doc(collegeId).collection("teachingAssignments").where("sectionId", "==", sectionId).get();
  const status = assignmentSemesterClassifier(db, collegeId);
  const out = new Map<string, TeachingAssignment[]>();
  for (const d of snap.docs) {
    const a = { ...(d.data() as TeachingAssignment), id: d.id };
    if (a.isPast || (await status(a)) !== "CURRENT") continue;
    out.set(a.facultyId, [...(out.get(a.facultyId) ?? []), a]);
  }
  return out;
}

export async function loadStudentSchedule(
  db: Firestore,
  collegeId: string,
  ctx: OwnSectionContext,
  today: string,
  day: DayOfWeek | null,
): Promise<StudentSchedule> {
  const { student, section, timing } = ctx;
  if (!section || !timing) return { periods: [], changes: [], changesUnavailable: false };

  const liveSlots = (await sectionSlotsCached(db, collegeId, section.id))
    .filter((s) => isLiveAcademicYear(s, ctx.academicYear) && matchesCurrentSemester(s.semester, ctx.currentSemester));

  const dates = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => addDays(today, i));
  let changesUnavailable = false;
  let legsByDate = new Map<string, LegInForce[]>();
  let substitutions: DateSubstitution[] = [];
  let assignments = new Map<string, TeachingAssignment[]>();
  let labSubjectIds = new Set<string>();
  try {
    [legsByDate, substitutions] = await Promise.all([
      classAdjustmentLegsBetween(db, collegeId, dates[0], dates[dates.length - 1]),
      getActiveSubstitutionsForDates(db, collegeId, dates, { sectionIds: [section.id] }),
    ]);
    // Only a substitute can change the subject by their own assignment - nothing to read without one.
    if (substitutions.length) {
      assignments = await currentAssignmentsByFaculty(db, collegeId, section.id);
      const ids = usableDocIds(new Set([...liveSlots.map((s) => s.subjectId), ...[...assignments.values()].flat().map((a) => a.subjectId)]));
      const subjectDocs = db.collection("colleges").doc(collegeId).collection("subjects");
      const snaps = ids.length ? await db.getAll(...ids.map((id) => subjectDocs.doc(id))) : [];
      labSubjectIds = new Set(snaps.filter((s) => isLabSubjectType(s.get("type"))).map((s) => s.id));
    }
  } catch (err) {
    console.error("[studentSchedule] class changes", err);
    changesUnavailable = true;
    legsByDate = new Map();
    substitutions = [];
  }
  const substituteOf = new Map(substitutions.map((s) => [`${s.date}|${s.timetableSlotId}`, s]));
  const touched = (s: Slot, date: string) => substituteOf.has(`${date}|${s.id}`) || isGivenAway(s, legsByDate.get(date) ?? []);

  // Today's periods, and on later days only the ones that change.
  const candidates = await Promise.all(dates.map(async (date, i) => {
    const onDate = liveSlots.filter((s) => (i === 0 && s.day === day) || touched(s, date));
    return { date, slots: onDate.length ? await activeSlotsOn(db, collegeId, onDate, date) : [] };
  }));
  const relevant = candidates.flatMap((c) => c.slots);

  // A lab the section's faculty incharge set to "no batch" is for the whole section, so every student sees it;
  // otherwise a split lab period is shown only to its own batch.
  const labModes = await loadLabBatchModes(db, collegeId, relevant.map((s) => ({ sectionId: section.id, subjectId: s.subjectId })));
  const batchOf = (s: Slot) => effectiveLabBatch(s.labBatch, labModes, section.id, s.subjectId, s.facultyId, s.batchPinned, s);
  const lessons = candidates.flatMap(({ date, slots }) => slots
    .filter((s) => slotVisibleToStudent({ labBatch: batchOf(s) }, student.labBatch))
    .map((slot) => ({
      date,
      slot,
      lesson: lessonFor({
        slot,
        legs: legsByDate.get(date) ?? [],
        substitute: substituteOf.get(`${date}|${slot.id}`),
        sectionSlots: liveSlots,
        assignmentsByFaculty: assignments,
        labSubjectIds,
      }),
    })));

  // A change on a day with no class (holiday, semester over) is not shown.
  const changeDates = [...new Set(lessons.filter((l) => l.lesson.change).map((l) => l.date))];
  const who = classScopeOf(section);
  const closed = new Set<string>();
  await Promise.all(changeDates.map(async (date) => {
    if (await getNoClassReasonCached(db, collegeId, date, who)) closed.add(date);
  }));

  const subjectIds = [...new Set(lessons.flatMap((l) => [l.lesson.subjectId, l.slot.subjectId]).filter(Boolean))];
  const subjects = db.collection("colleges").doc(collegeId).collection("subjects");
  const subjectSnaps = subjectIds.length ? await db.getAll(...subjectIds.map((id) => subjects.doc(id))) : [];
  const codeById = new Map(subjectSnaps.map((s) => {
    const d = s.data() as { shortCode?: string; code?: string } | undefined;
    return [s.id, d?.shortCode || d?.code || ""] as const;
  }));
  const timeByPeriod = new Map(
    buildTimetableColumns(timing, { show: afterPeriodsOf(timing).map((a) => a.period) }).flatMap((c) => (c.kind === "period" ? [[c.periodNumber, c] as const] : [])),
  );

  const rows = lessons.map(({ date, slot, lesson }) => {
    const col = timeByPeriod.get(slot.periodNumber);
    const change = lesson.change && !closed.has(date)
      ? { ...lesson.change, originalCode: codeById.get(lesson.change.originalSubjectId) || lesson.change.originalSubjectName }
      : null;
    return {
      date,
      slot,
      subjectId: lesson.subjectId,
      row: {
        id: slot.id,
        periodNumber: slot.periodNumber,
        startTime: col?.startTime ?? "",
        endTime: col?.endTime ?? "",
        code: codeById.get(lesson.subjectId) || lesson.subjectName,
        subjectName: lesson.subjectName,
        faculty: lesson.facultyName,
        room: slot.classroom ?? "",
        labBatch: batchOf(slot) ?? "",
        change,
      } satisfies StudentPeriod,
    };
  });

  // Faculty of one subject in the same period show as one entry: the subject once, every faculty listed.
  const periods = new Map<string, StudentPeriod>();
  for (const r of rows.filter((x) => x.date === today && x.slot.day === day).sort((a, b) => a.row.periodNumber - b.row.periodNumber)) {
    const key = `${r.row.periodNumber}_${r.subjectId}`;
    const have = periods.get(key);
    if (!have) { periods.set(key, { ...r.row }); continue; }
    have.faculty = joinNames(have.faculty, r.row.faculty);
    have.labBatch = joinNames(have.labBatch, r.row.labBatch);
    have.room = have.room || r.row.room;
    have.change = have.change ?? r.row.change;
  }

  const changes = mergeChanges(rows.flatMap(({ date, subjectId, row }) => (row.change
    ? [{
        key: `${date}_${row.periodNumber}_${subjectId}`,
        date,
        periodNumber: row.periodNumber,
        startTime: row.startTime,
        endTime: row.endTime,
        kind: row.change.kind,
        code: row.code,
        subjectName: row.subjectName,
        faculty: row.faculty,
        originalCode: row.change.originalCode,
        originalSubjectName: row.change.originalSubjectName,
        originalFaculty: row.change.originalFacultyName,
        room: row.room,
        labBatch: row.labBatch,
      }]
    : [])))
    // A change on a date no class of the semester runs (class work over) is left out.
    .filter((c) => classRunsOn(timing, c.date));

  return { periods: [...periods.values()], changes, changesUnavailable };
}
