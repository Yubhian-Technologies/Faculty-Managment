// Office units - server reads: a unit's settings, its head, the leave / permission route of its staff and their
// check-in timings. A unit member is a login whose `department` is the unit's name (lib/attendance/officeUnits.ts).

import type { Firestore } from "firebase-admin/firestore";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { orderHeldRoles } from "@/lib/roles/seatRoles";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES, unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import type { AttendanceTimings } from "@/lib/attendance/attendanceTimings";
import { istDateKey } from "@/lib/attendance/istTime";
import type { UnitRoute } from "@/types/functionalUnit";
import { DEFAULT_OFFICE_APPROVER, officeApproverUnitId, shiftOfPerson, type OfficeUnitConfig } from "./config";
import { coveredUids } from "./cover";

type Db = Firestore;
type UnitUser = { name?: string; role?: string; seatRoles?: string[]; department?: string; isActive?: boolean };

export const officeUnitConfigRef = (db: Db, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("officeUnitConfig");

export async function loadUnitConfigs(db: Db, collegeId: string): Promise<Record<string, OfficeUnitConfig>> {
  const snap = await officeUnitConfigRef(db, collegeId).get();
  return ((snap.data() as { units?: Record<string, OfficeUnitConfig> } | undefined)?.units) ?? {};
}

/** The same, kept 30 s per server instance (read on every check-in). */
const cachedUnitConfigs = (db: Db, collegeId: string) =>
  cachedValue(`officeUnitConfig/${collegeId}`, 30_000, () => loadUnitConfigs(db, collegeId));

const sameUnit = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const configOf = (configs: Record<string, OfficeUnitConfig>, unit: string) =>
  Object.entries(configs).find(([name]) => sameUnit(name, unit))?.[1];

/** The head role of a built-in unit (Library -> LIBRARY), or undefined for the college's own units. */
export const headRoleOfUnit = (unit: string) => COLLEGE_STAFF_UNIT_HEAD_ROLES.find((r) => sameUnit(unitLabelForHeadRole(r), unit));

async function userOf(db: Db, collegeId: string, uid: string): Promise<UnitUser | undefined> {
  return (await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get()).data() as UnitUser | undefined;
}

/** Who heads a unit now: the person chosen in its settings, else whoever holds its head role (Library, Exam Cell ...). */
export async function unitHeadOf(db: Db, collegeId: string, unit: string, configs?: Record<string, OfficeUnitConfig>): Promise<{ uid: string; name: string } | null> {
  const cfg = configOf(configs ?? (await loadUnitConfigs(db, collegeId)), unit);
  if (cfg?.headUid) {
    const u = await userOf(db, collegeId, cfg.headUid);
    if (u && u.isActive !== false) return { uid: cfg.headUid, name: u.name ?? cfg.headName ?? "Unit Head" };
  }
  const role = headRoleOfUnit(unit);
  // College Office is a whole team, not one head.
  if (!role || role === "COLLEGE_OFFICE") return null;
  const [holder] = await findUsersByRoles(db, collegeId, [role]);
  return holder ? { uid: holder.id, name: String(holder.get("name") ?? "Unit Head") } : null;
}

/**
 * The route of an office-unit staff member's next leave / permission request, or null = the college's leave routing as
 * before. Null too when nobody could decide it (no head, or the requester is the head / is College Office themselves).
 */
export async function resolveOfficeRoute(db: Db, collegeId: string, uid: string): Promise<UnitRoute | null> {
  if (!uid) return null;
  const u = await userOf(db, collegeId, uid);
  if (!u || u.role !== "COLLEGE_STAFF" || !u.department) return null;
  const unit = u.department.trim();
  const configs = await loadUnitConfigs(db, collegeId);
  const approver = configOf(configs, unit)?.approver ?? DEFAULT_OFFICE_APPROVER;
  if (approver === "PRINCIPAL") return null;
  if (approver === "COLLEGE_OFFICE" && orderHeldRoles(u.role, u.seatRoles ?? []).includes("COLLEGE_OFFICE")) return null;
  if (approver === "COLLEGE_OFFICE") return routeTo(collegeId, unit, approver, null);
  if (approver === "PERSON") {
    // The head picks the approver, so the head's own request never goes to that staff member: the college's routing.
    if ((await unitHeadOf(db, collegeId, unit, configs))?.uid === uid) return null;
    const chosenUid = configOf(configs, unit)?.approverUid;
    const chosen = chosenUid && chosenUid !== uid ? await userOf(db, collegeId, chosenUid) : undefined;
    if (chosenUid && chosen && chosen.isActive !== false) return routeTo(collegeId, unit, "PERSON", { uid: chosenUid, name: chosen.name ?? "Leave Approver" });
  }
  // Unit Head, and a chosen person's own request (or one who has left): the head decides.
  const head = await unitHeadOf(db, collegeId, unit, configs);
  return head && head.uid !== uid ? routeTo(collegeId, unit, "UNIT_HEAD", head) : null;
}

const routeTo = (collegeId: string, unit: string, office: NonNullable<UnitRoute["office"]>, head: { uid: string; name: string } | null): UnitRoute => ({
  office,
  locationId: "", unitId: officeApproverUnitId(unit), unitName: unit,
  approverUnitId: officeApproverUnitId(unit), approverUnitName: unit,
  headUid: head?.uid ?? "", headCollegeId: collegeId, headName: head?.name ?? "College Office",
});

/**
 * Who decides an office-unit staff member's missed check-in / check-out days: the unit's head, whoever the unit sends
 * its leave to. `principal` = nobody in a built-in unit can (no head, no role holder, or only themselves).
 * Neither = the College Office, as for any college-defined unit.
 */
export async function officeAttendanceRoute(db: Db, collegeId: string, uid: string): Promise<{ route: UnitRoute | null; principal?: boolean }> {
  const u = await userOf(db, collegeId, uid);
  if (!u || u.role !== "COLLEGE_STAFF" || !u.department) return { route: null };
  const unit = u.department.trim();
  const head = await unitHeadOf(db, collegeId, unit);
  if (head && head.uid !== uid) return { route: routeTo(collegeId, unit, "UNIT_HEAD", head) };
  const role = headRoleOfUnit(unit);
  if (!role || role === "COLLEGE_OFFICE") return { route: null };
  const holders = await findUsersByRoles(db, collegeId, [role]);
  return { route: null, principal: !holders.some((h) => h.id !== uid) };
}

/** A login's own unit work, by the unit settings and the roles it holds - never what it covers for someone on leave. */
async function ownOfficeUnits(db: Db, collegeId: string, uid: string, configs: Record<string, OfficeUnitConfig>): Promise<{ all: string[]; headed: string[] }> {
  const me = await userOf(db, collegeId, uid);
  if (!me || me.isActive === false) return { all: [], headed: [] };
  const held = orderHeldRoles(me.role ?? "", me.seatRoles ?? []);
  const builtIn = COLLEGE_STAFF_UNIT_HEAD_ROLES.filter((r) => r !== "COLLEGE_OFFICE" && held.includes(r)).map((r) => unitLabelForHeadRole(r)!);
  const names = new Set([...Object.keys(configs), ...builtIn]);
  const all: string[] = [];
  const headed: string[] = [];
  for (const unit of names) {
    const cfg = configOf(configs, unit);
    const isHead = cfg?.headUid ? cfg.headUid === uid : builtIn.some((b) => sameUnit(b, unit));
    if (isHead) headed.push(unit);
    const approver = cfg?.approver ?? DEFAULT_OFFICE_APPROVER;
    if ((approver === "UNIT_HEAD" && isHead) || (approver === "PERSON" && (isHead || cfg?.approverUid === uid)) || (approver === "COLLEGE_OFFICE" && held.includes("COLLEGE_OFFICE"))) all.push(unit);
  }
  return { all, headed };
}

/**
 * The unit names whose requests this login decides now (live: a head or approver change applies at once), with the work
 * of anyone on leave whom it covers (cover.ts). `standingInFor` = the absent heads. `own` = without any cover, for
 * questions about the person themselves (where their own leave goes).
 */
export async function decidingOfficeUnits(db: Db, collegeId: string, uid: string, opts?: { own?: boolean }): Promise<{ all: string[]; headed: string[]; standingInFor?: string[] }> {
  const configs = await loadUnitConfigs(db, collegeId);
  const mine = await ownOfficeUnits(db, collegeId, uid, configs);
  if (opts?.own) return mine;
  const covered = await coveredUids(db, collegeId, uid);
  if (covered.length === 0) return mine;
  const theirs = await Promise.all(covered.map(async (other) => ({ uid: other, ...(await ownOfficeUnits(db, collegeId, other, configs)) })));
  const standingInFor = theirs.filter((t) => t.headed.length > 0).map((t) => t.uid);
  return {
    all: Array.from(new Set([...mine.all, ...theirs.flatMap((t) => t.all)])),
    headed: Array.from(new Set([...mine.headed, ...theirs.flatMap((t) => t.headed)])),
    ...(standingInFor.length ? { standingInFor } : {}),
  };
}

/**
 * The staff of every unit this login heads (or stands in as head of), without themselves and without the absent head:
 * nobody manages their own boss's balances or attendance. Empty for anyone who heads none.
 */
export async function unitHeadStaff(db: Db, collegeId: string, uid: string): Promise<{ uid: string; name: string; designation: string; employeeId: string; unit: string }[]> {
  const { headed, standingInFor } = await decidingOfficeUnits(db, collegeId, uid);
  const lists = await Promise.all(headed.map(async (unit) => (await unitMembers(db, collegeId, unit)).map((m) => ({ ...m, unit }))));
  return lists.flat().filter((m) => m.uid !== uid && !standingInFor?.includes(m.uid));
}

/** The shift timings of a login on a date (default today), or null = the college's. No extra read while no unit has shifts. */
export async function officeUnitTimings(db: Db, collegeId: string, uid: string, dateKey: string = istDateKey()): Promise<AttendanceTimings | null> {
  if (!uid) return null;
  const configs = await cachedUnitConfigs(db, collegeId);
  if (!Object.values(configs).some((c) => c.shifts?.length)) return null;
  const u = await userOf(db, collegeId, uid);
  if (u?.role !== "COLLEGE_STAFF" || !u.department) return null;
  const shift = shiftOfPerson(configOf(configs, u.department), uid, dateKey);
  return shift ? { startTime: shift.startTime, graceMinutes: shift.graceMinutes, endTime: shift.endTime } : null;
}

/** The staff logins of a unit (who can head it or be put on a shift). */
export async function unitMembers(db: Db, collegeId: string, unit: string): Promise<{ uid: string; name: string; designation: string; employeeId: string }[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("users").where("department", "==", unit).get();
  return snap.docs
    .filter((d) => d.get("role") === "COLLEGE_STAFF" && d.get("isActive") !== false)
    .map((d) => ({ uid: d.id, name: String(d.get("name") ?? ""), designation: String(d.get("designation") ?? ""), employeeId: String(d.get("employeeId") ?? "") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
