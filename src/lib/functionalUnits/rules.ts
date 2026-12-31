// Functional Units - pure rules (no Firestore). The server re-runs them inside its transactions.

import { cleanAttendanceTimings, type AttendanceTimings } from "@/lib/attendance/attendanceTimings";
import { isValidCampusLocation, type CampusLocation } from "@/lib/attendance/geofence";
import type { FunctionalUnit, UnitMembership, UnitPerson, UnitRequestPurpose, UnitRequestStatus } from "@/types/functionalUnit";

export class UnitError extends Error {
  constructor(message: string, public status = 400, public code = "BAD_REQUEST") { super(message); }
}

export const personKeyOf = (p: Pick<UnitPerson, "kind" | "uid" | "recordId">): string => {
  if (p.kind === "STUDENT") return `S_${p.recordId}`;
  if (!p.uid) throw new UnitError("This person has no login yet. Set up their login first.");
  return p.uid;
};

export const memberIdOf = (unitId: string, p: Pick<UnitPerson, "kind" | "collegeId" | "recordId">) =>
  `${unitId}__${p.collegeId}__${p.kind === "STUDENT" ? "S" : p.kind === "SUPPORTING" ? "SS" : "F"}_${p.recordId}`;

/** Where a person of each kind is on record (colleges/{c}/...). */
export const collectionOfKind = (kind: UnitPerson["kind"]) =>
  kind === "STUDENT" ? "students" : kind === "SUPPORTING" ? "supportingStaff" : "facultyMembers";

const NAME_MAX = 80;
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;

export interface UnitBasics { name: string; code: string }

/** Name (required, <= 80) and code (letters / digits, upper-cased, <= 20; blank = from the name's initials). */
export function cleanUnitBasics(raw: { name?: unknown; code?: unknown }): UnitBasics {
  const name = typeof raw.name === "string" ? raw.name.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new UnitError("Enter the unit name.");
  if (name.length > NAME_MAX) throw new UnitError(`The unit name can be at most ${NAME_MAX} characters.`);
  let code = typeof raw.code === "string" ? raw.code.trim().toUpperCase().replace(/\s+/g, "") : "";
  if (!code) code = name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 20) || "UNIT";
  if (!CODE_RE.test(code)) throw new UnitError("The unit code can have only letters, digits, - and _ (up to 20).");
  return { name, code };
}

/** Timings + geo-fence of a top unit. Either may be cleared (null). */
export function cleanUnitSettings(raw: { timings?: unknown; campusLocation?: unknown }): { timings?: AttendanceTimings | null; campusLocation?: CampusLocation | null } {
  const out: { timings?: AttendanceTimings | null; campusLocation?: CampusLocation | null } = {};
  if (raw.timings !== undefined) {
    try { out.timings = raw.timings === null ? null : cleanAttendanceTimings(raw.timings); }
    catch (e) { throw new UnitError(e instanceof Error ? e.message : "Enter valid timings."); }
  }
  if (raw.campusLocation !== undefined) {
    const loc = raw.campusLocation as CampusLocation | null;
    if (loc !== null && (!loc || !isValidCampusLocation(loc))) throw new UnitError("Set the unit's location: a centre with a radius, or a boundary of at least 3 points.");
    out.campusLocation = loc;
  }
  return out;
}

/**
 * Students are only in a campus unit's sub-units; a top unit holds faculty and supporting staff. A COLLEGE unit (Exam
 * Cell, Library ...) and its sub-units take no students.
 */
export function kindAllowed(unit: Pick<FunctionalUnit, "parentId" | "collegeId">, kind: UnitPerson["kind"]): string | null {
  if (kind === "STUDENT" && unit.collegeId) return "A college unit takes faculty and supporting staff only, not students.";
  if (kind === "STUDENT" && !unit.parentId) return "Students can be added to a sub-unit only.";
  return null;
}

/**
 * May this person be requested for `unitId` (member or head)? One unit per person and one waiting request at a time.
 * Already in this unit -> only a member being named its head. Already in the PARENT unit as a member -> may move down
 * into one of its sub-units (on approval they leave the parent). Anywhere else -> remove them there first.
 */
export function requestBlocker(
  current: UnitMembership | null | undefined,
  target: Pick<FunctionalUnit, "id" | "parentId">,
  purpose: UnitRequestPurpose,
  name: string,
): string | null {
  if (current?.pending) return `${name} already has a request waiting for ${current.pending.unitName}.`;
  const a = current?.active;
  if (!a) return null;
  if (a.unitId === target.id) {
    if (purpose === "HEAD" && a.role === "MEMBER") return null;
    return a.role === "HEAD" ? `${name} already heads ${a.unitName}.` : `${name} is already a member of ${a.unitName}.`;
  }
  if (target.parentId && a.unitId === target.parentId && a.role === "MEMBER") return null;
  return a.role === "HEAD"
    ? `${name} heads ${a.unitName}. A person can be in one unit only.`
    : `${name} is a member of ${a.unitName}. Remove them there first; a person can be in one unit only.`;
}

/** The request's first stage: the HOD, or (supporting staff with no HOD) the Principal / VP. */
export const firstStage = (hasHod = true): UnitRequestStatus => (hasHod ? "PENDING_HOD" : "PENDING_PRINCIPAL");

/**
 * After the HOD approves: a student is done, and so is anyone lent to a COLLEGE unit (the Principal already decided the
 * unit itself); faculty and supporting staff for a campus unit go on to the Principal / VP.
 */
export function afterHod(kind: UnitPerson["kind"], collegeUnit = false): UnitRequestStatus {
  return kind === "STUDENT" || collegeUnit ? "APPROVED" : "PENDING_PRINCIPAL";
}

export type Decider = "HOD" | "PRINCIPAL";
export type DecideAction = "APPROVE" | "REJECT";

/** Which stage moves where. The Principal / VP may also decide the HOD stage (a department with no HOD is never stuck). */
export function nextStatus(status: UnitRequestStatus, kind: UnitPerson["kind"], decider: Decider, action: DecideAction, collegeUnit = false): UnitRequestStatus {
  if (status !== "PENDING_HOD" && status !== "PENDING_PRINCIPAL") throw new UnitError("This request has already been decided.", 409, "DECIDED");
  if (status === "PENDING_PRINCIPAL" && decider !== "PRINCIPAL") throw new UnitError("This request is with the Principal / Vice Principal.", 403, "FORBIDDEN");
  if (action === "REJECT") return "REJECTED";
  if (status === "PENDING_HOD") return decider === "PRINCIPAL" && kind !== "STUDENT" ? "APPROVED" : afterHod(kind, collegeUnit);
  return "APPROVED";
}

export function cleanRemarks(raw: unknown, required: boolean): string | undefined {
  const r = typeof raw === "string" ? raw.trim() : "";
  if (required && r.length < 3) throw new UnitError("Enter the reason (at least 3 characters).");
  if (r.length > 300) throw new UnitError("The remarks can be at most 300 characters.");
  return r || undefined;
}

/**
 * Who decides a unit person's leave / permissions (Phase 2): a member -> their unit's head, else (no head yet, or it is
 * themselves) the parent unit's head; a head -> the parent unit's head. null = the college's own routing (HOD).
 */
export function approverFor(
  person: { uid: string; role: "MEMBER" | "HEAD" },
  unit: Pick<FunctionalUnit, "head" | "active"> | null,
  parent: Pick<FunctionalUnit, "head" | "active"> | null,
): FunctionalUnit["head"] {
  const usable = (u: Pick<FunctionalUnit, "head" | "active"> | null) =>
    u && u.active && u.head && u.head.uid !== person.uid ? u.head : null;
  if (person.role === "MEMBER") return usable(unit) ?? usable(parent);
  return usable(parent);
}

/** May this login manage this unit? Its own head, or (for a sub-unit) the parent unit's head. */
export function headsUnit(
  who: { uid: string; collegeId: string },
  unit: Pick<FunctionalUnit, "head" | "parentId">,
  parent: Pick<FunctionalUnit, "head"> | null,
): boolean {
  const is = (h: FunctionalUnit["head"]) => !!h && h.uid === who.uid && h.collegeId === who.collegeId;
  return is(unit.head) || (!!unit.parentId && is(parent?.head ?? null));
}

/**
 * Whose head decides a unit member's leave / permissions (null = nobody in the unit: the college's normal route).
 * A member: their own unit's head, else (a sub-unit with no head yet) the main unit's head. A sub-unit's head: the
 * main unit's head. A main unit's head: nobody (their college's route). Never the person themselves.
 */
export function approverUnitFor(
  person: { uid: string; collegeId: string },
  role: "MEMBER" | "HEAD",
  unit: Pick<FunctionalUnit, "id" | "name" | "head" | "parentId" | "active">,
  parent: Pick<FunctionalUnit, "id" | "name" | "head" | "active"> | null,
): Pick<FunctionalUnit, "id" | "name" | "head"> | null {
  if (!unit.active) return null;
  const usable = (u: Pick<FunctionalUnit, "head" | "active"> | null) =>
    !!u && u.active && !!u.head && !(u.head.uid === person.uid && u.head.collegeId === person.collegeId);
  if (role === "MEMBER" && usable(unit)) return unit;
  if (unit.parentId && usable(parent)) return parent;
  return null;
}
