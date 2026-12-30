import { isProgramme } from "@/lib/programmes/rules";
import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { leavePartOn, type LeaveSpan } from "@/lib/leave/leaveDayParts";
import { isFacultyAvailable } from "@/types";
import type { ClassAdjustment, ClassAdjustmentKind, ClassAdjustmentLeg, FacultyMember, TeachingAssignment } from "@/types";
import { getFacultyPeriodsForDate, type FacultyPeriodOnDate } from "@/lib/timetable/currentPeriod";
import { getNoClassReason } from "@/lib/studentAttendance/classDay";
import { getActiveSubstitutionsForDates } from "@/lib/leave/periodCoverage";
import { slotsNamedByUndecidedLeave, UNDECIDED_LEAVE_STATUSES } from "@/lib/leave/substitutionInForce";
import type { LeaveRequest } from "@/types/leave";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { istDateKey } from "@/lib/attendance/istTime";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { invalidateClassAdjustmentCache } from "./inForce";
import { clashWith, siblingHandOvers, dateProblem, electiveKeyOf, foldElectivePeriods, legDateOf, MAX_REASON, periodLabel, returnDateProblem, slotLockId, storedDates } from "./rules";
import { dmy } from "@/lib/utils";
import { arrangeFacultyRows, arrangeWithOrders, loadArrangedOrdersSafe } from "@/lib/faculty/facultyOrder";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";

// "Adjust / Swap a Class" - server side (types/classAdjustment.ts). The colleague who takes a period teaches their
// OWN subject in it, so they must hold a current teaching assignment on that section. Every check is re-run on
// create and on accept; a period sits in at most one open adjustment (lock docs, claimed in the create transaction).

export class AdjustmentError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const PAGE_LINK = "/leave/adjustments";
const col = (db: Firestore, c: string) => db.collection("colleges").doc(c);
const LOCKS = "classAdjustmentLocks";

export function todayIST(): string {
  return istDateKey(new Date());
}

interface Faculty { id: string; name: string; userUid?: string; department?: string }

async function loadFaculty(db: Firestore, c: string, ids: string[]): Promise<Map<string, Faculty>> {
  const uniq = [...new Set(ids)].filter(Boolean);
  const out = new Map<string, Faculty>();
  if (!uniq.length) return out;
  const snaps = await db.getAll(...uniq.map((id) => col(db, c).collection("facultyMembers").doc(id)));
  for (const s of snaps) {
    if (!s.exists) continue;
    const f = s.data() as FacultyMember;
    out.set(s.id, { id: s.id, name: facultyDisplayName(f), userUid: f.userUid, department: f.department });
  }
  return out;
}

/** Approved leave of a login on the date, as clock ranges (half days block their half). */
async function leaveRanges(db: Firestore, c: string, uid: string | undefined, date: string) {
  if (!uid) return [];
  const snap = await col(db, c).collection("leaveRequests").where("uid", "==", uid).where("status", "==", "APPROVED").get();
  const out: { slotId: string; startTime: string; endTime: string; label: string }[] = [];
  for (const d of snap.docs) {
    if ((d.data() as { isLateAttendancePenalty?: boolean }).isLateAttendancePenalty) continue; // the late check-in CL deduction: not a day away
    // The part of `date` the leave takes (a half day, or a range's half-day end - lib/leave/leaveDayParts.ts).
    const part = leavePartOn(d.data() as LeaveSpan, date);
    if (!part) continue;
    const range = part === "FN" ? { startTime: "00:00", endTime: "13:00" } : part === "AN" ? { startTime: "13:00", endTime: "23:59" } : { startTime: "00:00", endTime: "23:59" };
    out.push({ slotId: `leave_${d.id}`, ...range, label: "on approved leave" });
  }
  return out;
}

interface Busy { slotId: string; startTime: string; endTime: string; label: string }

/** What keeps a person from teaching at a time that day: their periods (after adjustments) and approved leave. */
async function busyOf(db: Firestore, c: string, f: Faculty, date: string, shared = false): Promise<{ periods: FacultyPeriodOnDate[]; busy: Busy[] }> {
  const [periods, leave] = await Promise.all([getFacultyPeriodsForDate(db, c, f.id, date, undefined, shared ? { sharedSlots: true } : {}), leaveRanges(db, c, f.userUid || f.id, date)]); // a record with no linked login keeps the id its login uses (resolveLoginUidForFacultyMember)
  const busy: Busy[] = [
    ...periods.map((p) => ({ slotId: p.adjustedFrom ? `adj_${p.slot.id}` : p.slot.id, startTime: p.startTime, endTime: p.endTime, label: `teaching ${p.slot.subjectName} in ${periodLabel({ periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime })}` })),
    ...leave,
  ];
  return { periods, busy };
}

/** Approved leave (a whole day, or a half: forenoon until 13:00, afternoon from 13:00). */
const isLeave = (b: Busy) => b.slotId.startsWith("leave_");

function busyMessage(name: string, clash: Busy | null): string | null {
  return clash ? `${name} is ${clash.label}.` : null;
}

async function currentAssignmentsBySection(db: Firestore, c: string, sectionIds: string[]) {
  const out = new Map<string, (TeachingAssignment & { id: string })[]>();
  const status = assignmentSemesterClassifier(db, c);
  const ids = [...new Set(sectionIds)];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await col(db, c).collection("teachingAssignments").where("sectionId", "in", ids.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const a = { ...(d.data() as TeachingAssignment), id: d.id };
      // A CRT assignment is not a subject taught there: it can't be what a colleague teaches in a taken-over class.
      if (a.isPast || a.crt || !a.sectionId || !a.facultyId) continue;
      // "Teaches that section" = this semester's assignments only.
      if ((await status(a)) !== "CURRENT") continue;
      out.set(a.sectionId, [...(out.get(a.sectionId) ?? []), a]);
    }
  }
  return out;
}

async function openLockedSlots(db: Firestore, c: string, date: string): Promise<Set<string>> {
  const snap = await col(db, c).collection(LOCKS).where("date", "==", date).get();
  return new Set(snap.docs.map((d) => d.id));
}

/** Slots on the date someone else is covering through an approved leave substitution. */
async function substitutedSlotIds(db: Firestore, c: string, date: string): Promise<Set<string>> {
  const subs = await getActiveSubstitutionsForDates(db, c, [date], { fresh: true });
  const out = new Set(subs.filter((s) => s.date === date).map((s) => s.timetableSlotId));
  // Also a period a leave still being decided has named a substitute for, accepted or not yet: otherwise a hand-over
  // made in that gap leaves two people each thinking the class is theirs. (A handful of documents: leaves awaiting a decision.)
  const undecided = await col(db, c).collection("leaveRequests").where("status", "in", [...UNDECIDED_LEAVE_STATUSES]).get();
  for (const d of undecided.docs) for (const id of slotsNamedByUndecidedLeave(d.data() as LeaveRequest, date)) out.add(id);
  return out;
}

async function sessionExists(db: Firestore, c: string, assignmentId: string, date: string, period: number): Promise<boolean> {
  return (await col(db, c).collection("studentAttendance").doc(`${assignmentId}_${date}_${period}`).get()).exists;
}

// ---------------------------------------------------------------------------------------------------------------
// Options: the requester's periods that day, and for each the colleagues who teach that section (free or not),
// with - for a swap - the colleague's periods that day in sections the requester teaches.

export interface SwapOption {
  slotId: string; periodNumber: number; startTime: string; endTime: string;
  sectionId: string; sectionName: string; subjectName: string;
  myAssignments: { id: string; subjectName: string }[];
  blocked: string | null;
}
export interface CandidateOption {
  facultyId: string; name: string; department: string;
  assignments: { id: string; subjectName: string }[];
  busy: string | null;
  swaps: SwapOption[];
}
export interface PeriodOption {
  slotId: string; periodNumber: number; startTime: string; endTime: string;
  sectionId: string; sectionName: string; department: string; subjectName: string; assignmentId: string;
  blocked: string | null;
  candidates: CandidateOption[];
  /** An elective batch's period: one row for every section it sits in, handed over together (attendance only, no swap). */
  elective?: { groupId: string; batch: string; displayCode?: string; slots: { slotId: string; sectionId: string; sectionName: string; assignmentId: string }[] };
}

function giveable(p: FacultyPeriodOnDate, facultyId: string): boolean {
  return !p.adjustedFrom && !p.unavailableReason && p.slot.facultyId === facultyId && !!p.slot.sectionId && !p.slot.labBatch;
}

/** `noLimit`: an HOD arranging for their faculty may pick any later date (a faculty member's own request stays within MAX_DAYS_AHEAD). */
export async function buildOptions(db: Firestore, c: string, requesterId: string, date: string, opts: { noLimit?: boolean; shared?: boolean; swapDate?: string } = {}): Promise<{ requester: Faculty; periods: PeriodOption[]; noClassReason?: string; swapNoClassReason?: string }> {
  // `shared`: only the options screens (GET) - people's slots from the fleet-shared list. createAdjustment calls this as its check: live.
  const shared = opts.shared === true;
  const problem = dateProblem(date, todayIST(), opts.noLimit ? null : undefined);
  if (problem) throw new AdjustmentError(problem);
  // A cross-day swap: the colleague's period taken in return is on `swapDate` - judged by itself, like the first day.
  const swapDate = opts.swapDate && opts.swapDate !== date ? opts.swapDate : "";
  if (swapDate) {
    const returnProblem = returnDateProblem(swapDate, todayIST(), opts.noLimit ? null : undefined);
    if (returnProblem) throw new AdjustmentError(returnProblem);
  }
  const requester = (await loadFaculty(db, c, [requesterId])).get(requesterId);
  if (!requester) throw new AdjustmentError("Faculty record not found. It may have been deleted.", 404);
  const noClass = await getNoClassReason(db, c, date);
  if (noClass) return { requester, periods: [], noClassReason: noClass };

  const [{ periods: myPeriods, busy: myBusy }, locked, substituted, arrangedOrders] = await Promise.all([
    busyOf(db, c, requester, date, shared), openLockedSlots(db, c, date), substitutedSlotIds(db, c, date), loadArrangedOrdersSafe(db, c),
  ]);
  const mine = myPeriods.filter((p) => giveable(p, requesterId));
  if (!mine.length) return { requester, periods: [] };

  // Colleagues teaching each of my sections, and my own assignments per section (for swaps).
  const myAssignSnap = await col(db, c).collection("teachingAssignments").where("facultyId", "==", requesterId).get();
  const myBySection = new Map<string, { id: string; subjectName: string }[]>();
  const status = assignmentSemesterClassifier(db, c);
  for (const d of myAssignSnap.docs) {
    const a = d.data() as TeachingAssignment;
    if (a.isPast || a.crt || !a.sectionId) continue;
    if ((await status(a)) !== "CURRENT") continue;
    myBySection.set(a.sectionId, [...(myBySection.get(a.sectionId) ?? []), { id: d.id, subjectName: a.subjectName }]);
  }
  const bySection = await currentAssignmentsBySection(db, c, mine.map((p) => p.slot.sectionId));
  const candidateIds = new Set<string>();
  for (const list of bySection.values()) for (const a of list) if (a.facultyId !== requesterId) candidateIds.add(a.facultyId);
  // A Honors / Minor class has students of many sections: the requester's own department can take it as well.
  const departmentIds = new Set<string>();
  if (requester.department && mine.some((p) => isProgramme(p.slot))) {
    const snap = await col(db, c).collection("facultyMembers").where("department", "==", requester.department).get();
    for (const d of snap.docs) {
      if (d.id === requesterId || ["RESIGNED", "RETIRED"].includes(String(d.get("status")))) continue;
      departmentIds.add(d.id);
      candidateIds.add(d.id);
    }
  }
  const people = await loadFaculty(db, c, [...candidateIds]);
  const days = new Map(await Promise.all([...people.values()].map(async (f) => [f.id, await busyOf(db, c, f, date, shared)] as const)));
  // The return day of a cross-day swap: everyone's day, locks, substitutes - read on THAT date, never the first one's.
  const swapNoClassReason = swapDate ? await getNoClassReason(db, c, swapDate) : null;
  const swapCtx = swapDate && !swapNoClassReason ? {
    locked: await openLockedSlots(db, c, swapDate),
    substituted: await substitutedSlotIds(db, c, swapDate),
    myBusy: (await busyOf(db, c, requester, swapDate, shared)).busy,
    days: new Map(await Promise.all([...people.values()].map(async (f) => [f.id, await busyOf(db, c, f, swapDate, shared)] as const))),
  } : null;
  const swapOn = swapDate || date;

  const today = todayIST();
  const nowHHMM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

  const out: PeriodOption[] = [];
  // An elective batch has one slot per section its students sit in: those are ONE class, handed over together.
  for (const unit of foldElectivePeriods(mine)) {
    const p = unit[0];
    const isElective = !!electiveKeyOf(p.slot);
    const nameOf = (m: FacultyPeriodOnDate) => bySection.get(m.slot.sectionId)?.find((a) => a.id === m.slot.assignmentId)?.sectionName
      ?? myAssignSnap.docs.find((d) => d.id === m.slot.assignmentId)?.get("sectionName") ?? "";
    const sectionName = unit.map(nameOf).filter(Boolean).join(", ");
    let blocked: string | null = null;
    // Any section of the batch being unavailable blocks the whole batch (it cannot be split between two people).
    for (const m of unit) {
      const lockId = slotLockId(date, { sectionId: m.slot.sectionId, day: m.slot.day, periodNumber: m.slot.periodNumber, fromFacultyId: requesterId });
      if (date === today && m.startTime && m.startTime <= nowHHMM) blocked = "This period has already started.";
      else if (locked.has(lockId)) blocked = "This period is already in an adjustment.";
      else if (substituted.has(m.slot.id)) blocked = "A substitute is already covering this period.";
      else if (await sessionExists(db, c, m.slot.assignmentId, date, m.slot.periodNumber)) blocked = "Attendance is already taken for this period.";
      if (blocked) break;
    }

    const window = { startTime: p.startTime, endTime: p.endTime };
    const byFaculty = new Map<string, { id: string; subjectName: string }[]>();
    // Anyone teaching in at least one of the batch's sections can take an elective period (they only record its attendance).
    for (const m of unit) for (const a of bySection.get(m.slot.sectionId) ?? []) {
      if (a.facultyId === requesterId) continue;
      byFaculty.set(a.facultyId, [...(byFaculty.get(a.facultyId) ?? []), { id: a.id, subjectName: a.subjectName }]);
    }
    if (isProgramme(p.slot)) for (const id of departmentIds) if (!byFaculty.has(id)) byFaculty.set(id, []);
    const candidates: CandidateOption[] = [];
    for (const [fid, assignments] of byFaculty) {
      const f = people.get(fid);
      const day = days.get(fid);
      if (!f || !day) continue;
      // Away on approved leave at this period (all day, or that half of it): not listed. In the other half they are.
      if (clashWith(day.busy.filter(isLeave), window)) continue;
      const swaps: SwapOption[] = [];
      // An elective class is not swapped (yet): it is only handed over.
      const swapDay = swapDate ? swapCtx?.days.get(fid) : day;
      for (const q of isElective || !swapDay ? [] : swapDay.periods) {
        if (!giveable(q, fid)) continue;
        const myAssignments = myBySection.get(q.slot.sectionId) ?? [];
        if (!myAssignments.length) continue;
        const qLock = slotLockId(swapOn, { sectionId: q.slot.sectionId, day: q.slot.day, periodNumber: q.slot.periodNumber, fromFacultyId: fid });
        let qBlocked: string | null = null;
        if (swapOn === today && q.startTime && q.startTime <= nowHHMM) qBlocked = "This period has already started.";
        else if ((swapCtx?.locked ?? locked).has(qLock)) qBlocked = "This period is already in an adjustment.";
        else if ((swapCtx?.substituted ?? substituted).has(q.slot.id)) qBlocked = "A substitute is already covering this period.";
        else if (swapDate) {
          // The other day: nothing of the requester's own period is handed back on it, so no slot is ignored; the
          // colleague must not be away then, and nothing may be marked in the period yet.
          const window2 = { startTime: q.startTime, endTime: q.endTime };
          const mineClash = clashWith(swapCtx!.myBusy, window2);
          const away = clashWith((swapDay ?? day).busy.filter(isLeave), window2);
          qBlocked = mineClash ? `${requester.name} is ${mineClash.label}.` : away ? `${f.name} is ${away.label}.`
            : (await sessionExists(db, c, q.slot.assignmentId, swapOn, q.slot.periodNumber)) ? "Attendance is already taken for this period." : null;
        } else {
          // The requester must be free then (their own period being handed over doesn't count).
          const clash = clashWith(myBusy, { startTime: q.startTime, endTime: q.endTime }, [p.slot.id]);
          qBlocked = clash ? `${requester.name} is ${clash.label}.` : null;
        }
        swaps.push({
          slotId: q.slot.id, periodNumber: q.slot.periodNumber, startTime: q.startTime, endTime: q.endTime,
          sectionId: q.slot.sectionId, sectionName: (bySection.get(q.slot.sectionId)?.[0]?.sectionName) ?? myAssignSnap.docs.find((d) => d.get("sectionId") === q.slot.sectionId)?.get("sectionName") ?? "",
          subjectName: q.slot.subjectName, myAssignments, blocked: qBlocked,
        });
      }
      // Classes they already took from this same person in this very period are the same lesson, not a clash.
      const clash = clashWith(day.busy, window, siblingHandOvers(day.periods, requesterId, window));
      // The clash is this very class (same section + subject, two faculty): say so, rather than "teaching <subject>".
      const coFaculty = !!clash && day.periods.some((q) => q.slot.id === clash.slotId && q.slot.sectionId === p.slot.sectionId
        && q.slot.subjectId === p.slot.subjectId && q.slot.periodNumber === p.slot.periodNumber);
      candidates.push({
        facultyId: fid, name: f.name, department: f.department ?? "",
        // The colleague records the elective's own attendance: its subject is the only "subject" to pick.
        assignments: isElective ? [{ id: p.slot.assignmentId, subjectName: p.slot.subjectName }] : assignments,
        busy: coFaculty ? `${f.name} already takes this class with you, so it can't be adjusted to them.` : busyMessage(f.name, clash),
        swaps,
      });
    }
    candidates.sort((a, b) => Number(!!a.busy) - Number(!!b.busy) || a.name.localeCompare(b.name));
    // Free colleagues before busy ones, as before; inside each, a department's people in its arranged order (Arrange Order on Staff Profiles).
    const arrangedCandidates = arrangeWithOrders(candidates, arrangedOrders, (x) => ({ department: x.department, facultyId: x.facultyId, group: !!x.busy }));
    out.push({
      slotId: p.slot.id, periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime,
      sectionId: p.slot.sectionId, sectionName, department: p.slot.department, subjectName: p.slot.subjectName,
      assignmentId: p.slot.assignmentId, blocked, candidates: arrangedCandidates,
      ...(isElective ? {
        elective: {
          groupId: p.slot.electiveGroupId!, batch: p.slot.electiveBatch!,
          ...((p.slot as { displayCode?: string }).displayCode ? { displayCode: (p.slot as { displayCode?: string }).displayCode } : {}),
          slots: unit.map((m) => ({ slotId: m.slot.id, sectionId: m.slot.sectionId, sectionName: nameOf(m), assignmentId: m.slot.assignmentId })),
        },
      } : {}),
    });
  }
  return { requester, periods: out, ...(swapNoClassReason ? { swapNoClassReason } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------

export interface CreateInput {
  kind: ClassAdjustmentKind;
  date: string;
  requesterFacultyId: string;
  slotId: string;
  toFacultyId: string;
  toAssignmentId: string;
  swapSlotId?: string;
  swapAssignmentId?: string;
  /** A swap only: the day of the period taken in return, when it is not `date` (a cross-day swap). */
  swapDate?: string;
  reason?: string;
  /** Groups the adjustments of one bulk arrangement (HOD only). */
  batchId?: string;
}

/** asHod: arranged by an HOD - in force at once; every period must be in `hodDepartments`. quiet: no per-adjustment notices (a bulk run sends one summary). */
export interface Actor { uid: string; name: string; asHod: boolean; hodDepartments?: string[]; /** Sections the actor is class in-charge of: they may arrange periods in these too. */ inchargeSectionIds?: string[]; quiet?: boolean }

/** Who arranged it, for notices and the record: the HOD, else the class in-charge. */
const roleLabel = (actor: Actor) => (actor.hodDepartments?.length ? "HOD" : "class in-charge");

function legOf(p: PeriodOption, from: Faculty, to: Faculty, toAssignment: { id: string; subjectName: string }, toSubjectId: string,
  slot: FacultyPeriodOnDate, date: string): ClassAdjustmentLeg {
  return {
    date, slotId: p.slotId, day: slot.slot.day, periodNumber: p.periodNumber, startTime: p.startTime, endTime: p.endTime,
    department: slot.slot.department, courseId: slot.slot.courseId, year: slot.slot.year,
    ...(slot.slot.semester != null ? { semester: slot.slot.semester } : {}),
    sectionId: p.sectionId, sectionName: p.sectionName,
    ...(slot.slot.classroom ? { classroom: slot.slot.classroom } : {}),
    fromFacultyId: from.id, fromFacultyName: from.name, fromAssignmentId: slot.slot.assignmentId,
    fromSubjectId: slot.slot.subjectId, fromSubjectName: slot.slot.subjectName,
    toFacultyId: to.id, toFacultyName: to.name, toAssignmentId: toAssignment.id, toSubjectId, toSubjectName: toAssignment.subjectName,
  };
}

async function subjectIdOf(db: Firestore, c: string, assignmentId: string): Promise<string> {
  const snap = await col(db, c).collection("teachingAssignments").doc(assignmentId).get();
  return (snap.data() as TeachingAssignment | undefined)?.subjectId ?? "";
}

export async function createAdjustment(db: Firestore, c: string, actor: Actor, input: CreateInput): Promise<{ id: string; status: ClassAdjustment["status"] }> {
  const reason = (input.reason ?? "").trim().slice(0, MAX_REASON);
  if (input.kind !== "ADJUST" && input.kind !== "SWAP") throw new AdjustmentError("Select Adjust or Swap.");
  if (input.toFacultyId === input.requesterFacultyId) throw new AdjustmentError("Select a colleague.");
  const swapDateIn = (input.swapDate ?? "").trim();
  if (swapDateIn && input.kind !== "SWAP") throw new AdjustmentError("A return date is only for a swap.");
  // A swap whose two periods are on different days: each day is judged on its own (date rules, no-class day, locks,
  // substitutes, leave, clashes, attendance) - buildOptions reads both days live.
  const cross = input.kind === "SWAP" && !!swapDateIn && swapDateIn !== input.date;
  const { requester, periods, swapNoClassReason } = await buildOptions(db, c, input.requesterFacultyId, input.date, { noLimit: actor.asHod, ...(cross ? { swapDate: swapDateIn } : {}) });
  if (cross && swapNoClassReason) throw new AdjustmentError(`No classes on ${dmy(swapDateIn)}: ${swapNoClassReason}.`, 409);
  const p = periods.find((x) => x.slotId === input.slotId);
  if (!p) throw new AdjustmentError("This period is not on the timetable for that date.");
  if (p.blocked) throw new AdjustmentError(p.blocked, 409);
  if (p.elective && input.kind === "SWAP") throw new AdjustmentError("An elective class can't be swapped. Use Adjust to hand it to a colleague.");
  const cand = p.candidates.find((x) => x.facultyId === input.toFacultyId);
  if (!cand) throw new AdjustmentError("This colleague doesn't teach that section, so they can't take the period with their own subject.");
  if (input.kind === "ADJUST" && cand.busy) throw new AdjustmentError(cand.busy, 409);
  // On another day the colleague hands nothing back at THIS period's time, so they must simply be free in it.
  if (cross && cand.busy) throw new AdjustmentError(cand.busy, 409);
  const toAssignment = cand.assignments.find((a) => a.id === input.toAssignmentId);
  if (!toAssignment) throw new AdjustmentError("Select the subject the colleague will teach in that section.");

  // Someone on approved leave at that time does not hand their own period over; the leave's substitute takes it.
  if (!actor.asHod && clashWith(await leaveRanges(db, c, requester.userUid || requester.id, input.date), { startTime: p.startTime, endTime: p.endTime })) {
    throw new AdjustmentError("You are on approved leave at this time, so this period can't be handed over.", 409);
  }

  const people = await loadFaculty(db, c, [input.toFacultyId]);
  const to = people.get(input.toFacultyId)!;
  const myDay = await getFacultyPeriodsForDate(db, c, requester.id, input.date);
  let legs: ClassAdjustmentLeg[];
  if (p.elective) {
    // One leg per section of the batch, all to the same colleague; they record attendance under the giver's own assignment of each section.
    const { groupId, batch, displayCode } = p.elective;
    legs = p.elective.slots.map((s) => {
      const mine = myDay.find((x) => x.slot.id === s.slotId);
      if (!mine) throw new AdjustmentError("This period is not on the timetable for that date.");
      return {
        ...legOf({ ...p, slotId: s.slotId, sectionId: s.sectionId, sectionName: s.sectionName }, requester, to, { id: s.assignmentId, subjectName: mine.slot.subjectName }, mine.slot.subjectId, mine, input.date),
        elective: { groupId, batch, ...(displayCode ? { displayCode } : {}) },
      };
    });
  } else {
    const fromSlot = myDay.find((x) => x.slot.id === p.slotId)!;
    legs = [legOf(p, requester, to, toAssignment, await subjectIdOf(db, c, toAssignment.id), fromSlot, input.date)];
  }

  if (input.kind === "SWAP") {
    const s = cand.swaps.find((x) => x.slotId === input.swapSlotId);
    if (!s) throw new AdjustmentError("Select the colleague's period you will take in return.");
    if (s.blocked) throw new AdjustmentError(s.blocked, 409);
    const mine = s.myAssignments.find((a) => a.id === input.swapAssignmentId);
    if (!mine) throw new AdjustmentError("Select the subject you will teach in that period.");
    // The colleague must be free at the swap period's time once their own period there is handed back.
    const returnOn = cross ? swapDateIn : input.date;
    const back = (await getFacultyPeriodsForDate(db, c, to.id, returnOn)).find((x) => x.slot.id === s.slotId);
    if (!back) throw new AdjustmentError("That period is not on the colleague's timetable for that date.");
    if (await sessionExists(db, c, back.slot.assignmentId, returnOn, back.slot.periodNumber)) throw new AdjustmentError("Attendance is already taken for the colleague's period.", 409);
    if (!cross) {
      // Same day: the colleague hands the swap period back, so only OTHER periods of theirs can clash with the one they take.
      const clash = clashWith((await busyOf(db, c, to, input.date)).busy, { startTime: p.startTime, endTime: p.endTime }, [s.slotId]);
      if (clash) throw new AdjustmentError(busyMessage(to.name, clash)!, 409);
    }
    const swapOpt: PeriodOption = { ...p, slotId: s.slotId, periodNumber: s.periodNumber, startTime: s.startTime, endTime: s.endTime, sectionId: s.sectionId, sectionName: s.sectionName, assignmentId: back.slot.assignmentId, subjectName: back.slot.subjectName, department: back.slot.department, blocked: null, candidates: [] };
    legs.push(legOf(swapOpt, to, requester, mine, await subjectIdOf(db, c, mine.id), back, returnOn));
  }

  if (actor.asHod) {
    const outside = legs.find((l) => !(actor.hodDepartments ?? []).includes(l.department) && !(actor.inchargeSectionIds ?? []).includes(l.sectionId));
    if (outside) throw new AdjustmentError(`${outside.sectionName} is not in your department or your class, so you can't arrange this.`, 403);
  }

  const now = new Date();
  const status: ClassAdjustment["status"] = actor.asHod ? "ACCEPTED" : "PENDING";
  const ref = col(db, c).collection("classAdjustments").doc();
  const doc: ClassAdjustment = {
    kind: input.kind, ...storedDates(input.date, cross ? swapDateIn : undefined), status,
    requesterFacultyId: requester.id, requesterName: requester.name,
    counterpartFacultyId: to.id, counterpartName: to.name,
    facultyIds: [requester.id, to.id],
    departmentNames: [...new Set(legs.map((l) => l.department).filter(Boolean))],
    legs, ...(reason ? { reason } : {}), ...(actor.asHod && input.batchId ? { batchId: input.batchId } : {}),
    createdByUid: actor.uid, createdByName: actor.name, createdBy: actor.asHod ? (actor.hodDepartments?.length ? "HOD" : "INCHARGE") : "FACULTY",
    ...(actor.asHod ? { respondedAt: now, respondedByName: actor.name } : {}),
    createdAt: now, updatedAt: now,
  };
  await db.runTransaction(async (tx) => {
    // One lock per leg, on the leg's OWN day: both legs are claimed together or the whole request is refused.
    const lockRefs = legs.map((l) => col(db, c).collection(LOCKS).doc(slotLockId(legDateOf(doc, l), l)));
    const locks = await Promise.all(lockRefs.map((r) => tx.get(r)));
    if (locks.some((l) => l.exists)) throw new AdjustmentError("This period is already in an adjustment.", 409);
    lockRefs.forEach((r, i) => tx.set(r, { date: legDateOf(doc, legs[i]), adjustmentId: ref.id, createdAt: now }));
    tx.set(ref, doc);
  });
  invalidateClassAdjustmentCache(c);

  await writeAuditLogSafe(db, c, {
    action: "CLASS_ADJUSTMENT_CREATED", performedBy: actor.uid, performedByName: actor.name, targetId: ref.id,
    details: { kind: input.kind, date: doc.date, ...(doc.swapDate ? { swapDate: doc.swapDate } : {}), status, legs: legs.map(summaryOf) },
  });
  const what = describe(doc);
  if (actor.quiet) return { id: ref.id, status };
  if (actor.asHod) {
    for (const f of [requester, to]) await notifyFaculty(db, c, f.id, "CLASS_ADJUSTMENT_ARRANGED", `Class adjusted by ${roleLabel(actor)}`, `${actor.name} arranged: ${what}.`);
  } else {
    await notifyFaculty(db, c, to.id, "CLASS_ADJUSTMENT_REQUEST", input.kind === "SWAP" ? "Class swap request" : "Class adjustment request",
      `${requester.name} asks you to ${input.kind === "SWAP" ? "swap" : "take"}: ${what}. Accept or decline on Work Adjustments.`);
  }
  if (actor.asHod) await notifyHodsOf(db, c, doc, "CLASS_ADJUSTMENT_ARRANGED", "Class adjusted", `${actor.name} arranged: ${what}.`, actor.uid);
  return { id: ref.id, status };
}

function summaryOf(l: ClassAdjustmentLeg) {
  return `${l.sectionName} ${periodLabel(l)}: ${l.fromFacultyName} (${l.fromSubjectName}) -> ${l.toFacultyName} (${l.toSubjectName})`;
}

export function describe(a: Pick<ClassAdjustment, "date" | "legs"> & { swapDate?: string }): string {
  // The sections of one elective batch period read as one class: "Elective B1 - CSE-A, CSE-B Period 3 to X".
  const parts: string[] = [];
  const seen = new Set<string>();
  // A swap on two different days names the day of each period; otherwise the one date leads the text, as before.
  const cross = !!a.swapDate && a.swapDate !== a.date;
  const dayOf = (l: ClassAdjustmentLeg) => (cross ? `${dmy(legDateOf(a, l))}: ` : "");
  for (const l of a.legs) {
    if (!l.elective) { parts.push(`${dayOf(l)}${l.sectionName} ${periodLabel(l)} to ${l.toFacultyName} (${l.toSubjectName})`); continue; }
    const key = `${l.elective.groupId}|${l.elective.batch}|${l.periodNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const sections = a.legs.filter((x) => x.elective && `${x.elective.groupId}|${x.elective.batch}|${x.periodNumber}` === key).map((x) => x.sectionName).join(", ");
    parts.push(`${l.toSubjectName} (elective ${l.elective.batch}) ${sections} ${periodLabel(l)} to ${l.toFacultyName}`);
  }
  return cross ? parts.join("; ") : `${dmy(a.date)} - ${parts.join("; ")}`;
}

export async function notifyFaculty(db: Firestore, c: string, facultyId: string, type: string, title: string, message: string) {
  const uid = await resolveLoginUidForFacultyMember(db, c, facultyId);
  if (uid && uid !== facultyId) await notify(db, c, uid, type, title, message, PAGE_LINK);
}

async function notifyHodsOf(db: Firestore, c: string, a: ClassAdjustment, type: string, title: string, message: string, skipUid?: string) {
  const uids = new Set((await Promise.all(a.departmentNames.map((d) => getDepartmentHeadUids(db, c, d)))).flat());
  for (const uid of uids) if (uid !== skipUid) await notify(db, c, uid, type, title, message, PAGE_LINK);
}

// ---------------------------------------------------------------------------------------------------------------

export type Action = "ACCEPT" | "DECLINE" | "CANCEL";

export async function actOn(
  db: Firestore, c: string, id: string, action: Action,
  who: { uid: string; name: string; facultyId: string; hodDepartments: string[]; inchargeSectionIds?: string[] },
  reasonIn?: string,
  /** A bulk cancel sends one summary instead of a notice per adjustment. */
  quiet = false,
): Promise<ClassAdjustment["status"]> {
  const ref = col(db, c).collection("classAdjustments").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new AdjustmentError("Class adjustment not found. It may have been deleted.", 404);
  const a = snap.data() as ClassAdjustment;
  const reason = (reasonIn ?? "").trim().slice(0, MAX_REASON);
  const isCounterpart = a.counterpartFacultyId === who.facultyId;
  const isRequester = a.requesterFacultyId === who.facultyId;
  const isHod = a.departmentNames.some((d) => who.hodDepartments.includes(d))
    || a.legs.some((l) => (who.inchargeSectionIds ?? []).includes(l.sectionId));

  if (action === "ACCEPT" || action === "DECLINE") {
    if (!isCounterpart) throw new AdjustmentError("Only the colleague asked can accept or decline this.", 403);
    if (a.status !== "PENDING") throw new AdjustmentError("This request has already been answered or cancelled.", 409);
  } else {
    if (!isCounterpart && !isRequester && !isHod) throw new AdjustmentError("You can't cancel this adjustment.", 403);
    if (a.status !== "PENDING" && a.status !== "ACCEPTED") throw new AdjustmentError("This adjustment is no longer open.", 409);
    for (const l of a.legs) {
      // A handed-over lab is recorded under the giver's assignment, any other period under the taker's. Each leg on its own day.
      const on = legDateOf(a, l);
      if ((await sessionExists(db, c, l.toAssignmentId, on, l.periodNumber)) || (await sessionExists(db, c, l.fromAssignmentId, on, l.periodNumber))) {
        throw new AdjustmentError(`Attendance is already taken for ${l.sectionName} ${periodLabel(l)} under this adjustment, so it can't be cancelled.`, 409);
      }
    }
  }

  if (action === "CANCEL" && a.status === "ACCEPTED") {
    // The taker's own leave may have named a substitute for the period: cancelling would give it to two people.
    const takers = await loadFaculty(db, c, a.legs.map((l) => l.toFacultyId));
    for (const l of a.legs) {
      const taker = takers.get(l.toFacultyId);
      if (!taker) continue;
      const leaves = await col(db, c).collection("leaveRequests").where("uid", "==", taker.userUid || taker.id).where("status", "in", ["APPROVED", ...UNDECIDED_LEAVE_STATUSES]).get();
      const named = leaves.docs.some((d) => ((d.data() as LeaveRequest).periodSubstitutions ?? []).some((s) => s.date === legDateOf(a, l) && s.timetableSlotId === l.slotId));
      if (named) throw new AdjustmentError(`${taker.name}'s leave already has a substitute for ${l.sectionName} ${periodLabel(l)}, so this adjustment can't be cancelled.`, 409);
    }
  }

  if (action === "ACCEPT") {
    // `date` is the EARLIEST day of the adjustment: once any leg's day has passed it can no longer be accepted as a whole.
    if (a.date < todayIST()) throw new AdjustmentError(a.swapDate ? "A date of this swap has passed." : "This date has passed.", 409);
    // Re-check: the person taking each period is still free then (their day may have changed since the request).
    const people = await loadFaculty(db, c, a.facultyIds);
    // A leave may have named a substitute for one of these periods after the request was made (or while it waited).
    const namedOn = new Map<string, Set<string>>();
    for (const day of new Set(a.legs.map((l) => legDateOf(a, l)))) namedOn.set(day, await substitutedSlotIds(db, c, day));
    const already = a.legs.find((l) => namedOn.get(legDateOf(a, l))!.has(l.slotId));
    if (already) throw new AdjustmentError(`A substitute is already named for ${already.sectionName} ${periodLabel(already)} through a leave. Ask the requester to cancel this adjustment or remove that substitute.`, 409);
    for (const l of a.legs) {
      const taker = people.get(l.toFacultyId);
      if (!taker) continue;
      const on = legDateOf(a, l);
      const { busy, periods: takerPeriods } = await busyOf(db, c, taker, on);
      // Only what the taker hands over ON THE SAME DAY stops clashing with what they take (a swap on two days frees nothing).
      const own = a.legs.filter((x) => x.fromFacultyId === taker.id && legDateOf(a, x) === on).map((x) => x.slotId);
      const window = { startTime: l.startTime ?? "", endTime: l.endTime ?? "" };
      // ... and classes of the same lesson already taken from the same giver (several sections in one period).
      const clash = clashWith(busy, window, [...own, ...siblingHandOvers(takerPeriods, l.fromFacultyId, window)]);
      if (clash) throw new AdjustmentError(busyMessage(taker.name, clash)!, 409);
      if (await sessionExists(db, c, l.fromAssignmentId, on, l.periodNumber)) throw new AdjustmentError("Attendance is already taken for this period.", 409);
    }
  }

  const now = new Date();
  const next: ClassAdjustment["status"] = action === "ACCEPT" ? "ACCEPTED" : action === "DECLINE" ? "DECLINED" : "CANCELLED";
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const cur = fresh.data() as ClassAdjustment | undefined;
    if (!cur || cur.status !== a.status) throw new AdjustmentError("This adjustment was changed meanwhile. Reload and try again.", 409);
    tx.update(ref, {
      status: next, updatedAt: now,
      ...(action === "CANCEL"
        ? { cancelledAt: now, cancelledByName: who.name, ...(reason ? { cancelReason: reason } : {}) }
        : { respondedAt: now, respondedByName: who.name, ...(action === "DECLINE" && reason ? { declineReason: reason } : { declineReason: FieldValue.delete() }) }),
    });
    if (next !== "ACCEPTED") for (const l of a.legs) tx.delete(col(db, c).collection(LOCKS).doc(slotLockId(legDateOf(a, l), l)));
  });
  invalidateClassAdjustmentCache(c);

  await writeAuditLogSafe(db, c, {
    action: `CLASS_ADJUSTMENT_${next}`, performedBy: who.uid, performedByName: who.name, targetId: id,
    details: { kind: a.kind, date: a.date, ...(a.swapDate ? { swapDate: a.swapDate } : {}), legs: a.legs.map(summaryOf), ...(reason ? { reason } : {}) },
  });
  if (quiet) return next;
  const what = describe(a);
  if (action === "ACCEPT") {
    await notifyFaculty(db, c, a.requesterFacultyId, "CLASS_ADJUSTMENT_ACCEPTED", "Class adjustment accepted", `${a.counterpartName} accepted: ${what}.`);
    await notifyHodsOf(db, c, a, "CLASS_ADJUSTMENT_ACCEPTED", "Class adjusted", `${a.requesterName} and ${a.counterpartName}: ${what}.`);
  } else if (action === "DECLINE") {
    await notifyFaculty(db, c, a.requesterFacultyId, "CLASS_ADJUSTMENT_DECLINED", "Class adjustment declined", `${a.counterpartName} declined: ${what}.${reason ? ` Reason: ${reason}` : ""}`);
  } else {
    for (const fid of a.facultyIds) {
      if (fid === who.facultyId) continue;
      await notifyFaculty(db, c, fid, "CLASS_ADJUSTMENT_CANCELLED", "Class adjustment cancelled", `${who.name} cancelled: ${what}.${reason ? ` Reason: ${reason}` : ""}`);
    }
    if (a.status === "ACCEPTED" && !isHod) await notifyHodsOf(db, c, a, "CLASS_ADJUSTMENT_CANCELLED", "Class adjustment cancelled", `${who.name} cancelled: ${what}.`);
  }
  return next;
}

// ---------------------------------------------------------------------------------------------------------------

export type AdjustmentRow = ClassAdjustment & { id: string };

function plain(a: ClassAdjustment, id: string): AdjustmentRow {
  const ts = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : v instanceof Date ? v.toISOString() : v ?? null);
  return { ...a, id, createdAt: ts(a.createdAt), updatedAt: ts(a.updatedAt), respondedAt: ts(a.respondedAt), cancelledAt: ts(a.cancelledAt) };
}

// Lists are read a page at a time in Firestore. Today and later come whole with the first page (they can still be
// answered or cancelled); past dates follow ADJUSTMENT_PAGE at a time, newest first. `next` is "<date>|<id>".
export const ADJUSTMENT_PAGE = 10;
export interface AdjustmentPage { rows: AdjustmentRow[]; next: string | null }

interface PageInput {
  /** Every record the caller may see; Firestore narrows it. */
  base: FirebaseFirestore.Query;
  /** The same records without that narrowing's index, for when the index is not deployed yet. */
  unindexed: () => Promise<AdjustmentRow[]>;
  /** Oldest date listed ("" = no limit). */
  from: string;
  before?: string;
}

async function pageByDate({ base, unindexed, from, before }: PageInput): Promise<AdjustmentPage> {
  const today = todayIST();
  const cursor = /^(\d{4}-\d{2}-\d{2})\|([\w-]+)$/.exec(before ?? "");
  const toRow = (d: FirebaseFirestore.QueryDocumentSnapshot) => plain(d.data() as ClassAdjustment, d.id);
  const cursorOf = (r: AdjustmentRow) => `${r.date}|${r.id}`;
  try {
    let past = base.where("date", "<", today);
    if (from) past = past.where("date", ">=", from);
    past = past.orderBy("date", "desc").orderBy(FieldPath.documentId(), "desc");
    if (cursor) past = past.startAfter(cursor[1], cursor[2]);
    const [upcomingSnap, pastSnap] = await Promise.all([
      cursor ? null : base.where("date", ">=", today).orderBy("date", "desc").get(),
      past.limit(ADJUSTMENT_PAGE + 1).get(),
    ]);
    const older = pastSnap.docs.slice(0, ADJUSTMENT_PAGE).map(toRow);
    return {
      rows: [...sortRows(upcomingSnap?.docs.map(toRow) ?? []), ...older],
      next: pastSnap.docs.length > ADJUSTMENT_PAGE ? cursorOf(older[older.length - 1]) : null,
    };
  } catch (err) {
    if (!(/FAILED_PRECONDITION|requires an index/i.test(String((err as Error)?.message ?? "")) || (err as { code?: number })?.code === 9)) throw err;
    const all = (await unindexed()).filter((r) => !from || r.date >= from)
      .sort((x, y) => y.date.localeCompare(x.date) || y.id.localeCompare(x.id));
    const past = all.filter((r) => r.date < today && (!cursor || r.date < cursor[1] || (r.date === cursor[1] && r.id < cursor[2])));
    const older = past.slice(0, ADJUSTMENT_PAGE);
    return {
      rows: [...(cursor ? [] : all.filter((r) => r.date >= today)), ...older],
      next: past.length > ADJUSTMENT_PAGE ? cursorOf(older[older.length - 1]) : null,
    };
  }
}

/** The faculty member's own adjustments (asked by or of them), newest date first. */
export function listMine(db: Firestore, c: string, facultyId: string, before?: string): Promise<AdjustmentPage> {
  const base = col(db, c).collection("classAdjustments").where("facultyIds", "array-contains", facultyId);
  return pageByDate({ base, before, from: "", unindexed: async () => (await base.get()).docs.map((d) => plain(d.data() as ClassAdjustment, d.id)) });
}

/** The HOD's departments' adjustments from 30 days back. */
export async function listForDepartments(db: Firestore, c: string, departments: string[], before?: string): Promise<AdjustmentPage> {
  if (!departments.length) return { rows: [], next: null };
  const start = new Date(`${todayIST()}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 30);
  const from = start.toISOString().slice(0, 10);
  const all = col(db, c).collection("classAdjustments");
  const set = new Set(departments);
  const unindexed = async () => (await all.where("date", ">=", from).get()).docs
    .map((d) => plain(d.data() as ClassAdjustment, d.id)).filter((a) => a.departmentNames.some((d) => set.has(d)));
  // Firestore matches at most 30 names at once; more than that (a College Admin) is the whole window.
  if (departments.length > 30) return { rows: sortRows(await unindexed()), next: null };
  return pageByDate({ base: all.where("departmentNames", "array-contains-any", departments), before, from, unindexed });
}

/** Adjustments with a period in this section, from 30 days back (a Class Representative's read-only view). */
export async function listForSection(db: Firestore, c: string, sectionId: string): Promise<AdjustmentRow[]> {
  const from = new Date(`${todayIST()}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 30);
  const snap = await col(db, c).collection("classAdjustments").where("date", ">=", from.toISOString().slice(0, 10)).get();
  return sortRows(snap.docs.map((d) => plain(d.data() as ClassAdjustment, d.id)).filter((a) => a.legs.some((l) => l.sectionId === sectionId))).slice(0, 200);
}

function sortRows(rows: AdjustmentRow[]): AdjustmentRow[] {
  return rows.sort((x, y) => y.date.localeCompare(x.date) || String(y.createdAt).localeCompare(String(x.createdAt)));
}

export async function facultyName(db: Firestore, c: string, facultyId: string): Promise<string> {
  return (await loadFaculty(db, c, [facultyId])).get(facultyId)?.name ?? "";
}

/** Faculty of the HOD's departments (for "arrange for"). */
export async function departmentFaculty(db: Firestore, c: string, departments: string[]): Promise<{ id: string; name: string; department: string }[]> {
  const out: { id: string; name: string; department: string }[] = [];
  for (let i = 0; i < departments.length; i += 30) {
    const snap = await col(db, c).collection("facultyMembers").where("department", "in", departments.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const f = d.data() as FacultyMember;
      if (f.status && !isFacultyAvailable(f.status)) continue;
      out.push({ id: d.id, name: facultyDisplayName(f), department: f.department ?? "" });
    }
  }
  // A department's faculty in its arranged order (Arrange Order on Staff Profiles).
  return arrangeFacultyRows(db, c, out.sort((a, b) => a.name.localeCompare(b.name)), (f) => ({ department: f.department, facultyId: f.id }));
}

/** Faculty with a current assignment in these sections (for a class in-charge's "arrange for"). */
export async function inchargeFaculty(db: Firestore, c: string, sectionIds: string[]): Promise<{ id: string; name: string; department: string }[]> {
  const ids = new Set<string>();
  for (let i = 0; i < sectionIds.length; i += 30) {
    const snap = await col(db, c).collection("teachingAssignments").where("sectionId", "in", sectionIds.slice(i, i + 30)).get();
    for (const d of snap.docs) { const a = d.data() as TeachingAssignment; if (!a.isPast && a.facultyId) ids.add(a.facultyId); }
  }
  const people = await loadFaculty(db, c, [...ids]);
  return [...people.values()].map((f) => ({ id: f.id, name: f.name, department: "" })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Adjustments in any of these sections, from 30 days back. */
export async function listForSections(db: Firestore, c: string, sectionIds: string[]): Promise<AdjustmentRow[]> {
  if (!sectionIds.length) return [];
  const set = new Set(sectionIds);
  const from = new Date(`${todayIST()}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 30);
  const snap = await col(db, c).collection("classAdjustments").where("date", ">=", from.toISOString().slice(0, 10)).get();
  return sortRows(snap.docs.map((d) => plain(d.data() as ClassAdjustment, d.id)).filter((a) => a.legs.some((l) => set.has(l.sectionId)))).slice(0, 300);
}
