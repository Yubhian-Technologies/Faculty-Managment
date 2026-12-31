// Functional Units - the unit head's workspace data: who is in the unit (a main unit's roster includes its sub-units
// and their heads), each faculty member's designation / mobile and today's attendance from their own college.
// Read only. Reads: the unit + sub-units, the member docs, one facultyMembers doc and one attendanceRecords doc per
// faculty member (db.getAll, one call per college).

import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { compareRollNumbers } from "@/lib/students/listOrder";
import { facultyMobileNo } from "@/lib/faculty/mobileNo";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import type { FunctionalUnit, UnitMember, UnitPerson } from "@/types/functionalUnit";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { designationLabel } from "@/lib/designations/config";
import { checkInHowOf, type CheckInHow } from "@/lib/attendance/checkInHow";
import { attachLeaveTypesToDateRoster } from "@/lib/attendance/rosterLeaveType";
import { istMidnightUTC } from "@/lib/attendance/istTime";
import { UnitError, collectionOfKind, headsUnit } from "./rules";
import { membersCol, unitsCol, type Actor } from "./server";

type Db = Firestore;

export type TodayStatus = "PRESENT" | "LATE" | "HALF_DAY" | "ON_LEAVE" | "ON_DUTY" | "ABSENT" | "HOLIDAY" | "WEEKEND" | "NOT_CHECKED_IN";

export interface RosterRow {
  key: string;
  unitId: string;
  unitName: string;
  /** HEAD = the head of a sub-unit (or of the unit, when Administration looks). */
  role: "HEAD" | "MEMBER";
  memberId: string | null;
  person: UnitPerson;
  since: string | null;
  designation?: string;
  mobile?: string;
  email?: string;
  /** Faculty and supporting staff only. */
  today?: RosterDay;
}

/** A faculty / staff member's day, read from their attendance record (the same fields as the HOD's Daily Attendance). */
export interface RosterDay {
  status: TodayStatus;
  checkIn?: string;
  checkOut?: string;
  checkInVerified?: boolean;
  checkOutVerified?: boolean;
  checkInHow?: CheckInHow;
  /** The approver's note on a corrected / marked day. */
  remarks?: string;
  lateReason?: string;
  earlyOutReason?: string;
  /** Filled for a day On Leave ("Casual Leave (FN)", "Leave" when the request is not found). */
  leaveType?: string;
}

export interface UnitRoster {
  unit: FunctionalUnit;
  /** The unit and (for a main unit) its sub-units, in that order. */
  units: FunctionalUnit[];
  /** MAIN = the viewer heads this main unit; SUB = the viewer heads only this sub-unit; ADMIN = campus Administration. */
  viewerRole: "MAIN" | "SUB" | "ADMIN";
  date: string;
  rows: RosterRow[];
}

interface AttendanceDoc {
  status?: string; checkIn?: string; checkOut?: string; permittedCheckInTime?: string; lateAfter?: string;
  checkInVerified?: boolean; checkOutVerified?: boolean; checkInProof?: unknown; remarks?: string; lateReason?: string;
  earlyCheckOut?: { reason?: string }; leaveApplicationId?: string;
}

/** Today's status for the roster, from the person's attendance record of today (none = not checked in). Pure. */
export function todayStatusOf(rec: AttendanceDoc | null): RosterRow["today"] {
  if (!rec || !rec.status) return { status: "NOT_CHECKED_IN" };
  const how = checkInHowOf(rec);
  const times = {
    ...(rec.checkIn ? { checkIn: rec.checkIn } : {}), ...(rec.checkOut ? { checkOut: rec.checkOut } : {}),
    ...(rec.checkInVerified ? { checkInVerified: true } : {}), ...(rec.checkOutVerified ? { checkOutVerified: true } : {}),
    ...(how ? { checkInHow: how } : {}),
    ...(rec.remarks ? { remarks: rec.remarks } : {}), ...(rec.lateReason ? { lateReason: rec.lateReason } : {}),
    ...(rec.earlyCheckOut?.reason ? { earlyOutReason: rec.earlyCheckOut.reason } : {}),
  };
  if (rec.status === "PRESENT") return { status: isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter) ? "LATE" : "PRESENT", ...times };
  const known: TodayStatus[] = ["HALF_DAY", "ON_LEAVE", "ON_DUTY", "ABSENT", "HOLIDAY", "WEEKEND"];
  return { status: known.includes(rec.status as TodayStatus) ? (rec.status as TodayStatus) : "NOT_CHECKED_IN", ...times };
}

/** Who may open a unit's roster: Administration of its campus, its head, or the head of its main unit. */
export function rosterRoleOf(actor: Actor, unit: FunctionalUnit, parent: FunctionalUnit | null): UnitRoster["viewerRole"] | null {
  if (actor.locationId !== unit.locationId) return null;
  if (actor.kind === "ADMIN") return "ADMIN";
  if (!headsUnit(actor, unit, parent)) return null;
  const headsMain = unit.parentId ? !!parent?.head && parent.head.uid === actor.uid && parent.head.collegeId === actor.collegeId : true;
  return headsMain ? "MAIN" : "SUB";
}

export async function unitRoster(db: Db, actor: Actor, unitId: string, now = new Date(), opts: { date?: string } = {}): Promise<UnitRoster> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(unitId)) throw new UnitError("Unit not found. It may have been deleted.", 404, "NOT_FOUND");
  const units = unitsCol(db, actor.locationId);
  const snap = await units.doc(unitId).get();
  if (!snap.exists) throw new UnitError("Unit not found. It may have been deleted.", 404, "NOT_FOUND");
  const unit = { ...(snap.data() as Omit<FunctionalUnit, "id">), id: snap.id };
  const parentSnap = unit.parentId ? await units.doc(unit.parentId).get() : null;
  const parent = parentSnap?.exists ? { ...(parentSnap.data() as Omit<FunctionalUnit, "id">), id: parentSnap.id } : null;
  const viewerRole = rosterRoleOf(actor, unit, parent);
  if (!viewerRole) throw new UnitError("You do not have access to this unit.", 403, "FORBIDDEN");

  const subs = unit.parentId ? [] : (await units.where("parentId", "==", unit.id).get()).docs
    .map((d) => ({ ...(d.data() as Omit<FunctionalUnit, "id">), id: d.id }))
    .filter((u) => u.active)
    .sort((a, b) => a.name.localeCompare(b.name));
  const scope = [unit, ...subs];
  const memberSnaps = await Promise.all(chunks(scope.map((u) => u.id), 30).map((ids) => membersCol(db, actor.locationId).where("unitId", "in", ids).get()));
  const members = memberSnaps.flatMap((s) => s.docs.map((d) => ({ ...(d.data() as Omit<UnitMember, "id">), id: d.id }))).filter((m) => m.active);

  const viewerUid = actor.kind === "STAFF" ? actor.uid : null;
  const rows: RosterRow[] = [];
  for (const u of scope) {
    // A sub-unit's head is part of the main unit's roster; the unit's own head only when Administration looks.
    const showHead = u.head && (u.id !== unit.id || viewerRole === "ADMIN") && u.head.uid !== viewerUid;
    if (showHead && u.head) {
      const h = u.head;
      rows.push({
        key: `H_${u.id}`, unitId: u.id, unitName: u.name, role: "HEAD", memberId: null, since: null,
        person: { kind: h.kind ?? "FACULTY", collegeId: h.collegeId, collegeName: h.collegeName, recordId: h.facultyId, uid: h.uid, name: h.name, department: h.department },
      });
    }
  }
  for (const m of members) {
    if (m.person.uid && m.person.uid === viewerUid) continue;
    const u = scope.find((x) => x.id === m.unitId);
    rows.push({ key: m.id, unitId: m.unitId, unitName: u?.name ?? m.unitName, role: "MEMBER", memberId: m.id, since: m.from, person: m.person });
  }

  // Any day up to today (the head's Attendance page picks one); default today.
  const today = istDateKey(now);
  const date = opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) && opts.date <= today ? opts.date : today;
  // Which Student Data Visibility column the viewer is (Administration = other staff).
  const roles = actor.kind === "STAFF" ? actor.roles : ["ADMINISTRATION"];
  const studentViewer = ["PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER"].find((r) => roles.includes(r)) ?? roles[0] ?? "OTHER";
  const gone = await enrich(db, rows, date, studentViewer);
  const order = new Map(scope.map((u, i) => [u.id, i]));
  rows.sort((a, b) => (order.get(a.unitId)! - order.get(b.unitId)!) || (a.role === b.role ? 0 : a.role === "HEAD" ? -1 : 1)
    || KIND_ORDER[a.person.kind] - KIND_ORDER[b.person.kind]
    || (a.person.kind === "STUDENT" ? compareRollNumbers(a.person.rollNumber, b.person.rollNumber) : 0) || a.person.name.localeCompare(b.person.name));
  return { unit, units: scope, viewerRole, date, rows: rows.filter((r) => !gone.has(r)) };
}

const KIND_ORDER = { FACULTY: 0, SUPPORTING: 1, STUDENT: 2 } as const;

/** Fills each row in from the person's record; returns the rows whose record is gone (deleted). */
async function enrich(db: Db, rows: RosterRow[], date: string, studentViewer: string): Promise<Set<RosterRow>> {
  const gone = new Set<RosterRow>();
  const byCollege = new Map<string, RosterRow[]>();
  for (const r of rows) byCollege.set(r.person.collegeId, [...(byCollege.get(r.person.collegeId) ?? []), r]);
  await Promise.all([...byCollege].map(async ([collegeId, list]) => {
    const c = db.collection("colleges").doc(collegeId);
    // Faculty and supporting staff: a record of their own kind, and today's attendance.
    const faculty = list.filter((r) => r.person.kind !== "STUDENT");
    const students = list.filter((r) => r.person.kind === "STUDENT");
    const refs = [
      ...faculty.map((r) => c.collection(collectionOfKind(r.person.kind)).doc(r.person.recordId)),
      ...faculty.map((r) => c.collection("attendanceRecords").doc(`${r.person.uid ?? "-"}_${date}`)),
      ...students.map((r) => c.collection("students").doc(r.person.recordId)),
    ];
    if (refs.length === 0) return;
    const [docs, hidden] = await Promise.all([db.getAll(...refs), students.length ? hiddenKeysFor(db, collegeId, studentViewer) : null]);
    const leaveAppIds = new Map<string, string>();
    faculty.forEach((r, i) => {
      if (!docs[i].exists) gone.add(r);
      const f = docs[i].data() as { designation?: string; collegeEmail?: string; mobileNo?: string; phone?: string; employeeId?: string; legalName?: string; nameAsPerPan?: string; department?: string } | undefined;
      if (f?.designation) r.designation = r.person.kind === "SUPPORTING" ? designationLabel(f.designation) : f.designation;
      // A supporting staff member's name and unit as on record now (a unit move changes the department).
      if (f && r.person.kind === "SUPPORTING") r.person = { ...r.person, name: supportingStaffDisplayName(f) || r.person.name, department: f.department ?? "" };
      const mobile = facultyMobileNo(f);
      if (mobile) r.mobile = mobile;
      if (f?.collegeEmail) r.email = f.collegeEmail;
      if (!r.person.employeeId && f?.employeeId) r.person = { ...r.person, employeeId: f.employeeId };
      const a = docs[faculty.length + i];
      const rec = r.person.uid && a.exists ? (a.data() as AttendanceDoc) : null;
      r.today = todayStatusOf(rec);
      if (rec?.leaveApplicationId && r.person.uid) leaveAppIds.set(r.person.uid, rec.leaveApplicationId);
    });
    // The leave type of anyone away that day (one approved-leave query, only when someone is on leave).
    const away = faculty.filter((r) => r.person.uid && r.today?.status === "ON_LEAVE");
    if (away.length > 0) {
      const entries = away.map((r) => ({ uid: r.person.uid!, status: "ON_LEAVE", leaveTypeLabel: null as string | null, row: r }));
      try {
        await attachLeaveTypesToDateRoster(db, collegeId, date, istMidnightUTC(new Date(`${date}T12:00:00+05:30`)), entries, leaveAppIds);
        for (const e of entries) if (e.leaveTypeLabel && e.row.today) e.row.today.leaveType = e.leaveTypeLabel;
      } catch (err) { console.error("[unit-roster] leave types", err); }
    }
    students.forEach((r, i) => {
      if (!docs[faculty.length * 2 + i].exists) gone.add(r);
      const s = docs[faculty.length * 2 + i].data() as { mobileNo?: string; email?: string; year?: number; section?: string } | undefined;
      if (s?.mobileNo && !hidden?.has("mobileNo")) r.mobile = s.mobileNo;
      if (s?.email && !hidden?.has("email")) r.email = s.email;
      if (s?.year) r.person = { ...r.person, year: s.year, ...(s.section ? { section: s.section } : {}) };
    });
  }));
  return gone;
}

function chunks<T>(list: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}
