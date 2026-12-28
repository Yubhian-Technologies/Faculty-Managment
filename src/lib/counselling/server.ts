import { compareStudentsForList } from "@/lib/students/listOrder";
import { counsellingPeriodsEnabled } from "@/lib/counselling/enabled";
import type { Firestore } from "firebase-admin/firestore";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentSemester, resolveSectionCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { createAssignmentWithSlots } from "@/lib/teaching/createAssignment";
import { loadTimingLookup } from "@/lib/timetable/facultyOverlap";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { pinSlotWithChecks } from "@/lib/timetable/pinSlot";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { draftFacultyIds } from "@/lib/timetable/draftAccess";
import type { DraftSlot } from "@/types";
import { notify } from "@/lib/notify";
import {
  groupByCounsellor, planSync, precheckAdd,
  type CounsellingCell, type CounsellingStudent, type Precheck, type SectionCounsellors, type StoredCounsellingSlot,
} from "./rules";

// Reads and writes for Counselling periods. The cells of a section live in `counsellingPeriods/{sectionId}`; each
// counsellor of the section gets one FIXED timetable slot per cell (kind "COUNSELLING", tied to a per-counsellor
// teaching assignment of the Counselling subject), so Mark Attendance, reports and the timetables see an ordinary
// period. syncCounsellingSlots keeps them in line with the students' counsellors.

export const COUNSELLING_PERIODS = "counsellingPeriods";
const IN_LIMIT = 30;

const isCounsellingName = (name: string | undefined) => /counsel/i.test(name ?? "");

interface SectionInfo { id: string; name: string; department: string; courseId: string; year: number }
export interface CounsellingContext {
  section: SectionInfo;
  semester: number | null;
  academicYear: string;
  subject: { id: string; name: string; code: string; type?: string } | null;
}

const collegeRef = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);

export async function loadContext(db: Firestore, collegeId: string, sectionId: string): Promise<CounsellingContext | null> {
  const col = collegeRef(db, collegeId);
  const snap = await col.collection("sections").doc(sectionId).get();
  if (!snap.exists) return null;
  const x = snap.data() as { name: string; department: string; courseId: string; year: number };
  const section: SectionInfo = { id: sectionId, name: x.name, department: x.department, courseId: x.courseId, year: Number(x.year) };
  const [semester, academicYear, course] = await Promise.all([
    resolveSectionCurrentSemester(db, collegeId, section.courseId, section.year),
    resolveCollegeAcademicYear(db, collegeId),
    col.collection("courses").doc(section.courseId).get(),
  ]);
  // The Counselling subject assigned to this semester: a master subject is shared by the sibling departments of one
  // Course Catalog entry, so look under all of their course ids.
  const catalogId = (course.data() as { catalogId?: string } | undefined)?.catalogId;
  const courseIds = catalogId ? (await col.collection("courses").where("catalogId", "==", catalogId).get()).docs.map((d) => d.id) : [section.courseId];
  const assigned: { subjectId: string; subjectName: string; subjectCode: string; semester: number; year?: number }[] = [];
  for (let i = 0; i < courseIds.length; i += IN_LIMIT) {
    let query: FirebaseFirestore.Query = col.collection("subjectSemesterAssignments").where("courseId", "in", courseIds.slice(i, i + IN_LIMIT));
    // The semester is known: ask the database for that semester's rows only (the filter below keeps nothing else, and a plain
    // equality filter needs no index). The whole catalog's curriculum across every semester and department was about 1,200
    // documents on each call. No semester known (the course-year has no timing): every row is considered, as before.
    if (semester != null) query = query.where("semester", "==", semester);
    const rows = await query.get();
    for (const d of rows.docs) assigned.push(d.data() as (typeof assigned)[number]);
  }
  // Counselling went by other names in the curriculum ("Mentoring", "Counseling"): the semester's one subject of that
  // kind is the Counselling subject, a name with "counsel" first.
  const inSemester = assigned.filter((a) => (semester == null || Number(a.semester) === Number(semester)) && (a.year == null || Number(a.year) === section.year));
  const hit = inSemester.find((a) => isCounsellingName(a.subjectName)) ?? inSemester.find((a) => /mentor/i.test(a.subjectName ?? ""));
  let subject: CounsellingContext["subject"] = null;
  if (hit) {
    const master = await col.collection("subjects").doc(hit.subjectId).get();
    subject = { id: hit.subjectId, name: hit.subjectName, code: hit.subjectCode ?? "", type: (master.data() as { type?: string } | undefined)?.type };
  }
  return { section, semester, academicYear, subject };
}

export async function loadSectionCounsellors(db: Firestore, collegeId: string, ctx: CounsellingContext): Promise<SectionCounsellors> {
  const docs = await fetchSectionStudents(collegeRef(db, collegeId), {
    department: ctx.section.department, sectionName: ctx.section.name, year: ctx.section.year, courseId: ctx.section.courseId,
  });
  const students: CounsellingStudent[] = docs.sort(compareStudentsForList).map((s) => ({
    id: s.id, name: s.name, rollNumber: s.rollNumber ?? "", status: s.status, mentorUid: s.mentorUid ?? null, mentorName: s.mentorName ?? null,
  }));
  return groupByCounsellor(students);
}

/** The cells saved for this section's CURRENT semester (a record of an earlier semester is history). */
export async function loadCells(db: Firestore, collegeId: string, ctx: CounsellingContext): Promise<CounsellingCell[]> {
  const snap = await collegeRef(db, collegeId).collection(COUNSELLING_PERIODS).doc(ctx.section.id).get();
  const d = snap.data() as { semester?: number | null; academicYear?: string; cells?: CounsellingCell[] } | undefined;
  if (!d || !matchesCurrentSemester(d.semester ?? null, ctx.semester) || !matchesCurrentAcademicYear(d.academicYear ?? null, ctx.academicYear)) return [];
  return (d.cells ?? []).map((c) => ({ day: c.day, periodNumber: Number(c.periodNumber) }));
}

type SlotDoc = { id: string; kind?: string; counsellorUid?: string; day: string; periodNumber: number; semester?: number | null; academicYear?: string | null; assignmentId: string };

/** Counselling placed the old way: an ordinary slot of a subject named Counselling / Counseling / Mentoring (no `kind`). */
const isOldCounsellingSlot = (s: { kind?: string; subjectName?: string }) => !s.kind && /counsel|mentor/i.test(s.subjectName ?? "");

async function liveSectionSlots(db: Firestore, collegeId: string, ctx: CounsellingContext): Promise<SlotDoc[]> {
  const snap = await collegeRef(db, collegeId).collection("timetableSlots").where("sectionId", "==", ctx.section.id).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as object) }) as SlotDoc)
    .filter((s) => matchesCurrentSemester(s.semester ?? null, ctx.semester) && matchesCurrentAcademicYear(s.academicYear ?? null, ctx.academicYear));
}

export interface PeriodsView {
  enabled: boolean;
  subject: { id: string; name: string } | null;
  cells: CounsellingCell[];
  counsellors: { uid: string; name: string; students: number }[];
  students: number;
  unassigned: { id: string; name: string; rollNumber: string }[];
  /** Counselling still on the timetable as an ordinary subject (not yet a Counselling period): can be converted. */
  oldPeriods: { day: string; periodNumber: number; teacher: string }[];
}

export async function describePeriods(db: Firestore, collegeId: string, sectionId: string): Promise<PeriodsView | null> {
  const ctx = await loadContext(db, collegeId, sectionId);
  if (!ctx) return null;
  const [section, cells, slots] = await Promise.all([loadSectionCounsellors(db, collegeId, ctx), loadCells(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const old = slots.filter(isOldCounsellingSlot) as (SlotDoc & { facultyName?: string })[];
  return {
    enabled: await counsellingPeriodsEnabled(db, collegeId),
    oldPeriods: old.map((s) => ({ day: s.day, periodNumber: Number(s.periodNumber), teacher: s.facultyName ?? "" })).sort((a, b) => a.day.localeCompare(b.day) || a.periodNumber - b.periodNumber),
    subject: ctx.subject ? { id: ctx.subject.id, name: ctx.subject.name } : null,
    cells,
    counsellors: section.counsellors,
    students: section.active,
    unassigned: section.unassigned.map((s) => ({ id: s.id, name: s.name, rollNumber: s.rollNumber })),
  };
}

export type AddOutcome =
  | { ok: true; added: number }
  | { ok: false; code: string; message: string; needsConfirm?: { unassigned: number; counsellors: number; students: number } };

export async function checkAdd(db: Firestore, collegeId: string, sectionId: string, cell: CounsellingCell): Promise<{ ctx: CounsellingContext | null; check: Precheck | null }> {
  const ctx = await loadContext(db, collegeId, sectionId);
  if (!ctx) return { ctx: null, check: null };
  const [section, cells, slots] = await Promise.all([loadSectionCounsellors(db, collegeId, ctx), loadCells(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const here = slots.filter((s) => s.day === cell.day && Number(s.periodNumber) === cell.periodNumber);
  const check = precheckAdd({
    enabled: await counsellingPeriodsEnabled(db, collegeId),
    subjectFound: !!ctx.subject,
    sectionName: ctx.section.name,
    alreadyCounselling: cells.some((c) => c.day === cell.day && c.periodNumber === cell.periodNumber),
    cellOccupied: here.some((s) => s.kind !== "COUNSELLING"),
    section,
  });
  return { ctx, check };
}

export async function addCounsellingPeriod(
  db: Firestore, collegeId: string, sectionId: string, cell: CounsellingCell,
  opts: { confirmPartial: boolean; actor: { uid: string; name: string } }
): Promise<AddOutcome> {
  const { ctx, check } = await checkAdd(db, collegeId, sectionId, cell);
  if (!ctx || !check) return { ok: false, code: "NOT_FOUND", message: "Section not found. It may have been deleted." };
  if (!check.ok) return { ok: false, code: check.code, message: check.message };
  if (check.unassigned > 0 && !opts.confirmPartial) {
    return {
      ok: false, code: "PARTIAL",
      message: `${check.unassigned} of ${check.students} students in ${ctx.section.name} have no counsellor yet. They will have no Counselling attendance until one is assigned.`,
      needsConfirm: { unassigned: check.unassigned, counsellors: check.counsellors, students: check.students },
    };
  }
  const ref = collegeRef(db, collegeId).collection(COUNSELLING_PERIODS).doc(sectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? ((snap.data() as { cells?: CounsellingCell[] }).cells ?? []) : [];
    if (cur.some((c) => c.day === cell.day && c.periodNumber === cell.periodNumber)) return;
    tx.set(ref, {
      collegeId, sectionId, semester: ctx.semester, academicYear: ctx.academicYear, subjectId: ctx.subject!.id,
      cells: [...cur, cell], updatedBy: opts.actor.uid, updatedAt: new Date(),
    });
  });
  const sync = await syncCounsellingSlots(db, collegeId, sectionId, opts.actor);
  await writeAuditLogSafe(db, collegeId, {
    action: "COUNSELLING_PERIOD_ADDED", performedBy: opts.actor.uid, performedByName: opts.actor.name, targetId: sectionId,
    details: { sectionName: ctx.section.name, day: cell.day, periodNumber: cell.periodNumber, counsellors: check.counsellors, unassigned: check.unassigned },
  });
  return { ok: true, added: sync.added };
}

export async function removeCounsellingPeriod(
  db: Firestore, collegeId: string, sectionId: string, cell: CounsellingCell, actor: { uid: string; name: string }
): Promise<{ ok: boolean; removed: number }> {
  const ctx = await loadContext(db, collegeId, sectionId);
  if (!ctx) return { ok: false, removed: 0 };
  const ref = collegeRef(db, collegeId).collection(COUNSELLING_PERIODS).doc(sectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? ((snap.data() as { cells?: CounsellingCell[] }).cells ?? []) : [];
    const next = cur.filter((c) => !(c.day === cell.day && c.periodNumber === cell.periodNumber));
    tx.set(ref, {
      collegeId, sectionId, semester: ctx.semester, academicYear: ctx.academicYear, subjectId: ctx.subject?.id ?? null,
      cells: next, updatedBy: actor.uid, updatedAt: new Date(),
    });
  });
  const sync = await syncCounsellingSlots(db, collegeId, sectionId, actor);
  await writeAuditLogSafe(db, collegeId, {
    action: "COUNSELLING_PERIOD_REMOVED", performedBy: actor.uid, performedByName: actor.name, targetId: sectionId,
    details: { sectionName: ctx.section.name, day: cell.day, periodNumber: cell.periodNumber },
  });
  return { ok: true, removed: sync.removed };
}

export interface SyncResult { added: number; removed: number; withoutFacultyRecord: string[] }

/**
 * Brings the section's Counselling slots in line with the cells and the students' counsellors (see planSync). Safe to
 * run any time and as often as wanted; does nothing when the switch is off or the section has no Counselling period.
 * Submitted attendance is never touched: only slots and the counsellor's own counselling assignment change.
 */
export async function syncCounsellingSlots(db: Firestore, collegeId: string, sectionId: string, actor: { uid: string; name?: string }): Promise<SyncResult> {
  const none: SyncResult = { added: 0, removed: 0, withoutFacultyRecord: [] };
  if (!(await counsellingPeriodsEnabled(db, collegeId))) return none;
  const ctx = await loadContext(db, collegeId, sectionId);
  if (!ctx?.subject) return none;
  const col = collegeRef(db, collegeId);
  const [cells, section, slots] = await Promise.all([loadCells(db, collegeId, ctx), loadSectionCounsellors(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const existing: StoredCounsellingSlot[] = slots
    .filter((s) => s.kind === "COUNSELLING" && s.counsellorUid)
    .map((s) => ({ id: s.id, counsellorUid: s.counsellorUid!, day: s.day, periodNumber: Number(s.periodNumber) }));
  const plan = planSync(existing, cells, section.counsellors.map((c) => c.uid));
  if (plan.add.length === 0 && plan.remove.length === 0 && plan.droppedCounsellors.length === 0) return none;

  // Removals: the slots, and a counsellor with nothing left in this section no longer has a Counselling assignment here.
  for (const id of plan.remove) await col.collection("timetableSlots").doc(id).delete();
  if (plan.remove.length > 0) expireFacultySlots(collegeId); // the counsellors' shared timetable lists (lib/timetable/facultySlots.ts)
  const slotAssignment = new Map(slots.map((s) => [s.id, s.assignmentId]));
  for (const uid of plan.droppedCounsellors) {
    const ids = new Set(slots.filter((s) => s.counsellorUid === uid).map((s) => slotAssignment.get(s.id)).filter(Boolean) as string[]);
    for (const id of ids) await col.collection("teachingAssignments").doc(id).update({ isPast: true, updatedAt: new Date() });
  }

  // Additions: one counselling assignment per (section, counsellor), then a fixed slot per missing cell.
  const withoutFacultyRecord: string[] = [];
  let added = 0;
  const byCounsellor = new Map<string, { day: string; periodNumber: number }[]>();
  for (const a of plan.add) byCounsellor.set(a.counsellorUid, [...(byCounsellor.get(a.counsellorUid) ?? []), a]);
  const deptIndex = await loadDepartmentIndex(db, collegeId);
  const { lookup } = await loadTimingLookup(db, collegeId, [{ courseId: ctx.section.courseId, year: ctx.section.year }]);
  const isLiveSlot = makeLiveSlotPredicate(lookup, ctx.academicYear);
  const course = await col.collection("courses").doc(ctx.section.courseId).get();
  const courseData = (course.data() ?? {}) as { name?: string; departmentId?: string };
  const stamp = (uid: string) => (data: Record<string, unknown>) => stampDepartmentIds({ ...data, kind: "COUNSELLING", counsellorUid: uid }, deptIndex);

  for (const [uid, wanted] of byCounsellor) {
    const name = section.counsellors.find((c) => c.uid === uid)?.name ?? "Counsellor";
    const fac = (await col.collection("facultyMembers").where("userUid", "==", uid).limit(1).get()).docs[0];
    if (!fac) { withoutFacultyRecord.push(name); continue; }
    const facultyId = fac.id;
    const facultyName = String((fac.data() as { legalName?: string }).legalName ?? name);
    const mine = await col.collection("teachingAssignments").where("sectionId", "==", ctx.section.id).where("facultyId", "==", facultyId).get();
    const current = mine.docs.find((d) => {
      const a = d.data() as { counselling?: boolean; isPast?: boolean; subjectId?: string; timetableSemester?: number | null };
      return a.counselling === true && !a.isPast && a.subjectId === ctx.subject!.id && matchesCurrentSemester(a.timetableSemester ?? null, ctx.semester);
    });
    if (current) {
      for (const w of wanted) {
        const r = await pinSlotWithChecks({
          db, collegeId, assignmentId: current.id, facultyId, facultyName, courseId: ctx.section.courseId, year: ctx.section.year,
          sectionId: ctx.section.id, subjectId: ctx.subject!.id, subjectName: ctx.subject!.name, department: ctx.section.department,
          day: w.day, periodNumber: w.periodNumber, allowSplit: true, semester: ctx.semester, currentAcademicYear: ctx.academicYear,
          isLiveSlot, stamp: stamp(uid), writer: actor.uid,
        });
        if (r.ok) added++;
      }
      await current.ref.update({ hoursPerWeek: cells.length, updatedAt: new Date() });
    } else {
      const now = new Date();
      const nonTeaching = { isNonTeachingLoad: true, excludeFromResume: true };
      const assignment = stampDepartmentIds({
        collegeId, facultyId, facultyName, department: ctx.section.department, departmentId: courseData.departmentId, courseId: ctx.section.courseId,
        courseName: courseData.name ?? "", year: ctx.section.year, sectionId: ctx.section.id, sectionName: ctx.section.name,
        subjectId: ctx.subject!.id, subjectName: ctx.subject!.name, subjectCode: ctx.subject!.code, subjectType: ctx.subject!.type,
        ...nonTeaching, counselling: true, counsellorUid: uid, hoursPerWeek: cells.length,
        assignedBy: actor.uid, assignedByName: actor.name ?? "Counselling", createdAt: now, updatedAt: now,
        assignmentAcademicYear: "", assignmentSemester: "", ...(ctx.semester != null ? { timetableSemester: ctx.semester } : {}),
      }, deptIndex);
      const r = await createAssignmentWithSlots({
        db, collegeId, assignment, facultyId, facultyName, sectionId: ctx.section.id, sectionName: ctx.section.name,
        subjectId: ctx.subject!.id, subjectName: ctx.subject!.name, courseId: ctx.section.courseId, year: ctx.section.year,
        department: ctx.section.department, timetableSemester: ctx.semester, isPast: false, isLab: false,
        slots: wanted.map((w) => ({ day: w.day, periodNumber: w.periodNumber, allowSplit: true })),
        stampSlot: stamp(uid), currentAcademicYear: ctx.academicYear, writer: actor.uid, now,
      });
      if (r.ok) added += r.slotIds.length;
    }
    await notify(db, collegeId, uid, "MENTEES_ASSIGNED", "Counselling period added to your timetable",
      `A Counselling period for ${ctx.section.name} is now on your timetable. You take attendance of your own students in it.`, "/panel/mark-attendance");
  }

  if (added > 0 || plan.remove.length > 0) {
    await writeAuditLogSafe(db, collegeId, {
      action: "COUNSELLING_PERIOD_SYNCED", performedBy: actor.uid, performedByName: actor.name ?? "System", targetId: sectionId,
      details: { sectionName: ctx.section.name, added, removed: plan.remove.length, withoutFacultyRecord },
    });
  }
  return { added, removed: plan.remove.length, withoutFacultyRecord };
}

/** Sections that have a Counselling period (for the nightly sweep). */
export async function sectionsWithCounselling(db: Firestore, collegeId: string): Promise<string[]> {
  const snap = await collegeRef(db, collegeId).collection(COUNSELLING_PERIODS).get();
  return snap.docs.filter((d) => ((d.data() as { cells?: unknown[] }).cells ?? []).length > 0).map((d) => d.id);
}

/** Resyncs every section of the given ids; one failing section never stops the rest. */
export async function syncSections(db: Firestore, collegeId: string, sectionIds: string[], actor: { uid: string; name?: string }): Promise<void> {
  if (!(await counsellingPeriodsEnabled(db, collegeId))) return;
  const have = new Set(await sectionsWithCounselling(db, collegeId));
  for (const id of [...new Set(sectionIds)].filter((s) => have.has(s))) {
    try { await syncCounsellingSlots(db, collegeId, id, actor); }
    catch (err) { console.error("[counselling/sync]", id, err); }
  }
}


/**
 * After students got / lost / changed counsellor: resync the sections they sit in (only sections that have a Counselling
 * period, only when the switch is on - otherwise this costs one small read). Never throws: the counsellor change already
 * succeeded, and the nightly sweep catches anything missed here.
 */
export async function syncForStudents(
  db: Firestore, collegeId: string,
  students: { department?: string; section?: string; year?: number }[],
  actor: { uid: string; name?: string }
): Promise<void> {
  try {
    if (students.length === 0 || !(await counsellingPeriodsEnabled(db, collegeId))) return;
    const have = new Set(await sectionsWithCounselling(db, collegeId));
    if (have.size === 0) return;
    const places = new Map(students.map((s) => [`${s.department}|${s.section}|${s.year}`, s]));
    const ids: string[] = [];
    for (const p of places.values()) {
      const rows = await collegeRef(db, collegeId).collection("sections")
        .where("department", "==", p.department ?? "").where("name", "==", p.section ?? "").where("year", "==", p.year ?? 0).get();
      for (const d of rows.docs) if (have.has(d.id)) ids.push(d.id);
    }
    await syncSections(db, collegeId, ids, actor);
  } catch (err) {
    console.error("[counselling/syncForStudents]", err);
  }
}

export type ConvertOutcome =
  | { ok: true; dryRun: boolean; cells: CounsellingCell[]; removedSlots: number; retiredAssignments: number; added: number }
  | { ok: false; code: string; message: string; needsConfirm?: { unassigned: number; counsellors: number; students: number } };

/**
 * Moves a section from Counselling-as-a-subject to Counselling periods: the days / periods of the old subject's slots
 * become Counselling cells, the old slots are removed, the old assignments are retired (isPast - their attendance and
 * history stay attached), the section's draft no longer places them, and each counsellor (the students' existing
 * mentorUid) gets a slot per cell. Needs counsellors assigned, like adding a period. `dryRun` only reports.
 */
export async function convertOldCounselling(
  db: Firestore, collegeId: string, sectionId: string,
  opts: { dryRun: boolean; confirmPartial: boolean; actor: { uid: string; name: string } }
): Promise<ConvertOutcome> {
  const ctx = await loadContext(db, collegeId, sectionId);
  if (!ctx) return { ok: false, code: "NOT_FOUND", message: "Section not found. It may have been deleted." };
  const [section, existingCells, slots] = await Promise.all([loadSectionCounsellors(db, collegeId, ctx), loadCells(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const old = slots.filter(isOldCounsellingSlot);
  if (old.length === 0) return { ok: false, code: "NOTHING_TO_CONVERT", message: "This section has no Counselling periods set up the old way." };
  const check = precheckAdd({ enabled: await counsellingPeriodsEnabled(db, collegeId), subjectFound: !!ctx.subject, sectionName: ctx.section.name, cellOccupied: false, alreadyCounselling: false, section });
  if (!check.ok) return { ok: false, code: check.code, message: check.message };
  if (check.unassigned > 0 && !opts.confirmPartial) {
    return {
      ok: false, code: "PARTIAL",
      message: `${check.unassigned} of ${check.students} students in ${ctx.section.name} have no counsellor yet. They will have no Counselling attendance until one is assigned.`,
      needsConfirm: { unassigned: check.unassigned, counsellors: check.counsellors, students: check.students },
    };
  }
  const seen = new Set<string>();
  const cells: CounsellingCell[] = [];
  for (const c of [...existingCells, ...old.map((s) => ({ day: s.day, periodNumber: Number(s.periodNumber) }))]) {
    const k = `${c.day}:${c.periodNumber}`;
    if (!seen.has(k)) { seen.add(k); cells.push(c); }
  }
  const assignmentIds = [...new Set(old.map((s) => s.assignmentId))];
  if (opts.dryRun) return { ok: true, dryRun: true, cells, removedSlots: old.length, retiredAssignments: assignmentIds.length, added: 0 };

  const col = collegeRef(db, collegeId);
  // Cells first: if anything below stops half way, Refresh Counsellors finishes the job from the saved cells.
  await col.collection(COUNSELLING_PERIODS).doc(sectionId).set({
    collegeId, sectionId, semester: ctx.semester, academicYear: ctx.academicYear, subjectId: ctx.subject!.id,
    cells, updatedBy: opts.actor.uid, updatedAt: new Date(),
  });
  for (const s of old) await col.collection("timetableSlots").doc(s.id).delete();
  if (old.length > 0) expireFacultySlots(collegeId);
  for (const id of assignmentIds) await col.collection("teachingAssignments").doc(id).update({ isPast: true, updatedAt: new Date() });
  // A draft that still places the old subject would clash with the new period when published.
  const drafts = await col.collection("timetableDrafts").where("sectionId", "==", sectionId).get();
  const gone = new Set(assignmentIds);
  for (const d of drafts.docs) {
    const draftSlots = ((d.data() as { slots?: DraftSlot[] }).slots ?? []);
    const kept = draftSlots.filter((s) => !gone.has(s.assignmentId));
    if (kept.length !== draftSlots.length) await d.ref.update({ slots: kept, facultyIds: draftFacultyIds(kept), updatedAt: new Date() });
  }
  const sync = await syncCounsellingSlots(db, collegeId, sectionId, opts.actor);
  await writeAuditLogSafe(db, collegeId, {
    action: "COUNSELLING_PERIOD_CONVERTED", performedBy: opts.actor.uid, performedByName: opts.actor.name, targetId: sectionId,
    details: { sectionName: ctx.section.name, cells: cells.length, removedSlots: old.length, retiredAssignments: assignmentIds.length, added: sync.added },
  });
  return { ok: true, dryRun: false, cells, removedSlots: old.length, retiredAssignments: assignmentIds.length, added: sync.added };
}
