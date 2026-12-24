import type { Firestore } from "firebase-admin/firestore";
import { batchAssignmentId, batchLoadId, batchRoster, type BatchRoster } from "@/lib/openElectives/batchRoster";
import { memberSectionsLabel } from "@/lib/openElectives/slotDisplay";
import { deleteAssignmentWithSlots } from "@/lib/teaching/deleteAssignment";
import { deleteTimetableSlotAtomically } from "@/lib/timetable/deleteSlot";
import { pinSlotsBatchWithChecks } from "@/lib/timetable/pinSlot";
import { findOverlap, loadTimingLookup, periodInterval, formatInterval, type TimingLookup } from "@/lib/timetable/facultyOverlap";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { afterCollegeTime, isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import { loadAfterCollegeByYear } from "@/lib/timetable/afterCollegePeriodsServer";
import { findClashes, type Clash, type ClashSlot } from "./clash";
import { batchPlans, sortedBatches, type ProgrammeBatchPlan } from "./batches";
import {
  PROGRAMME_BATCH, programmeClassId, programmeKindOf, programmeTermId,
  type ProgrammeKind, type ProgrammePeriod,
} from "./rules";

export const college = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);

export interface ProgrammeTerm { academicYear: string; semester: number }

export interface Offering {
  classId: string;
  kind: ProgrammeKind;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  shortCode: string;
  hoursPerWeek: number;
  departmentId: string;
  department: string;
  courseId: string;
  catalogId: string;
  courseName: string;
  year: number;
}

/** The class's own record for a term: what was decided, from which the section assignments and slots are built. */
export interface ProgrammeClassDoc {
  classId: string;
  programme: ProgrammeKind;
  subjectId: string;
  departmentId: string;
  department: string;
  year: number;
  academicYear: string;
  semester: number;
  /** Batch 1's faculty and periods (the fields every class has always had). */
  facultyId?: string;
  facultyName?: string;
  periods?: ProgrammePeriod[];
  /** Batches 2, 3 ... (batch 1 lives in the fields above, so a class with one batch is stored exactly as before). */
  batches?: Record<string, ProgrammeBatchPlan>;
}

export { batchPlans, sortedBatches, withBatchPlan, type ProgrammeBatchPlan } from "./batches";

export const classRef = (db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm) =>
  college(db, collegeId).collection("programmeClasses").doc(programmeTermId(classId, term.academicYear, term.semester));

/** Every Honors / Minor subject assigned to this year and semester, one per offering department. */
export async function loadOfferings(db: Firestore, collegeId: string, year: number, semester: number): Promise<Offering[]> {
  const c = college(db, collegeId);
  const snap = await c.collection("subjectSemesterAssignments").where("semester", "==", semester).get();
  const rows = snap.docs.map((d) => d.data()).filter((r) => Number(r.year ?? Math.ceil(semester / 2)) === year && r.subjectId && r.departmentId);
  if (rows.length === 0) return [];
  const unique = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))];
  const read = async (name: string, ids: string[]) =>
    new Map(ids.length ? (await db.getAll(...ids.map((id) => c.collection(name).doc(id)))).filter((s) => s.exists).map((s) => [s.id, s.data()!] as const) : []);
  const [subjects, departments, courses] = await Promise.all([
    read("subjects", unique(rows.map((r) => r.subjectId))),
    read("departments", unique(rows.map((r) => r.departmentId))),
    read("courses", unique(rows.map((r) => r.courseId))),
  ]);
  const out = new Map<string, Offering>();
  for (const r of rows) {
    const subject = subjects.get(String(r.subjectId));
    const department = departments.get(String(r.departmentId));
    const kind = programmeKindOf(subject?.category ?? r.category);
    if (!kind || !department) continue;
    const course = courses.get(String(r.courseId));
    const classId = programmeClassId(String(r.subjectId), String(r.departmentId));
    out.set(classId, {
      classId, kind, subjectId: String(r.subjectId),
      subjectName: String(subject?.name ?? r.subjectName ?? ""), subjectCode: String(subject?.code ?? r.subjectCode ?? ""),
      shortCode: String(subject?.shortCode ?? ""), hoursPerWeek: Number(r.hoursPerWeek ?? subject?.hoursPerWeek ?? 0),
      departmentId: String(r.departmentId), department: String(department.name ?? ""),
      courseId: String(r.courseId ?? ""), catalogId: String(course?.catalogId ?? subject?.catalogId ?? ""),
      courseName: String(course?.name ?? ""), year,
    });
  }
  return [...out.values()].sort((a, b) => a.department.localeCompare(b.department) || a.subjectName.localeCompare(b.subjectName));
}

/** The enrolments of one class in a term. */
export function classEnrollments(db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm) {
  return college(db, collegeId).collection("openElectiveEnrollments")
    .where("groupId", "==", classId).where("academicYear", "==", term.academicYear).where("semester", "==", term.semester).get();
}

export const classRoster = (db: Firestore, collegeId: string, o: { classId: string; subjectId: string }, term: ProgrammeTerm, batch: string = PROGRAMME_BATCH) =>
  batchRoster(db, collegeId, { groupId: o.classId, subjectId: o.subjectId, batch, ...term });

type Slot = {
  id: string; sectionId: string; day: string; periodNumber: number; subjectName?: string; courseId: string; year: number;
  facultyId?: string; electiveGroupId?: string; electiveBatch?: string; programme?: string; semester?: number | null; academicYear?: string; kind?: string;
};

async function slotsWhere(db: Firestore, collegeId: string, field: string, values: string[]): Promise<Slot[]> {
  const col = college(db, collegeId).collection("timetableSlots");
  const chunks = Array.from({ length: Math.ceil(values.length / 30) }, (_, i) => values.slice(i * 30, i * 30 + 30));
  const snaps = await Promise.all(chunks.map((v) => col.where(field, "in", v).get()));
  return snaps.flatMap((s) => s.docs.map((d) => ({ ...(d.data() as Omit<Slot, "id">), id: d.id })));
}

const inTerm = (s: Slot, term: ProgrammeTerm) =>
  matchesCurrentSemester(s.semester, term.semester) && matchesCurrentAcademicYear(s.academicYear, term.academicYear);

/** "HH:MM-HH:MM" of a period under a course-year's timing. */
export function periodTime(lookup: TimingLookup, courseId: string, year: number, periodNumber: number): string | null {
  const i = periodInterval(lookup(courseId, year), periodNumber);
  return i ? formatInterval(i) : null;
}

/** What stops `periods` from holding for this roster (students' classes), and for this faculty member. */
export async function classClashes(
  db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm,
  roster: Pick<BatchRoster, "students" | "sections">, periods: ProgrammePeriod[], facultyId?: string, batch: string = PROGRAMME_BATCH,
): Promise<Clash[]> {
  if (periods.length === 0) return [];
  const slots = roster.sections.length
    ? (await slotsWhere(db, collegeId, "sectionId", roster.sections.map((s) => s.id))).filter((s) => !isOverlaySlot(s) && inTerm(s, term))
    : [];
  const otherIds = [...new Set(slots.map((s) => (s.programme ? s.electiveGroupId : undefined)).filter((v): v is string => !!v && v !== classId))];
  const otherClassStudents = new Map(await Promise.all(otherIds.map(async (id) =>
    [id, new Set((await classEnrollments(db, collegeId, id, term)).docs.map((d) => String(d.get("studentId"))))] as const)));
  const own = facultyId ? await slotsWhere(db, collegeId, "facultyId", [facultyId]) : [];
  const { lookup } = await loadTimingLookup(db, collegeId, [...roster.sections.map((s) => ({ courseId: s.courseId, year: s.year })), ...own.map((s) => ({ courseId: s.courseId, year: s.year }))]);
  const sectionById = new Map(roster.sections.map((s) => [s.id, s]));
  // An after-college period's time is the College Office's list for the section's year of study, not a course-year's own.
  const afterByYear = periods.some((p) => isAfterCollegePeriod(p.periodNumber)) ? await loadAfterCollegeByYear(db, collegeId) : {};

  const clashes = findClashes({
    classId,
    periods,
    // One row per student, so a clash names who is in two places.
    sections: roster.students.map((r) => ({ id: r.sectionId, label: r.student.rollNumber || r.student.name, studentIds: [r.student.id] })),
    slots: slots.map((s): ClashSlot => ({
      sectionId: s.sectionId, day: s.day, periodNumber: s.periodNumber, subjectName: s.subjectName ?? "another class",
      ...(s.programme ? { classId: s.electiveGroupId } : {}),
    })),
    timeOf: (sectionId, periodNumber) => {
      const sec = sectionById.get(sectionId)!;
      if (isAfterCollegePeriod(periodNumber)) return afterCollegeTime(afterByYear[sec.year] ?? [], periodNumber);
      return periodTime(lookup, sec.courseId, sec.year, periodNumber);
    },
    otherClassStudents,
  });

  // The faculty member elsewhere at the same clock time.
  const live = makeLiveSlotPredicate(lookup, term.academicYear);
  // Another batch of this same class is a different class for the faculty member, so only this batch's own slots are left out.
  const busy = own.filter((s) => !(s.electiveGroupId === classId && String(s.electiveBatch ?? PROGRAMME_BATCH) === batch) && !isOverlaySlot(s) && live(s));
  const sample = roster.sections[0];
  for (const p of periods) {
    if (!sample) break;
    const hit = findOverlap({ day: p.day, periodNumber: p.periodNumber, courseId: sample.courseId, year: sample.year }, busy, lookup);
    if (hit) clashes.push({ day: p.day, periodNumber: p.periodNumber, section: "Faculty", reason: `Already teaching ${hit.subjectName ?? "another class"}.` });
  }
  return clashes;
}

/**
 * Makes the section assignments and timetable slots match the class record and its current students, batch by batch: a
 * section gets a batch's assignment and periods when its first student opts into that batch and loses them when its last
 * one leaves. Attendance is kept apart (`programmeAttendance`), so removing a section loses no history. Returns why a
 * section could not be placed, or null.
 */
export async function syncProgrammeClass(
  db: Firestore, collegeId: string, o: Offering, term: ProgrammeTerm, actor: { uid: string; role: string },
): Promise<string | null> {
  const c = college(db, collegeId);
  const [klassSnap, existingSnap, slotSnap] = await Promise.all([
    classRef(db, collegeId, o.classId, term).get(),
    c.collection("teachingAssignments").where("electiveGroupId", "==", o.classId).get(),
    c.collection("timetableSlots").where("electiveGroupId", "==", o.classId).get(),
  ]);
  const klass = klassSnap.data() as ProgrammeClassDoc | undefined;
  const plans = batchPlans(klass);
  const existingAll = existingSnap.docs.filter((d) => d.get("timetableSemester") === term.semester && d.get("sectionId"));
  const slotsAll = slotSnap.docs.map((d) => ({ ...(d.data() as Omit<Slot, "id">), id: d.id })).filter((s) => inTerm(s, term));
  // A batch that was removed from the record still has assignments and slots to clear.
  const batchIds = sortedBatches([
    ...Object.keys(plans),
    ...existingAll.map((d) => String(d.get("electiveBatch") ?? PROGRAMME_BATCH)),
    ...slotsAll.map((s) => String(s.electiveBatch ?? PROGRAMME_BATCH)),
  ]);
  for (const batch of batchIds) {
    const problem = await syncBatch(db, collegeId, o, term, actor, {
      batch, plan: plans[batch] ?? {},
      existing: existingAll.filter((d) => String(d.get("electiveBatch") ?? PROGRAMME_BATCH) === batch),
      allExisting: existingSnap.docs,
      slots: slotsAll.filter((s) => String(s.electiveBatch ?? PROGRAMME_BATCH) === batch),
    });
    if (problem) return problem;
  }
  return null;
}

async function syncBatch(
  db: Firestore, collegeId: string, o: Offering, term: ProgrammeTerm, actor: { uid: string; role: string },
  input: {
    batch: string; plan: ProgrammeBatchPlan; existing: FirebaseFirestore.QueryDocumentSnapshot[];
    allExisting: FirebaseFirestore.QueryDocumentSnapshot[]; slots: Slot[];
  },
): Promise<string | null> {
  const c = college(db, collegeId);
  const { batch, existing, slots } = input;
  const facultyId = input.plan.facultyId ?? "";
  const roster = facultyId ? await classRoster(db, collegeId, o, term, batch) : { students: [], sections: [], unresolved: [] };
  const periods = facultyId ? input.plan.periods ?? [] : [];

  const wanted = new Map(roster.sections.map((s) => [batchAssignmentId(o.classId, batch, term.semester, s.id), s]));
  const isWantedSlot = (s: Slot) => wanted.has(batchAssignmentId(o.classId, batch, term.semester, s.sectionId))
    && periods.some((p) => p.day === s.day && p.periodNumber === s.periodNumber);
  // A slot held by another faculty member is replaced too.
  const stale = slots.filter((s) => !isWantedSlot(s) || s.facultyId !== facultyId);
  if (stale.length > 0) {
    const out = await deleteTimetableSlotAtomically(db, collegeId, stale[0].id, stale.slice(1).map((s) => s.id), actor.uid);
    if (!out.ok) return out.error;
    expireFacultySlots(collegeId);
  }
  for (const d of existing) if (!wanted.has(d.id)) await deleteAssignmentWithSlots(db, collegeId, d.id, actor.uid);

  const loadRef = c.collection("teachingAssignments").doc(batchLoadId(o.classId, batch, term.semester));
  if (!facultyId) { await loadRef.delete(); return null; }

  const now = new Date();
  const facultyName = input.plan.facultyName ?? "";
  const shared = {
    collegeId, facultyId, facultyName, subjectId: o.subjectId, subjectName: o.subjectName, subjectCode: o.subjectCode,
    ...(o.shortCode ? { shortCode: o.shortCode } : {}), hoursPerWeek: o.hoursPerWeek,
    electiveGroupId: o.classId, electiveBatch: batch, programme: o.kind,
    assignedBy: actor.uid, assignedByName: actor.role, updatedAt: now,
  };
  const createdAt = (id: string) => input.allExisting.find((d) => d.id === id)?.get("createdAt") ?? now;
  const writer = db.batch();
  for (const [id, sec] of wanted) {
    writer.set(c.collection("teachingAssignments").doc(id), {
      ...shared, courseId: sec.courseId, courseName: sec.courseName, year: sec.year, sectionId: sec.id, sectionName: sec.name,
      department: sec.department, timetableSemester: term.semester, excludeFromResume: true, createdAt: createdAt(id),
    }, { merge: true });
  }
  writer.set(loadRef, {
    ...shared, department: o.department, academicYear: term.academicYear, semester: term.semester,
    section: memberSectionsLabel(roster.sections), courseName: o.courseName, year: o.year, createdAt: createdAt(loadRef.id),
  }, { merge: true });
  await writer.commit();

  const have = new Set(slots.filter((s) => !stale.includes(s)).map((s) => `${s.sectionId}|${s.day}|${s.periodNumber}`));
  const missing = [...wanted].flatMap(([assignmentId, sec]) =>
    periods.filter((p) => !have.has(`${sec.id}|${p.day}|${p.periodNumber}`)).map((p) => ({ assignmentId, sec, p })));
  if (missing.length === 0) return null;

  const [{ lookup }, deptIndex, currentAcademicYear] = await Promise.all([
    loadTimingLookup(db, collegeId, roster.sections.map((s) => ({ courseId: s.courseId, year: s.year }))),
    loadDepartmentIndex(db, collegeId),
    resolveCollegeAcademicYear(db, collegeId),
  ]);
  // One transaction per period, over every section that needs it.
  for (const p of periods) {
    const items = missing.filter((m) => m.p === p).map(({ assignmentId, sec }) => ({
      db, collegeId, assignmentId, facultyId, facultyName, courseId: sec.courseId, year: sec.year, sectionId: sec.id,
      subjectId: o.subjectId, subjectName: o.subjectName, department: sec.department, day: p.day, periodNumber: p.periodNumber,
      classroom: p.classroom ?? null, allowSplit: true, programme: o.kind, semester: term.semester, currentAcademicYear,
      isLiveSlot: makeLiveSlotPredicate(lookup, currentAcademicYear), writer: actor.uid,
      stamp: (data: Record<string, unknown>) => ({ ...stampDepartmentIds(data, deptIndex), electiveGroupId: o.classId, electiveBatch: batch, programme: o.kind }),
    }));
    if (items.length === 0) continue;
    const out = await pinSlotsBatchWithChecks(items);
    if (!out.ok) return out.error;
    expireFacultySlots(collegeId);
  }
  return null;
}
