import { isProgramme, programmeAttendanceId, programmeKindOf, PROGRAMME_ATTENDANCE, PROGRAMME_LABELS } from "@/lib/programmes/rules";
import { mapLimit } from "@/lib/firestore/sharedReads";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { getActiveSubstitutionsForDates } from "@/lib/leave/periodCoverage";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { coFacultyHandOver, coFacultyHandOverMessage } from "@/lib/classAdjustments/rules";
import { getFacultyPeriodsForDate, type FacultyPeriodOnDate, type TimingCache } from "@/lib/timetable/currentPeriod";
import { approvedLeavePartOn, approvedLeavesOf, leavePartFromApproved } from "@/lib/leave/leaveStatusToday";
import { partCovers } from "@/lib/leave/leaveDayParts";
import { findBranchManager, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { getDepartmentHeadUids, notify, notifyRole } from "@/lib/notify";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { sharedGet, sharedSet } from "@/lib/cache/sharedCache";
import { lateMarkPastKey, lateMarkTag } from "./lateMarkCache";
export { dropLateMarkCache, lateMarkPastKey, lateMarkTag } from "./lateMarkCache";
import { dmy } from "@/lib/utils";
import { PENDING_PERMISSION_STATUSES, type PermissionRequestStatus } from "@/types/permission";
import type { StudentAttendanceSession, TimetableSlot } from "@/types";
import { attendancePostingRef } from "@/lib/attendance/attendancePosting";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { facultyActiveOn, LAB_NOT_YOURS_MESSAGE, loadLabWindows } from "@/lib/students/labFacultyWindow";
import type { CoverSlot } from "@/lib/leave/substituteTeaching";
import { CRT_COLLECTION, crtOwnSessionId, isCrtId } from "@/lib/crt/mirror";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { classKey, coveredCounsellingKeys, findSharedSubmittedSession, loadSubmittedForSectionsOnDate } from "./labClash";
import { cleanLateMarkDays, DEFAULT_LATE_MARK_DAYS, lateMarkBlock, lateMarkDates, permissionCoversPeriod } from "./lateMark";

const LIVE_PERMISSION: PermissionRequestStatus[] = [...PENDING_PERMISSION_STATUSES, "APPROVED"];
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

/** The college's Late Marking days (0 = off), 60 s cached; unreadable = the default. */
export function lateMarkDays(db: Firestore, collegeId: string): Promise<number> {
  return cachedValue(`lateMarkDays/${collegeId}`, process.env.FIRESTORE_EMULATOR_HOST ? 0 : 60_000, async () => {
    try {
      const v = (await attendancePostingRef(db, collegeId).get()).data() as { lateMarkDays?: unknown } | undefined;
      return v?.lateMarkDays === undefined ? DEFAULT_LATE_MARK_DAYS : cleanLateMarkDays(v.lateMarkDays) ?? DEFAULT_LATE_MARK_DAYS;
    } catch {
      return DEFAULT_LATE_MARK_DAYS;
    }
  });
}

/** Midday IST of a date - for the helpers that take a Date and read its IST day. */
const middayOf = (dateISO: string) => new Date(`${dateISO}T12:00:00+05:30`);

interface Substitute { name: string; facultyId: string }

interface DayContext {
  leavePart: Awaited<ReturnType<typeof approvedLeavePartOn>>;
  permissions: { fromTime: string; toTime: string }[];
  checkedIn: boolean;
}

// `preloaded`: the person's permission requests / approved leaves read ONCE for a list of several days (missedPeriods);
// without them (one day, the write gate) they are read here as before.
async function dayContext(db: Firestore, collegeId: string, uid: string, dateISO: string, preloaded: { permissionDocs?: FirebaseFirestore.QueryDocumentSnapshot[]; leaveDocs?: FirebaseFirestore.QueryDocumentSnapshot[] } = {}): Promise<DayContext> {
  const { permissionDocs, leaveDocs } = preloaded;
  const college = db.collection("colleges").doc(collegeId);
  const [leavePart, perms, record] = await Promise.all([
    leaveDocs ? Promise.resolve(leavePartFromApproved(leaveDocs, istDateKey(middayOf(dateISO)))) : approvedLeavePartOn(db, collegeId, uid, middayOf(dateISO)),
    permissionDocs ? Promise.resolve(permissionDocs) : college.collection("permissionRequests").where("uid", "==", uid).get().then((s) => s.docs),
    college.collection("attendanceRecords").doc(`${uid}_${dateISO}`).get(),
  ]);
  const permissions = perms
    .map((d) => d.data() as { date?: string; status?: PermissionRequestStatus; fromTime?: string; toTime?: string })
    .filter((p) => p.date === dateISO && !!p.status && LIVE_PERMISSION.includes(p.status) && !!p.fromTime && !!p.toTime)
    .map((p) => ({ fromTime: p.fromTime!, toTime: p.toTime! }));
  return { leavePart, permissions, checkedIn: !!(record.data() as { checkIn?: string } | undefined)?.checkIn };
}

/** This person's periods of one date that a substitute holds (slot id -> the substitute): an accepted pick of a
 *  pending or expired leave, an approved leave's, or an office adjustment. One date per call - the lookup keeps one
 *  date per slot. A failed read blocks nothing. */
async function coveredPeriods(db: Firestore, collegeId: string, uid: string, dateISO: string, periods: FacultyPeriodOnDate[], fresh = false): Promise<Map<string, Substitute>> {
  const sectionIds = periods.map((p) => p.slot.sectionId).filter((v): v is string => !!v);
  const subs = await getActiveSubstitutionsForDates(db, collegeId, [dateISO], { sectionIds, fresh }).catch(() => []);
  return new Map(subs.filter((s) => s.requesterUid === uid).map((s) => [s.timetableSlotId, { name: s.substituteFacultyName, facultyId: s.substituteFacultyId }]));
}

function blockFor(p: FacultyPeriodOnDate, dateISO: string, today: string, nowMinutes: number, days: number, ctx: DayContext, substitute?: string): string | null {
  // The class's semester has ended (Semester End passed): its attendance is history.
  if (p.postingClosed) return p.postingClosed;
  if (substitute) return `${substitute} is taking this class as your substitute.`;
  return lateMarkBlock({
    date: dateISO, today, nowMinutes, days, closeTime: p.closeTime,
    onLeave: partCovers(ctx.leavePart, p.startTime),
    permissionCovers: ctx.permissions.some((w) => permissionCoversPeriod(w, p)),
  });
}

export type LateCheck =
  | { ok: true; slot: FacultyPeriodOnDate["slot"]; startTime: string; endTime: string; notCheckedIn: boolean }
  | { ok: false; message: string };

/**
 * The write gate for Late Marking: this faculty member had this exact period (assignment + period number) on
 * `dateISO` - by the timetable of that day, with its class adjustments and leave substitutes - its posting window
 * has closed, it is within the college's Late Marking days, and they weren't away for it (approved leave, or a
 * permission covering the whole class).
 */
export async function checkLatePeriod(
  db: Firestore, collegeId: string,
  who: { uid: string; facultyMemberId: string },
  assignmentId: string, dateISO: string, periodNumber: number | undefined, now: Date = new Date(),
): Promise<LateCheck> {
  if (periodNumber == null) return { ok: false, message: "Pick the period to mark late." };
  const today = istDateKey(now);
  const days = await lateMarkDays(db, collegeId);
  const periods = await getFacultyPeriodsForDate(db, collegeId, who.facultyMemberId, dateISO, new Map(), { semesterOnDate: dateISO !== today, now });
  const p = periods.find((x) => x.slot.assignmentId === assignmentId && x.slot.periodNumber === periodNumber && !x.unavailableReason);
  if (!p) {
    const own = await db.collection("colleges").doc(collegeId).collection("timetableSlots")
      .where("facultyId", "==", who.facultyMemberId).where("assignmentId", "==", assignmentId).get();
    const legs = await classAdjustmentLegsOn(db, collegeId, dateISO, { fresh: true });
    const gone = own.docs.map((d) => d.data() as TimetableSlot).filter((s) => s.periodNumber === periodNumber)
      .map((s) => coFacultyHandOver(s, legs)).find(Boolean);
    return { ok: false, message: gone ? coFacultyHandOverMessage(gone) : "This class was not on your timetable that day." };
  }
  const ctx = await dayContext(db, collegeId, who.uid, dateISO);
  const covered = await coveredPeriods(db, collegeId, who.uid, dateISO, [p], true);
  const block = blockFor(p, dateISO, today, toMin(istTimeHHMM(now)), days, ctx, covered.get(p.slot.id)?.name);
  if (block) return { ok: false, message: block };
  return { ok: true, slot: p.slot, startTime: p.startTime, endTime: p.endTime, notCheckedIn: !ctx.checkedIn };
}

export interface MissedPeriod {
  date: string;
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectId?: string;
  subjectName: string;
  sectionId: string;
  /** Set for a Honors / Minor period, which has no section of its own. */
  sectionName?: string;
  department: string;
  year: number;
  labBatch?: string | null;
  electiveBatch?: string;
  /** A draft was opened and left (marks kept). */
  draft: boolean;
  /** Why it can't be marked late (shown greyed). */
  blocked?: string;
}

/** The faculty member's periods of the Late Marking days whose posting closed and were never submitted. */
export async function missedPeriods(
  db: Firestore, collegeId: string, who: { uid: string; facultyMemberId: string; role?: string }, now: Date = new Date(),
): Promise<{ days: number; periods: MissedPeriod[] }> {
  const days = await lateMarkDays(db, collegeId);
  if (days <= 0) return { days, periods: [] };
  const today = istDateKey(now);
  const dates = lateMarkDates(today, days);
  // The days before today come from the fleet-shared copy when there is one (lateMarkPast*): only today is worked out again.
  const pastDates = dates.filter((d) => d < today);
  const key = lateMarkPastKey(collegeId, who.uid, today, days);
  const shareable = pastDates.length > 0 && ![collegeId, who.uid].some((p) => p.includes("|"));
  const kept = shareable ? usablePast(await sharedGet<StoredPast>(key).catch(() => null), pastDates, Date.now()) : null;
  const toWork = kept ? dates.filter((d) => !pastDates.includes(d)) : dates;
  const at = Date.now();
  const worked = new Map<string, MissedPeriod[]>();
  if (toWork.length > 0) {
    const perDay = await workOutDays(db, collegeId, who, toWork, today, days, now);
    toWork.forEach((d, i) => worked.set(d, perDay[i]));
  }
  if (shareable && !kept) {
    const stored: StoredPast = { v: PAST_SHAPE, at, dates: pastDates, byDate: Object.fromEntries(pastDates.map((d) => [d, worked.get(d) ?? []])) };
    void sharedSet(key, stored, LATE_MARK_PAST_TTL_MS, [lateMarkTag(collegeId, who.uid)]).catch(() => undefined);
  }
  const periods = dates.flatMap((d) => (kept && pastDates.includes(d) ? kept.byDate[d] : worked.get(d)) ?? []);
  return { days, periods };
}

// ---- The fleet-shared copy of a person's Missed Classes for the days before today ----
//
// Why: each list rebuilds every Late Marking day's timetable, leave, adjustments and sessions (late-mark was the costliest
// route: 3.47M reads on 29/12/2026), and the faculty home and Mark Attendance ask for it on every visit, on every server
// instance. A past day changes only when a class of it is posted / opened, a leave, permission or substitute is decided
// for it, or the timetable changes. The person's own open / submit of a past-day class drops the copy at once
// (dropLateMarkCache, awaited, so the list re-read right after never shows the class again); anyone else's change shows
// within 10 minutes. The write gate (checkLatePeriod) always reads fresh, so a class listed from an older copy is never
// wrongly accepted. The key carries today and the Late Marking days, so a new day or a changed setting is a new list.
// Off Vercel (local, tests without the fleet mock) every lookup misses and the list is worked out as before.

export const LATE_MARK_PAST_TTL_MS = 10 * 60_000;
const PAST_SHAPE = 1;
interface StoredPast { v: typeof PAST_SHAPE; at: number; dates: string[]; byDate: Record<string, MissedPeriod[]> }


/** The stored copy when it is the current shape, for exactly these days, and not older than 10 minutes. */
function usablePast(v: unknown, pastDates: string[], nowMs: number): StoredPast | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Partial<StoredPast>;
  if (o.v !== PAST_SHAPE || typeof o.at !== "number" || !Number.isFinite(o.at)) return null;
  if (o.at > nowMs + 60_000 || nowMs - o.at >= LATE_MARK_PAST_TTL_MS) return null;
  if (!Array.isArray(o.dates) || o.dates.join() !== pastDates.join() || !o.byDate || typeof o.byDate !== "object") return null;
  const ok = pastDates.every((d) => Array.isArray(o.byDate![d]) && o.byDate![d].every((p) => !!p && typeof p === "object"
    && p.date === d && typeof p.assignmentId === "string" && typeof p.periodNumber === "number"));
  return ok ? (o as StoredPast) : null;
}

/** The Missed Classes of these days, one list per day in the same order (the work behind missedPeriods). */
async function workOutDays(
  db: Firestore, collegeId: string, who: { uid: string; facultyMemberId: string; role?: string },
  dates: string[], today: string, days: number, now: Date,
): Promise<MissedPeriod[][]> {
  const nowMinutes = toMin(istTimeHHMM(now));
  const college = db.collection("colleges").doc(collegeId);
  const cache: TimingCache = new Map();
  // Read once for every day of the list (each day used to re-read the person's whole approved-leave history).
  const [permDocs, leaveDocs] = await Promise.all([
    college.collection("permissionRequests").where("uid", "==", who.uid).get().then((s) => s.docs),
    approvedLeavesOf(db, collegeId, who.uid),
  ]);
  // The college's approved leaves are loaded ONCE for the whole window (each day below would otherwise reload them: 30 days
  // meant 30 reads of every approved leave of the college); the days that follow find them cached.
  await getActiveSubstitutionsForDates(db, collegeId, dates, { substituteFacultyId: who.facultyMemberId }).catch(() => []);
  // The days are looked at several at a time (they don't depend on each other) - one after another, 30 days of
  // timetable / leave / check-in / session reads took ~10 s. The list keeps the days' order.
  return mapLimit(dates, 6, async (date): Promise<MissedPeriod[]> => {
    type ProgrammeSlot = { programme?: string; electiveGroupId?: string; electiveBatch?: string; academicYear?: string; semester?: number };
    // A Honors / Minor class sits in several sections: one row, from the same section's slot every time.
    const seenClasses = new Set<string>();
    const periods = (await getFacultyPeriodsForDate(db, collegeId, who.facultyMemberId, date, cache, { semesterOnDate: date !== today, now, sharedSlots: true }))
      .filter((p) => !p.unavailableReason && (date !== today || nowMinutes >= toMin(p.closeTime)))
      .sort((a, b) => a.slot.periodNumber - b.slot.periodNumber || a.slot.assignmentId.localeCompare(b.slot.assignmentId))
      .filter((p) => {
        const s = p.slot as ProgrammeSlot;
        if (!isProgramme(s)) return true;
        const key = `${s.electiveGroupId}|${s.electiveBatch ?? "1"}|${p.slot.periodNumber}`;
        return seenClasses.has(key) ? false : !!seenClasses.add(key);
      });
    if (periods.length === 0) return [];
    const isCrt = (slot: { kind?: string | null; assignmentId: string }) => isOverlaySlot(slot) || isCrtId(slot.assignmentId);
    // A lab's faculty take it on their own dates (set by the section's faculty incharge): outside them the period is shown
    // greyed with the reason, as the open / submit routes refuse it. A covering substitute, an adjusted or handed-over
    // class and CRT are not bound by them (same exceptions as those routes and facultyDayPeriods).
    const labWindows = await loadLabWindows(db, collegeId, periods.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId })));
    const outsideLabDates = (p: FacultyPeriodOnDate) => !p.adjustedFrom && !(p.slot as CoverSlot).handedOverFrom && !isCrt(p.slot)
      && p.slot.facultyId === who.facultyMemberId && !facultyActiveOn(labWindows, p.slot.sectionId, p.slot.subjectId, p.slot.facultyId, date);
    const [ctx, sessions] = await Promise.all([
      dayContext(db, collegeId, who.uid, date, { permissionDocs: permDocs, leaveDocs }),
      db.getAll(...periods.map((p) => {
        const s = p.slot as ProgrammeSlot;
        if (isProgramme(s)) return college.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(s.electiveGroupId!, s.academicYear!, s.semester!, date, p.slot.periodNumber, s.electiveBatch));
        return college.collection(isCrt(p.slot) ? CRT_COLLECTION : "studentAttendance").doc(`${p.slot.assignmentId}_${date}_${p.slot.periodNumber}`);
      })),
    ]);
    const ownCrtSlots = periods.filter((p) => isCrt(p.slot) && !p.slot.hostAssignmentId && p.slot.sectionId);
    const ownCrtSnaps = ownCrtSlots.length > 0
      ? await db.getAll(...ownCrtSlots.map((p) => college.collection("studentAttendance").doc(crtOwnSessionId(p.slot.sectionId!, date, p.slot.periodNumber))))
      : [];
    const ownCrtSubmitted = new Set(
      ownCrtSlots.filter((_, idx) => ownCrtSnaps[idx]?.exists && (ownCrtSnaps[idx].data() as StudentAttendanceSession).status === "SUBMITTED")
        .map((p) => `${p.slot.assignmentId}_${p.slot.periodNumber}`),
    );
    // A class shared by 2 faculty (same section, subject, period, labBatch) is marked once: if the co-faculty
    // already submitted it, do not list it here under Missed Classes / Mark Late.
    const unsubmitted = periods.filter((p, i) => !(sessions[i].exists && (sessions[i].data() as StudentAttendanceSession).status === "SUBMITTED"));
    const unsubmittedSections = unsubmitted
      .filter((p) => !!p.slot.sectionId && !(p.slot as { electiveBatch?: string }).electiveBatch)
      .map((p) => p.slot.sectionId!);
    const [sharedSubmitted, labModes] = unsubmittedSections.length > 0
      ? await Promise.all([
          loadSubmittedForSectionsOnDate(db, collegeId, unsubmittedSections, date),
          loadLabBatchModes(db, collegeId, unsubmitted.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
        ])
      : [[], new Map()];
    // Check-in for classes (per college): a day they weren't present is shown greyed with the reason (the write gate
    // in the student-attendance routes refuses it anyway). Loaded lazily - checkInRuleServer reads lateMarkDays here.
    let dayBlock: string | null = null;
    if (!ctx.checkedIn && who.role) {
      const { checkMarkGate } = await import("@/lib/attendance/checkInRuleServer");
      const gate = await checkMarkGate(db, collegeId, { uid: who.uid, role: who.role }, date, "LATE", null, now);
      if (!gate.ok) dayBlock = gate.message;
    }
    const covered = unsubmitted.length > 0 ? await coveredPeriods(db, collegeId, who.uid, date, unsubmitted) : new Map<string, Substitute>();
    const mine: MissedPeriod[] = [];
    const counsellingCover = coveredCounsellingKeys(periods);
    periods.forEach((p, i) => {
      const s = sessions[i].exists ? (sessions[i].data() as StudentAttendanceSession) : null;
      if (s?.status === "SUBMITTED") return;
      // A substitute holds it: it is in their Missed Classes, not this person's.
      if (covered.has(p.slot.id)) return;
      if (ownCrtSubmitted.has(`${p.slot.assignmentId}_${p.slot.periodNumber}`)) return;
      const labBatch = effectiveLabBatch(p.slot.labBatch, labModes, p.slot.sectionId, p.slot.subjectId, p.slot.facultyId, p.slot.batchPinned, p.slot) ?? null;
      if (!counsellingCover.has(classKey(p.slot)) && findSharedSubmittedSession({
        assignmentId: p.slot.assignmentId,
        subjectId: p.slot.subjectId,
        sectionId: p.slot.sectionId,
        periodNumber: p.slot.periodNumber,
        labBatch,
        electiveBatch: (p.slot as { electiveBatch?: string }).electiveBatch,
      }, sharedSubmitted)) return;
      const blocked = blockFor(p, date, today, nowMinutes, days, ctx) ?? (outsideLabDates(p) ? LAB_NOT_YOURS_MESSAGE : null) ?? dayBlock;
      mine.push({
        date, assignmentId: p.slot.assignmentId, periodNumber: p.slot.periodNumber, startTime: p.startTime, endTime: p.endTime,
        subjectId: p.slot.subjectId ?? "", subjectName: p.slot.subjectName ?? "", sectionId: p.slot.sectionId ?? "",
        department: p.slot.department ?? "", year: p.slot.year, labBatch,
        ...(isProgramme(p.slot as ProgrammeSlot) ? { sectionId: "", department: "", sectionName: PROGRAMME_LABELS[programmeKindOf((p.slot as ProgrammeSlot).programme)!] } : {}),
        ...((p.slot as { electiveBatch?: string }).electiveBatch ? { electiveBatch: (p.slot as { electiveBatch?: string }).electiveBatch } : {}),
        draft: !!s, ...(blocked ? { blocked } : {}),
      });
    });
    return mine;
  });
}

/** HODs who look after this class: the section's department, or - for a shared year another department manages
 *  (e.g. a branch's 1st year under Basic Science) - that managing department. */
export async function classHodUids(db: Firestore, collegeId: string, department: string, year: number | undefined): Promise<string[]> {
  if (!department) return [];
  try {
    const depts = (await db.collection("colleges").doc(collegeId).collection("departments").get()).docs
      .map((d) => ({ id: d.id, ...(d.data() as object) }) as unknown as DepartmentYearRow & { name: string });
    const manager = findBranchManager(depts, department);
    if (manager && year != null && manager.years.includes(year)) {
      return getDepartmentHeadUids(db, collegeId, manager.department.name);
    }
  } catch (err) {
    console.warn("[lateMark classHodUids]", err);
  }
  return getDepartmentHeadUids(db, collegeId, department);
}

/** After a late-marked class is submitted: the class's HOD is told (the Principal when that HOD marked it). */
export async function notifyLateMark(db: Firestore, collegeId: string, s: StudentAttendanceSession, markerUid: string): Promise<void> {
  try {
    const reason = s.lateMark?.reason ?? "";
    const message = `${s.facultyName || "A faculty member"} marked ${s.subjectName} (Period ${s.periodNumber}, ${s.sectionName}) for ${dmy(s.date)} late${s.lateMark?.notCheckedIn ? " - not checked in that day" : ""}. Reason: ${reason}`;
    const hods = (await classHodUids(db, collegeId, s.department, s.year)).filter((u) => u !== markerUid);
    if (hods.length === 0) {
      await notifyRole(db, collegeId, "PRINCIPAL", "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/principal/attendance-completion");
      return;
    }
    for (const uid of hods) await notify(db, collegeId, uid, "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/hod/attendance-completion");
  } catch (err) {
    console.error("[lateMark notify]", err);
  }
}
