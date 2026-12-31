import { officeAttendanceRoute } from "@/lib/officeUnits/server";
import type { Firestore } from "firebase-admin/firestore";
import { getHodDepartmentScope, canHodEditDepartment } from "@/lib/departments/scope";
import { loadRosterFilledDays, type ExportRosterMember } from "./rosterMonthlyExport";
import { toAttendanceDate } from "./closeMissedCheckouts";
import { istDateFromParts, istDateKey } from "./istTime";
import { isLateCheckIn } from "./lateStatus";
import { effectiveStatus, isPendingStatus } from "./pendingDay";
import { isCollegeStaffUnitHead } from "./collegeStaffUnits";
import { ROLE_DASHBOARD_PATHS } from "@/types/core";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import type { UnitRoute } from "@/types/functionalUnit";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { resolveLeaveTypes } from "@/lib/leave/resolveLeaveTypes";
import { BALANCES_COL, REQUESTS_COL, balanceDocId, balanceIdentity } from "@/lib/leave/balanceEngine";
import { recordLateCheckIn, reverseLateCheckIn } from "@/lib/leave/lateAttendancePenalty";
import { batchNotify, getDepartmentHeadUids, notify, notifyRole } from "@/lib/notify";
import type { AttendanceRecord } from "@/types";
import type { LeaveTypeCode } from "@/types/leave";
import type { AttendanceRegularization, RegularizationKind } from "@/types/attendanceRegularization";
import {
  approverFor, balanceCovers, canDecide, canSend, cleanAsk, cleanDecision, inboxApprovers, leaveDaysOf, OUTCOME_LABEL, recordFields,
  regularizationId, sendWindow, type LeaveChoice,
} from "./regularization";
import { MANUAL_EDIT_WINDOW_CLOSED_MESSAGE } from "./attendanceWindow";

// Reads and writes for putting a pending attendance day right (types/attendanceRegularization.ts, rules in
// regularization.ts). A decision writes the attendance record, the leave (and its balance) and the regularization in
// ONE transaction, after re-checking that the day is still pending.

export class RegularizationError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const col = (db: Firestore, c: string) => db.collection("colleges").doc(c);
export const regularizationsCol = (db: Firestore, c: string) => col(db, c).collection("attendanceRegularizations");
/** Forgot Check-Out requests sent before it became part of this flow (same id `${uid}_${date}`): a PENDING one is read
 *  as a reason already sent, and the decision closes it too. No new ones are written. */
const forgotCol = (db: Firestore, c: string) => col(db, c).collection("forgotCheckOuts");

interface LegacyForgot {
  uid: string; name?: string; department?: string; role?: string; officeOnly?: boolean; unitRoute?: UnitRoute | null;
  date: string; checkIn?: string; reason?: string; status?: string; submittedAt?: unknown; updatedAt?: unknown;
}
const isoOf = (v: unknown): string => {
  const t = v as { toDate?: () => Date } | undefined;
  if (t && typeof t.toDate === "function") return t.toDate().toISOString();
  return v instanceof Date ? v.toISOString() : typeof v === "string" ? v : new Date(0).toISOString();
};

/** A waiting Forgot Check-Out request as the regularization it stands for. */
export function fromForgot(id: string, f: LegacyForgot): AttendanceRegularization {
  const at = isoOf(f.submittedAt);
  return {
    id, uid: f.uid, name: f.name ?? "", department: f.department ?? "", role: f.role ?? "", date: f.date, kind: "NOT_CHECKED_OUT",
    ...(f.checkIn ? { checkIn: f.checkIn } : {}),
    approver: approverFor({ role: f.role, officeOnly: f.officeOnly, department: f.department, unitRouted: !!f.unitRoute }) ?? "PRINCIPAL",
    ...(f.officeOnly ? { officeOnly: true } : {}), ...(f.unitRoute ? { unitRoute: f.unitRoute } : {}), via: "FORGOT_CHECK_OUT",
    ask: { type: "REASON", reason: f.reason ?? "" }, status: "PENDING",
    history: [{ action: "SENT", byUid: f.uid, byName: f.name ?? "", at, note: f.reason ?? "" }],
    version: 0, createdAt: at, updatedAt: isoOf(f.updatedAt ?? f.submittedAt),
  };
}

/** Waiting Forgot Check-Out requests not yet taken over by a regularization (narrowed by `keep`). */
async function legacyPending(db: Firestore, collegeId: string, query: FirebaseFirestore.Query, keep: (r: AttendanceRegularization) => boolean): Promise<AttendanceRegularization[]> {
  const snap = await query.get().catch(() => null);
  const rows = (snap?.docs ?? [])
    .map((d) => ({ id: d.id, data: d.data() as LegacyForgot }))
    .filter((x) => x.data.status === "PENDING" && !!x.data.uid && /^\d{4}-\d{2}-\d{2}$/.test(x.data.date ?? ""))
    .map((x) => fromForgot(x.id, x.data))
    .filter(keep);
  if (rows.length === 0) return [];
  const taken = await db.getAll(...rows.map((r) => regularizationsCol(db, collegeId).doc(r.id)));
  return rows.filter((_, i) => !taken[i].exists);
}

/** The leave types a day can be mapped to (Summer Vacation is a declared range, never a single day). */
export async function loadLeaveChoices(db: Firestore, collegeId: string): Promise<LeaveChoice[]> {
  const [settings, group] = await Promise.all([loadCollegeSettings(db, collegeId), loadGroupLeavePolicy(db)]);
  return resolveLeaveTypes(settings.leaveTypeRuleOverrides, group)
    .filter((t) => t.isActive !== false && t.code !== "SH")
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t) => ({ code: t.code, name: t.label, halfDayAllowed: !!t.rules.halfDayAllowed, unlimited: !!t.rules.unlimited }));
}

export interface Person {
  /** A built-in office unit with nobody to decide: the Principal does. */
  noUnitHead?: boolean;
  uid: string;
  name: string;
  department: string;
  role: string;
  seatRoles: string[];
  officeOnly: boolean;
  /** A Functional Unit member: their requests go to the unit head. */
  unitRoute: UnitRoute | null;
}

/** Who decides this person's days. */
export const approverOf = (p: Person) => approverFor({ ...p, unitRouted: !!p.unitRoute });

export async function loadPerson(db: Firestore, collegeId: string, uid: string): Promise<Person | null> {
  const snap = await col(db, collegeId).collection("users").doc(uid).get();
  if (!snap.exists) return null;
  const u = snap.data() as { name?: string; department?: string; departments?: string[]; role?: string; seatRoles?: string[] };
  const role = u.role ?? "";
  const [officeOnly, functionalRoute] = await Promise.all([
    role === "PANEL_MEMBER" ? officeOnlyBlock(db, collegeId, { uid }).then((b) => !!b) : Promise.resolve(false),
    resolveUnitRoute(db, collegeId, uid).catch(() => null),
  ]);
  // Office-unit staff (Library, IQAC ...): their unit's head decides, unless a Functional Unit's does.
  const office = !functionalRoute && role === "COLLEGE_STAFF" ? await officeAttendanceRoute(db, collegeId, uid) : null;
  const unitRoute = functionalRoute ?? office?.route ?? null;
  return { uid, name: u.name ?? "", department: u.department || u.departments?.[0] || "", role, seatRoles: u.seatRoles ?? [], officeOnly, unitRoute, ...(office?.principal ? { noUnitHead: true } : {}) };
}

export const rosterRole = (p: Person): ExportRosterMember["role"] =>
  (p.seatRoles.includes("HOD") ? "HOD" : (p.role as ExportRosterMember["role"])) || "PANEL_MEMBER";

/** The day as every report reads it: the record (if any) and its status after the shared month pipeline. */
export async function dayOf(db: Firestore, collegeId: string, p: Person, date: string): Promise<{ status: string; checkIn?: string; checkOut?: string; recordExists: boolean }> {
  const [y, m] = date.split("-").map(Number);
  const days = await loadRosterFilledDays(db, collegeId, [{ uid: p.uid, name: p.name, department: p.department, role: rosterRole(p) }], y, m);
  const rec = (days.get(p.uid) ?? []).find((r) => { const d = toAttendanceDate(r.date); return !!d && istDateKey(d) === date; });
  if (!rec) return { status: "", recordExists: false };
  return { status: effectiveStatus(rec), checkIn: rec.checkIn, checkOut: rec.checkOut, recordExists: !rec.id.startsWith("synthetic_") };
}

export interface PendingDay { date: string; kind: RegularizationKind; checkIn?: string }

/** The person's pending days (Not Checked In / Not Checked Out) inside `window` (from..to, YYYY-MM-DD), newest first. */
export async function pendingDaysOf(db: Firestore, collegeId: string, p: Person, window: { from: string; to: string } | null): Promise<PendingDay[]> {
  if (!window) return [];
  const months: [number, number][] = [];
  let [y, m] = window.from.split("-").map(Number);
  const [ty, tm] = window.to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    months.push([y, m]);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    if (months.length > 2) break;
  }
  const member = [{ uid: p.uid, name: p.name, department: p.department, role: rosterRole(p) }];
  const out: PendingDay[] = [];
  for (const [yy, mm] of months) {
    const days = await loadRosterFilledDays(db, collegeId, member, yy, mm);
    for (const rec of days.get(p.uid) ?? []) {
      const d = toAttendanceDate(rec.date);
      if (!d) continue;
      const key = istDateKey(d);
      if (key < window.from || key > window.to) continue;
      const status = effectiveStatus(rec);
      if (!isPendingStatus(status)) continue;
      out.push({ date: key, kind: status as RegularizationKind, checkIn: rec.checkIn || undefined });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

const nowIso = () => new Date().toISOString();

/** The person's own My Attendance page (same paths as Correct Attendance's notification). */
export function selfAttendancePath(role: string): string {
  if (role === "HOD") return "/hod/attendance";
  if (role === "COLLEGE_STAFF") return "/college-staff/attendance";
  if (isCollegeStaffUnitHead(role)) return `${ROLE_DASHBOARD_PATHS[role as keyof typeof ROLE_DASHBOARD_PATHS]}/attendance`;
  return "/panel/attendance";
}

export const INBOX_LINK = {
  HOD: "/hod/faculty-attendance?tab=regularize",
  PRINCIPAL: "/principal/attendance-report?tab=regularize",
  OFFICE: "/college-office/staff-attendance?tab=regularize",
  UNIT: "/functional-units/attendance?tab=regularize",
  OFFICE_UNIT: "/unit-approvals?tab=attendance&view=missed",
};

export async function notifyApprovers(db: Firestore, collegeId: string, r: AttendanceRegularization, title: string, message: string) {
  try {
    if (r.approver === "UNIT_HEAD" && r.unitRoute) {
      await notify(db, r.unitRoute.headCollegeId, r.unitRoute.headUid, "ATTENDANCE_REGULARIZATION_SENT", title, message, r.unitRoute.office ? INBOX_LINK.OFFICE_UNIT : INBOX_LINK.UNIT);
      return;
    }
    if (r.approver === "HOD") {
      const uids = (await getDepartmentHeadUids(db, collegeId, r.department)).filter((u) => u !== r.uid);
      if (uids.length > 0) {
        await batchNotify(db, collegeId, uids, "ATTENDANCE_REGULARIZATION_SENT", title, message, INBOX_LINK.HOD);
        return;
      }
      // No HOD for the department: the Principal decides (canDecide).
    }
    if (r.approver === "COLLEGE_OFFICE") await notifyRole(db, collegeId, "COLLEGE_OFFICE", "ATTENDANCE_REGULARIZATION_SENT", title, message, INBOX_LINK.OFFICE);
    if (r.approver === "PRINCIPAL" || r.approver === "HOD" || r.officeOnly) {
      await notifyRole(db, collegeId, "PRINCIPAL", "ATTENDANCE_REGULARIZATION_SENT", title, message, INBOX_LINK.PRINCIPAL);
      if (r.role !== "VICE_PRINCIPAL") await notifyRole(db, collegeId, "VICE_PRINCIPAL", "ATTENDANCE_REGULARIZATION_SENT", title, message, INBOX_LINK.PRINCIPAL);
    }
    if (r.approver === "EXAM_CELL" || r.approver === "LIBRARY" || r.approver === "T_AND_P") {
      await notifyRole(db, collegeId, r.approver, "ATTENDANCE_REGULARIZATION_SENT", title, message);
    }
  } catch (err) {
    console.error("[regularization] notify approvers", err);
  }
}

const KIND_TEXT: Record<RegularizationKind, string> = { NOT_CHECKED_IN: "not checked in", NOT_CHECKED_OUT: "not checked out" };
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// ─── The person ────────────────────────────────────────────────────────────

export async function sendRegularization(db: Firestore, collegeId: string, uid: string, body: { date?: unknown; ask?: unknown }): Promise<AttendanceRegularization> {
  const date = typeof body.date === "string" ? body.date.trim() : "";
  const person = await loadPerson(db, collegeId, uid);
  if (!person) throw new RegularizationError("Person not found. The record may have been deleted.", 404);
  const approver = approverOf(person);
  if (!approver) throw new RegularizationError("Your attendance is not decided through this page. Contact the College Office.", 403);
  const today = istDateKey(new Date());
  const forgotRef = forgotCol(db, collegeId).doc(regularizationId(uid, date));
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? await dayOf(db, collegeId, person, date) : { status: "" };
  const ref = regularizationsCol(db, collegeId).doc(regularizationId(uid, date));
  const choices = await loadLeaveChoices(db, collegeId);

  return db.runTransaction(async (tx) => {
    const [snap, forgotSnap] = await Promise.all([tx.get(ref), tx.get(forgotRef)]);
    const existing = snap.exists ? (snap.data() as AttendanceRegularization)
      : forgotSnap.get("status") === "PENDING" ? fromForgot(forgotRef.id, forgotSnap.data() as LegacyForgot) : null;
    const can = canSend({ date, today, status: day.status, existing });
    if (!can.ok) throw new RegularizationError(can.error, existing ? 409 : 400);
    const ask = cleanAsk(body.ask, can.value, choices, (day as { checkIn?: string }).checkIn);
    if (!ask.ok) throw new RegularizationError(ask.error, 400);
    const at = nowIso();
    const doc: AttendanceRegularization = {
      id: ref.id, uid, name: person.name, department: person.department, role: rosterRole(person), date,
      kind: can.value, ...((day as { checkIn?: string }).checkIn ? { checkIn: (day as { checkIn?: string }).checkIn } : {}),
      approver, ...(person.officeOnly ? { officeOnly: true } : {}), ...(person.unitRoute ? { unitRoute: person.unitRoute } : {}),
      ask: ask.value, status: "PENDING",
      history: [...(existing?.history ?? []), { action: "SENT", byUid: uid, byName: person.name, at, note: ask.value.reason }],
      version: (existing?.version ?? 0) + 1,
      createdAt: existing?.createdAt ?? at, updatedAt: at,
    };
    tx.set(ref, doc);
    return doc;
  }).then(async (doc) => {
    const what = doc.ask?.type === "LEAVE" ? `asked for ${doc.ask.leaveTypeCode}${doc.ask.half ? ` (${doc.ask.half})` : ""}` : "gave a reason";
    await notifyApprovers(db, collegeId, doc, "Attendance Waiting for You", `${doc.name} ${what} for ${dmy(doc.date)} (${KIND_TEXT[doc.kind]}).`);
    return doc;
  });
}

export async function withdrawRegularization(db: Firestore, collegeId: string, uid: string, id: string): Promise<void> {
  const ref = regularizationsCol(db, collegeId).doc(id);
  const forgotRef = forgotCol(db, collegeId).doc(id);
  await db.runTransaction(async (tx) => {
    const [snap, forgotSnap] = await Promise.all([tx.get(ref), tx.get(forgotRef)]);
    const legacy = !snap.exists && forgotSnap.get("status") === "PENDING";
    const r = snap.exists ? (snap.data() as AttendanceRegularization) : legacy ? fromForgot(id, forgotSnap.data() as LegacyForgot) : undefined;
    if (!r || r.uid !== uid) throw new RegularizationError("Request not found. It may have been deleted.", 404);
    if (r.status !== "PENDING") throw new RegularizationError("Only a request still waiting can be withdrawn.", 409);
    const at = nowIso();
    tx.set(ref, { ...r, status: "WITHDRAWN", updatedAt: at, version: r.version + 1, history: [...r.history, { action: "WITHDRAWN", byUid: uid, byName: r.name, at }] });
    if (legacy) tx.update(forgotRef, { status: "MOVED", movedTo: ref.id, updatedAt: new Date() });
  });
}

export async function listMine(db: Firestore, collegeId: string, uid: string): Promise<AttendanceRegularization[]> {
  const [snap, legacy] = await Promise.all([
    regularizationsCol(db, collegeId).where("uid", "==", uid).get(),
    legacyPending(db, collegeId, forgotCol(db, collegeId).where("uid", "==", uid), () => true),
  ]);
  return [...snap.docs.map((d) => d.data() as AttendanceRegularization), ...legacy].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 120);
}

// ─── The approver ──────────────────────────────────────────────────────────

export interface Viewer { uid: string; name: string; role: string }

/** Says whether the caller may decide / return this request (the default: mayDecide; a unit head: canDecideUnitRoute). */
export type Authorize = (r: Pick<AttendanceRegularization, "approver" | "department" | "officeOnly" | "uid" | "role" | "unitRoute">) => Promise<boolean>;

/** Whether this viewer may decide this person's day (role + an HOD's department scope). */
export async function mayDecide(db: Firestore, collegeId: string, viewer: Viewer, r: Pick<AttendanceRegularization, "approver" | "department" | "officeOnly" | "uid"> & { role?: string }): Promise<boolean> {
  if (r.uid === viewer.uid) return false; // never one's own day
  if (!canDecide(viewer.role, r.approver, r.officeOnly, r.role)) return false;
  if (viewer.role === "HOD") {
    const scope = await getHodDepartmentScope(db, collegeId, viewer.uid);
    return canHodEditDepartment(scope, r.department);
  }
  return true;
}

export async function listInbox(db: Firestore, collegeId: string, viewer: Viewer): Promise<AttendanceRegularization[]> {
  const approvers = inboxApprovers(viewer.role);
  if (approvers.length === 0) return [];
  const scope = viewer.role === "HOD" ? await getHodDepartmentScope(db, collegeId, viewer.uid) : null;
  const keep = (r: AttendanceRegularization) =>
    r.uid !== viewer.uid && (approvers.includes(r.approver) || (viewer.role === "COLLEGE_OFFICE" && !!r.officeOnly))
    && canDecide(viewer.role, r.approver, r.officeOnly, r.role) && (!scope || canHodEditDepartment(scope, r.department));
  const [snap, legacy] = await Promise.all([
    regularizationsCol(db, collegeId).where("status", "==", "PENDING").get(),
    legacyPending(db, collegeId, forgotCol(db, collegeId).where("status", "==", "PENDING"), keep),
  ]);
  const rows = [...snap.docs.map((d) => d.data() as AttendanceRegularization).filter(keep), ...legacy];
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/** The request for a day: the regularization, else a waiting Forgot Check-Out request read as one. */
async function requestOf(db: Firestore, collegeId: string, id: string): Promise<AttendanceRegularization | null> {
  const [reg, forgot] = await db.getAll(regularizationsCol(db, collegeId).doc(id), forgotCol(db, collegeId).doc(id));
  if (reg.exists) return reg.data() as AttendanceRegularization;
  return forgot.get("status") === "PENDING" ? fromForgot(id, forgot.data() as LegacyForgot) : null;
}

export async function returnRegularization(db: Firestore, collegeId: string, viewer: Viewer, id: string, remarks: string, authorize?: Authorize): Promise<void> {
  const text = remarks.trim();
  if (text.length < 5) throw new RegularizationError("Enter a remark for the person.", 400);
  const ref = regularizationsCol(db, collegeId).doc(id);
  const forgotRef = forgotCol(db, collegeId).doc(id);
  const r = await requestOf(db, collegeId, id);
  if (!r) throw new RegularizationError("Request not found. It may have been deleted.", 404);
  const may = authorize ? r.uid !== viewer.uid && (await authorize(r)) : await mayDecide(db, collegeId, viewer, r);
  if (!may) throw new RegularizationError("You do not decide this person's attendance.", 403);
  await db.runTransaction(async (tx) => {
    const [regSnap, forgotSnap] = await Promise.all([tx.get(ref), tx.get(forgotRef)]);
    const legacy = !regSnap.exists && forgotSnap.get("status") === "PENDING";
    const cur = regSnap.exists ? (regSnap.data() as AttendanceRegularization) : legacy ? fromForgot(id, forgotSnap.data() as LegacyForgot) : undefined;
    if (!cur || cur.status !== "PENDING") throw new RegularizationError("Only a request still waiting can be returned.", 409);
    const at = nowIso();
    const note = text.slice(0, 300);
    tx.set(ref, { ...cur, status: "RETURNED", returnRemarks: note, updatedAt: at, version: cur.version + 1, history: [...cur.history, { action: "RETURNED", byUid: viewer.uid, byName: viewer.name, at, note }] });
    // The older request now lives on as this regularization.
    if (legacy) tx.update(forgotRef, { status: "MOVED", movedTo: ref.id, updatedAt: new Date() });
  });
  await notify(db, collegeId, r.uid, "ATTENDANCE_REGULARIZATION_RETURNED", "Attendance Request Returned", `${viewer.name} returned your request for ${dmy(r.date)}: ${text.slice(0, 200)}`, selfAttendancePath(r.role));
}

/** Decide a day: one the person sent, or a pending day nobody sent anything for (`uid` + `date`). */
export async function decideRegularization(
  db: Firestore, collegeId: string, viewer: Viewer,
  input: { id?: string; uid?: string; date?: string; decision?: unknown; version?: unknown },
  authorize?: Authorize,
): Promise<AttendanceRegularization> {
  const [uid, date] = input.id ? [input.id.slice(0, input.id.lastIndexOf("_")), input.id.slice(input.id.lastIndexOf("_") + 1)] : [input.uid ?? "", input.date ?? ""];
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RegularizationError("Select a person and a date.", 400);
  const person = await loadPerson(db, collegeId, uid);
  if (!person) throw new RegularizationError("Person not found. The record may have been deleted.", 404);
  const approver = approverOf(person);
  if (!approver) throw new RegularizationError("This person's attendance is not decided through this page.", 403);
  const target = { approver, department: person.department, officeOnly: person.officeOnly, uid, role: rosterRole(person), unitRoute: person.unitRoute ?? undefined };
  if (uid === viewer.uid || !(authorize ? await authorize(target) : await mayDecide(db, collegeId, viewer, target))) {
    throw new RegularizationError("You do not decide this person's attendance.", 403);
  }
  const today = istDateKey(new Date());
  // The HOD may decide while the day's correction cycle is open (same window as Correct Attendance).
  const win = sendWindow(today);
  if (!win || date < win.from || date > win.to) {
    throw new RegularizationError(MANUAL_EDIT_WINDOW_CLOSED_MESSAGE, 403);
  }
  const day = await dayOf(db, collegeId, person, date);
  if (!isPendingStatus(day.status)) throw new RegularizationError("This day is not waiting for a decision.", 409);
  const kind = day.status as RegularizationKind;
  const choices = await loadLeaveChoices(db, collegeId);
  const cleaned = cleanDecision(input.decision, choices, day.checkIn);
  if (!cleaned.ok) throw new RegularizationError(cleaned.error, 400);
  const d = cleaned.value;
  const choice = d.leaveTypeCode ? choices.find((c) => c.code === d.leaveTypeCode) : undefined;
  const year = Number(date.slice(0, 4));
  const [yy, mm, dd] = date.split("-").map(Number);
  const dayStart = istDateFromParts(yy, mm, dd);

  const regRef = regularizationsCol(db, collegeId).doc(regularizationId(uid, date));
  const forgotRef = forgotCol(db, collegeId).doc(regularizationId(uid, date));
  const recRef = col(db, collegeId).collection("attendanceRecords").doc(`${uid}_${date}`);
  const balRef = choice && !choice.unlimited ? BALANCES_COL(collegeId, db).doc(balanceDocId(uid, choice.code as LeaveTypeCode, year)) : null;
  const leaveRef = d.outcome === "LEAVE" ? REQUESTS_COL(collegeId, db).doc() : null;
  const at = nowIso();
  const now = new Date();
  let prevRecord: (AttendanceRecord & { lateExcused?: unknown }) | null = null;

  const result = await db.runTransaction(async (tx) => {
    const [regSnap, recSnap, balSnap, forgotSnap] = await Promise.all([tx.get(regRef), tx.get(recRef), balRef ? tx.get(balRef) : Promise.resolve(null), tx.get(forgotRef)]);
    const legacy = !regSnap.exists && forgotSnap.get("status") === "PENDING";
    const existing = regSnap.exists ? (regSnap.data() as AttendanceRegularization) : legacy ? fromForgot(forgotRef.id, forgotSnap.data() as LegacyForgot) : null;
    if (existing?.status === "DECIDED") throw new RegularizationError("This day has already been decided.", 409);
    if (input.version !== undefined && existing && Number(input.version) !== existing.version) {
      throw new RegularizationError("This request changed since you opened it. Refresh and try again.", 409);
    }
    // Still pending? Someone may have corrected the day meanwhile.
    prevRecord = recSnap.exists ? (recSnap.data() as AttendanceRecord) : null;
    if (prevRecord && !isPendingStatus(effectiveStatus(prevRecord))) throw new RegularizationError("This day was changed meanwhile. Refresh and try again.", 409);
    if (!prevRecord && kind !== "NOT_CHECKED_IN") throw new RegularizationError("This day was changed meanwhile. Refresh and try again.", 409);

    const days = leaveDaysOf(d.half);
    if (d.outcome === "LEAVE" && choice && !balanceCovers(choice, balSnap?.data() as { entitled?: number; used?: number; pending?: number } | undefined, days)) {
      throw new RegularizationError(`Not enough ${choice.name} left. Choose another leave or Loss of Pay.`, 409);
    }
    const fields = recordFields(d, choice);
    const stamp = { id: regRef.id, outcome: d.outcome, byName: viewer.name, at, ...(d.leaveTypeCode ? { leaveTypeCode: d.leaveTypeCode } : {}), ...(d.half ? { half: d.half } : {}) };
    const remarks = `${OUTCOME_LABEL[d.outcome]}${choice ? ` - ${choice.name}` : ""} (decided by ${viewer.name})${d.remarks ? `: ${d.remarks}` : ""}`;
    tx.set(recRef, {
      ...(prevRecord ? {} : { collegeId, facultyId: uid, facultyName: person.name, department: person.department, date: dayStart, dateKey: date, createdAt: now }),
      ...fields,
      source: "MANUAL", markedBy: viewer.uid, remarks, regularization: stamp, updatedAt: now,
      ...(leaveRef ? { leaveApplicationId: leaveRef.id } : {}),
      // A reason sent through the older Forgot Check-Out step: its mark on the record follows the decision.
      ...((prevRecord as { forgotCheckOut?: object } | null)?.forgotCheckOut
        ? { forgotCheckOut: { ...(prevRecord as { forgotCheckOut?: object }).forgotCheckOut, status: d.outcome === "LOP" ? "REJECTED" : "ACCEPTED", decidedByName: viewer.name, decidedAt: now } }
        : {}),
    }, { merge: true });
    if (legacy) {
      tx.update(forgotRef, {
        status: d.outcome === "LOP" ? "REJECTED" : "ACCEPTED", decidedByUid: viewer.uid, decidedByName: viewer.name, decidedAt: now,
        updatedAt: now, movedTo: regRef.id, ...(d.remarks ? { remark: d.remarks } : {}),
      });
    }

    if (leaveRef && choice) {
      tx.set(leaveRef, {
        collegeId, uid, employeeName: person.name, department: person.department,
        leaveTypeCode: choice.code, fromDate: dayStart, toDate: dayStart, totalDays: days,
        ...(d.half ? { isHalfDay: true, halfDaySession: d.half } : {}),
        reason: existingReason(existing) || `Mapped by ${viewer.name} for a day ${KIND_TEXT[kind]}`,
        status: "APPROVED", fromRegularizationId: regRef.id, odProofRequired: false,
        hodAction: { action: "APPROVED", by: viewer.uid, byName: viewer.name, at: now, remarks: d.remarks || "Attendance regularization" },
        createdAt: now, updatedAt: now,
      });
      if (balRef) {
        const cur = (balSnap?.data() ?? {}) as { used?: number };
        tx.set(balRef, { ...balanceIdentity(collegeId, uid, choice.code as LeaveTypeCode, year), used: (cur.used ?? 0) + days, updatedAt: now }, { merge: true });
      }
    }

    const doc: AttendanceRegularization = {
      id: regRef.id, uid, name: person.name, department: person.department, role: rosterRole(person), date, kind,
      ...(day.checkIn ? { checkIn: day.checkIn } : {}), approver, ...(person.officeOnly ? { officeOnly: true } : {}),
      ...(person.unitRoute ? { unitRoute: person.unitRoute } : {}), ...(existing?.via ? { via: existing.via } : {}),
      ...(existing?.ask ? { ask: existing.ask } : {}),
      status: "DECIDED",
      decision: { ...d, ...(leaveRef ? { leaveRequestId: leaveRef.id } : {}), byUid: viewer.uid, byName: viewer.name, byRole: viewer.role, at },
      history: [...(existing?.history ?? []), { action: "DECIDED", byUid: viewer.uid, byName: viewer.name, at, note: remarks }],
      version: (existing?.version ?? 0) + 1,
      createdAt: existing?.createdAt ?? at, updatedAt: at,
    };
    tx.set(regRef, doc);
    return doc;
  });

  // The "3 late check-ins = 0.5 CL" count follows the day's check-in, as Correct Attendance does.
  try {
    const prev = prevRecord as (AttendanceRecord & { lateExcused?: unknown }) | null;
    const wasCounted = !!prev?.checkIn && prev.source !== "IMPORTED" && !prev.lateExcused && isLateCheckIn(prev.checkIn, prev.permittedCheckInTime, prev.lateAfter);
    const worked = d.outcome === "PRESENT" || d.outcome === "HALF_DAY" || (d.outcome === "LEAVE" && !!d.half);
    const nowLate = worked && !!d.checkIn && isLateCheckIn(d.checkIn, prev?.permittedCheckInTime, prev?.lateAfter);
    if (wasCounted && !nowLate) await reverseLateCheckIn(db, collegeId, uid, dayStart);
    else if (!wasCounted && nowLate) await recordLateCheckIn(db, collegeId, uid, person.name, person.department, dayStart);
  } catch (err) {
    console.error("[regularization] late count", err);
  }

  await col(db, collegeId).collection("auditLogs").add({
    collegeId, action: "ATTENDANCE_REGULARIZED", performedBy: viewer.uid, performedByName: viewer.name, targetId: result.id,
    details: { uid, name: person.name, date, kind, outcome: d.outcome, leaveTypeCode: d.leaveTypeCode ?? null, half: d.half ?? null, checkIn: d.checkIn ?? null, checkOut: d.checkOut ?? null, remarks: d.remarks },
    timestamp: now,
  }).catch((err) => console.error("[regularization] audit", err));
  await notify(db, collegeId, uid, "ATTENDANCE_REGULARIZATION_DECIDED", "Attendance Decided",
    `${dmy(date)}: ${OUTCOME_LABEL[d.outcome]}${choice ? ` (${choice.name}${d.half ? `, ${d.half}` : ""})` : ""}, decided by ${viewer.name}.`, selfAttendancePath(rosterRole(person)));
  return result;
}

const existingReason = (r: AttendanceRegularization | null) => r?.ask?.reason ?? "";

/** For an approver opening one person's month: their pending days in the send window and their requests, or null when
 *  the viewer may not decide that person's days. */
export async function personDaysForApprover(db: Firestore, collegeId: string, viewer: Viewer, uid: string): Promise<{ pendingDays: PendingDay[]; rows: AttendanceRegularization[] } | null> {
  const p = await loadPerson(db, collegeId, uid);
  if (!p) return null;
  const approver = approverOf(p);
  if (!approver) return null;
  if (!(await mayDecide(db, collegeId, viewer, { approver, department: p.department, officeOnly: p.officeOnly, uid, role: rosterRole(p) }))) return null;
  const [pendingDays, rows] = await Promise.all([
    pendingDaysOf(db, collegeId, p, sendWindow(istDateKey(new Date()))),
    listMine(db, collegeId, uid),
  ]);
  return { pendingDays, rows };
}
