// Functional Units - Firestore side. Every change is ONE transaction (unit + request + per-person lookup + member
// docs), re-checking the pure rules of ./rules.ts inside it. Access is decided here from the unit document (who heads
// it) and the caller's own college roles - never from a session field the unit knows nothing about.

import { compareRollNumbers } from "@/lib/students/listOrder";
import { clearUnitSettingsCache } from "./attendanceSettings";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { isReadOnlyFacultyStatus } from "@/lib/auth/readOnlyAccess";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { departmentHasHod, collegeOfficeUnits } from "@/lib/attendance/officeUnitsServer";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { ownershipOf } from "@/lib/studentPermissions/directory";
import { hodOwnsItem, loadYearRules, yearOwnerOf } from "@/lib/departments/yearOwnership";
import { locationColleges, type DeskCollege } from "@/lib/visitorPasses/server";
import { batchNotify, getDepartmentHeadUids, notify, notifyRole } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import type { StudentRecord } from "@/types";
import type {
  FunctionalUnit, UnitHead, UnitMember, UnitMemberRequest, UnitMembership, UnitPerson, UnitRequestPurpose, UnitRequestStep,
} from "@/types/functionalUnit";
import {
  UnitError, collectionOfKind, cleanRemarks, cleanUnitBasics, cleanUnitSettings, firstStage, headsUnit, kindAllowed, memberIdOf, nextStatus,
  personKeyOf, requestBlocker, type DecideAction, type Decider,
} from "./rules";

type Db = Firestore;

// ---------- references ----------

const loc = (db: Db, l: string) => db.collection("locations").doc(l);
export const unitsCol = (db: Db, l: string) => loc(db, l).collection("functionalUnits");
export const membersCol = (db: Db, l: string) => loc(db, l).collection("functionalUnitMembers");
const college = (db: Db, c: string) => db.collection("colleges").doc(c);
export const requestsCol = (db: Db, c: string) => college(db, c).collection("unitMemberRequests");
export const membershipRef = (db: Db, c: string, personKey: string) => college(db, c).collection("functionalUnitOf").doc(personKey);

// ---------- who is acting ----------

/** The location Administration, or a college login (a unit head, an HOD, a Principal / VP). */
export type Actor =
  | { kind: "ADMIN"; uid: string; name: string; locationId: string }
  | { kind: "STAFF"; uid: string; name: string; collegeId: string; locationId: string; roles: string[] };

const isLeader = (roles: readonly string[]) => roles.some((r) => r === "PRINCIPAL" || r === "VICE_PRINCIPAL");

const collegeLocationCache = new Map<string, { at: number; v: string }>();
/** A college's location id (5 minutes). A college login's session does not reliably carry it. */
export async function locationOfCollege(db: Db, collegeId: string): Promise<string> {
  const hit = collegeLocationCache.get(collegeId);
  if (hit && Date.now() - hit.at < 300_000) return hit.v;
  const v = ((await college(db, collegeId).get()).data() as { locationId?: string } | undefined)?.locationId ?? "";
  collegeLocationCache.set(collegeId, { at: Date.now(), v });
  return v;
}

export async function staffActor(db: Db, s: { uid: string; role: string; realRole?: string; roles?: string[]; collegeId?: string }): Promise<Actor> {
  if (!s.collegeId) throw new Error("NO_COLLEGE_CONTEXT");
  const [u, locationId] = await Promise.all([
    college(db, s.collegeId).collection("users").doc(s.uid).get(),
    locationOfCollege(db, s.collegeId),
  ]);
  if (!locationId) throw new UnitError("Your college is not linked to a campus.", 403, "FORBIDDEN");
  const roles = [...new Set([s.role, s.realRole, ...(s.roles ?? [])].filter((r): r is string => !!r))];
  return { kind: "STAFF", uid: s.uid, name: (u.data() as { name?: string } | undefined)?.name ?? "", collegeId: s.collegeId, locationId, roles };
}

export async function adminActor(db: Db, s: { uid: string; locationId: string }): Promise<Actor> {
  const u = await loc(db, s.locationId).collection("locationUsers").doc(s.uid).get();
  return { kind: "ADMIN", uid: s.uid, name: (u.data() as { name?: string } | undefined)?.name ?? "", locationId: s.locationId };
}

// ---------- reading units ----------

const asUnit = (d: FirebaseFirestore.DocumentSnapshot): FunctionalUnit => ({ ...(d.data() as Omit<FunctionalUnit, "id">), id: d.id });

export async function getUnit(db: Db, l: string, unitId: string, tx?: Transaction): Promise<FunctionalUnit> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(unitId)) throw new UnitError("Unit not found. It may have been deleted.", 404, "NOT_FOUND");
  const ref = unitsCol(db, l).doc(unitId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists) throw new UnitError("Unit not found. It may have been deleted.", 404, "NOT_FOUND");
  return asUnit(snap);
}

/** May this actor manage (members, sub-units) of this unit? Administration: every unit; a head: their unit and its sub-units. */
function canManage(actor: Actor, unit: FunctionalUnit, parent: FunctionalUnit | null): boolean {
  if (actor.kind === "ADMIN") return actor.locationId === unit.locationId;
  return actor.locationId === unit.locationId && headsUnit(actor, unit, parent);
}

export function mustManage(actor: Actor, unit: FunctionalUnit, parent: FunctionalUnit | null) {
  if (!canManage(actor, unit, parent)) throw new UnitError("You do not have access to this unit.", 403, "FORBIDDEN");
}

/** The units an actor sees: every unit for Administration; for a head, the units they head and those units' sub-units. */
export async function listUnits(db: Db, actor: Actor): Promise<FunctionalUnit[]> {
  const all = (await unitsCol(db, actor.locationId).get()).docs.map(asUnit);
  if (actor.kind === "ADMIN") return sortUnits(all);
  const mine = new Set(all.filter((u) => u.head?.uid === actor.uid && u.head.collegeId === actor.collegeId).map((u) => u.id));
  return sortUnits(all.filter((u) => mine.has(u.id) || (u.parentId && mine.has(u.parentId))));
}

const sortUnits = (units: FunctionalUnit[]) => {
  const byId = new Map(units.map((u) => [u.id, u]));
  const key = (u: FunctionalUnit) => `${(u.parentId ? byId.get(u.parentId)?.name ?? "" : u.name).toLowerCase()}|${u.parentId ? 1 : 0}|${u.name.toLowerCase()}`;
  return [...units].sort((a, b) => key(a).localeCompare(key(b)));
};

export interface UnitView {
  unit: FunctionalUnit;
  parent: FunctionalUnit | null;
  subUnits: FunctionalUnit[];
  members: UnitMember[];
  requests: UnitMemberRequest[];
  canManage: boolean;
  /** Administration edits a top unit's timings / geo-fence and its head; a sub-unit's head is named by the parent's head. */
  canEditSettings: boolean;
  canNameHead: boolean;
}

export async function unitView(db: Db, actor: Actor, unitId: string): Promise<UnitView> {
  const unit = await getUnit(db, actor.locationId, unitId);
  const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId).catch(() => null) : null;
  mustManage(actor, unit, parent);
  const colleges = await locationColleges(db, actor.locationId);
  const [subs, allMembers, requests] = await Promise.all([
    unit.parentId ? Promise.resolve([]) : unitsCol(db, actor.locationId).where("parentId", "==", unit.id).get().then((s) => s.docs.map(asUnit)),
    membersCol(db, actor.locationId).where("unitId", "==", unit.id).get().then((s) => s.docs.map((d) => ({ ...(d.data() as Omit<UnitMember, "id">), id: d.id })).filter((m) => m.active)),
    Promise.all(colleges.map((c) => requestsCol(db, c.id).where("unitId", "==", unit.id).where("status", "in", ["PENDING_HOD", "PENDING_PRINCIPAL"]).get())).then((snaps) =>
      snaps.flatMap((s) => s.docs.map((d) => ({ ...(d.data() as Omit<UnitMemberRequest, "id">), id: d.id })))
    ),
  ]);
  const members = await onRecord(db, allMembers);
  members.sort((a, b) => (a.person.kind === "STUDENT" && b.person.kind === "STUDENT" && compareRollNumbers(a.person.rollNumber, b.person.rollNumber))
    || KIND_ORDER[a.person.kind] - KIND_ORDER[b.person.kind] || a.person.name.localeCompare(b.person.name));
  return {
    unit, parent, subUnits: sortUnits(subs), members, requests, canManage: true,
    canEditSettings: actor.kind === "ADMIN" && !unit.parentId,
    canNameHead: unit.parentId ? actor.kind === "ADMIN" || headsUnit(actor as { uid: string; collegeId: string }, { head: parent?.head ?? null, parentId: null }, null) : actor.kind === "ADMIN",
  };
}

const KIND_ORDER = { FACULTY: 0, SUPPORTING: 1, STUDENT: 2 } as const;

/** Without the members whose record is gone (deleted, waiting out its 30 days): their membership ends at the purge. */
async function onRecord(db: Db, members: UnitMember[]): Promise<UnitMember[]> {
  if (members.length === 0) return members;
  const docs = await db.getAll(...members.map((m) =>
    college(db, m.person.collegeId).collection(collectionOfKind(m.person.kind)).doc(m.person.recordId)));
  return members.filter((_, i) => docs[i].exists);
}

// ---------- creating / editing units ----------

export async function createUnit(db: Db, actor: Actor, raw: { name?: unknown; code?: unknown; parentId?: unknown }): Promise<FunctionalUnit> {
  const basics = cleanUnitBasics(raw);
  const parentId = typeof raw.parentId === "string" && raw.parentId ? raw.parentId : null;
  let parent: FunctionalUnit | null = null;
  if (parentId) {
    parent = await getUnit(db, actor.locationId, parentId);
    if (parent.parentId) throw new UnitError("A sub-unit can't have sub-units of its own.");
    if (!parent.active) throw new UnitError("This unit is closed.", 409, "CLOSED");
    mustManage(actor, parent, null);
  } else if (actor.kind !== "ADMIN") {
    throw new UnitError("Only the campus Administration creates units.", 403, "FORBIDDEN");
  }
  const ref = unitsCol(db, actor.locationId).doc();
  const now = new Date();
  const unit: Omit<FunctionalUnit, "id"> = {
    locationId: actor.locationId, ...basics, parentId, ...(parent ? { parentName: parent.name } : {}),
    head: null, pendingHead: null, active: true, createdAt: now, createdBy: { uid: actor.uid, name: actor.name }, updatedAt: now, version: 1,
  };
  await db.runTransaction(async (tx) => {
    const same = await tx.get(unitsCol(db, actor.locationId).where("code", "==", basics.code));
    if (same.docs.some((d) => (d.data() as FunctionalUnit).active)) throw new UnitError(`The code ${basics.code} is already used by another unit.`, 409, "CODE_TAKEN");
    tx.set(ref, unit);
  });
  await auditAll(db, actor, "FUNCTIONAL_UNIT_CREATED", ref.id, { name: basics.name, code: basics.code, parentId });
  return { ...unit, id: ref.id };
}

export async function updateUnit(
  db: Db, actor: Actor, unitId: string,
  raw: { name?: unknown; code?: unknown; timings?: unknown; campusLocation?: unknown; active?: unknown; expectedVersion?: unknown },
): Promise<FunctionalUnit> {
  const out = await db.runTransaction(async (tx) => {
    const unit = await getUnit(db, actor.locationId, unitId, tx);
    const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx) : null;
    mustManage(actor, unit, parent);
    if (raw.expectedVersion !== undefined && Number(raw.expectedVersion) !== unit.version) {
      throw new UnitError("Someone else changed this unit. Reload and try again.", 409, "STALE");
    }
    const patch: Partial<FunctionalUnit> = {};
    if (raw.name !== undefined || raw.code !== undefined) {
      const b = cleanUnitBasics({ name: raw.name ?? unit.name, code: raw.code ?? unit.code });
      if (b.code !== unit.code) {
        const same = await tx.get(unitsCol(db, actor.locationId).where("code", "==", b.code));
        if (same.docs.some((d) => d.id !== unit.id && (d.data() as FunctionalUnit).active)) throw new UnitError(`The code ${b.code} is already used by another unit.`, 409, "CODE_TAKEN");
      }
      Object.assign(patch, b);
    }
    if (raw.timings !== undefined || raw.campusLocation !== undefined) {
      if (actor.kind !== "ADMIN" || unit.parentId) throw new UnitError("The campus Administration sets a unit's timings and location; a sub-unit works to its unit's.", 403, "FORBIDDEN");
      Object.assign(patch, cleanUnitSettings(raw));
    }
    if (raw.active !== undefined) {
      const active = raw.active === true;
      if (!active && unit.active) {
        if (!unit.parentId && actor.kind !== "ADMIN") throw new UnitError("Only the campus Administration closes a unit.", 403, "FORBIDDEN");
        const [members, subs] = await Promise.all([
          tx.get(membersCol(db, actor.locationId).where("unitId", "==", unit.id)),
          unit.parentId ? Promise.resolve(null) : tx.get(unitsCol(db, actor.locationId).where("parentId", "==", unit.id)),
        ]);
        if (members.docs.some((d) => (d.data() as UnitMember).active)) throw new UnitError("Remove the unit's members before closing it.", 409, "HAS_MEMBERS");
        if (subs?.docs.some((d) => (d.data() as FunctionalUnit).active)) throw new UnitError("Close the unit's sub-units before closing it.", 409, "HAS_SUB_UNITS");
        if (unit.head || unit.pendingHead) throw new UnitError("Remove the unit's head (or the head waiting for approval) before closing it.", 409, "HAS_HEAD");
      }
      if (active && !unit.active && parent && !parent.active) throw new UnitError("Reopen the parent unit first.", 409, "CLOSED");
      patch.active = active;
    }
    if (Object.keys(patch).length === 0) return unit;
    const next = { ...unit, ...patch, updatedAt: new Date(), version: unit.version + 1 };
    tx.update(unitsCol(db, actor.locationId).doc(unit.id), { ...patch, updatedAt: next.updatedAt, version: next.version });
    return next;
  });
  // This instance reads the new timings / place at once (others within 60 s - lib/functionalUnits/attendanceSettings.ts).
  clearUnitSettingsCache();
  await auditAll(db, actor, "FUNCTIONAL_UNIT_UPDATED", unitId, { fields: Object.keys(raw).filter((k) => k !== "expectedVersion") });
  return out;
}

// ---------- finding people (any college of the location) ----------

export interface PersonHit extends UnitPerson { exited?: boolean; status?: string }

const MAX_HITS = 15;

export interface PeopleFilter { kind?: unknown; q?: unknown; collegeId?: unknown; department?: unknown; year?: unknown; section?: unknown }

/**
 * The picker's filter choices: the campus colleges and each one's active departments. For supporting staff also the
 * office units (Library, the college's own such as a lab) and any other unit name their records carry.
 */
export async function peopleOptions(db: Db, actor: Actor, kind?: unknown): Promise<{ colleges: { id: string; name: string; departments: string[] }[] }> {
  const colleges = await locationColleges(db, actor.locationId);
  const perCollege = await Promise.all(colleges.map(async (c) => {
    const depts = (await college(db, c.id).collection("departments").get()).docs
      .map((d) => d.data() as { name?: string; isActive?: boolean })
      .filter((d) => d.isActive !== false && d.name)
      .map((d) => d.name!);
    if (kind !== "SUPPORTING") return depts;
    const [units, staff] = await Promise.all([
      collegeOfficeUnits(db, c.id),
      college(db, c.id).collection("supportingStaff").select("department").get(),
    ]);
    return [...depts, ...allOfficeUnits(units), ...staff.docs.map((d) => String((d.data() as { department?: string }).department ?? "").trim()).filter(Boolean)];
  }));
  return {
    colleges: colleges.map((c, i) => ({ id: c.id, name: c.name, departments: [...new Set(perCollege[i])].sort((a, b) => a.localeCompare(b)) })),
  };
}

const MAX_LISTED = 300;
const MAX_STUDENTS_READ = 1500;
const MAX_SUPPORTING_READ = 1000;

export interface PeopleFound { people: PersonHit[]; /** More people match than are listed: search by name or ID. */ truncated: boolean }

/**
 * Faculty / supporting staff / students of the campus colleges. With a college + department: everyone of that department (a student also
 * by year / section), narrowed by the typed text anywhere in the name or ID. Without: the typed name prefix / ID across
 * the colleges (or the one college picked).
 */
export async function searchPeople(db: Db, actor: Actor, raw: PeopleFilter): Promise<PersonHit[]> {
  return (await searchPeopleListed(db, actor, raw)).people;
}

export async function searchPeopleListed(db: Db, actor: Actor, raw: PeopleFilter): Promise<PeopleFound> {
  const kind = raw.kind === "STUDENT" ? "STUDENT" : raw.kind === "SUPPORTING" ? "SUPPORTING" : "FACULTY";
  const q = typeof raw.q === "string" ? raw.q.trim() : "";
  const all = await locationColleges(db, actor.locationId);
  const collegeId = typeof raw.collegeId === "string" && raw.collegeId ? raw.collegeId : "";
  const colleges = collegeId ? all.filter((c) => c.id === collegeId) : all;
  if (collegeId && colleges.length === 0) throw new UnitError("This college is not on this campus.", 403, "FORBIDDEN");
  const department = typeof raw.department === "string" ? raw.department.trim() : "";
  // Supporting staff are few per college and their names may carry a title: read and match anywhere in the name / ID.
  if (kind === "SUPPORTING") {
    const listing = !!department && colleges.length === 1;
    if (!listing && q.length < 2) return { people: [], truncated: false };
    const listed = await Promise.all(colleges.map((c) => supportingOf(db, c, listing ? department : "")));
    const needle = q.toLowerCase();
    const matching = listed.flatMap((l) => l.people)
      .filter((p) => !(listing && p.exited))
      .filter((p) => !needle || [p.name, p.employeeId].some((v) => v?.toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const max = listing ? MAX_LISTED : MAX_HITS * 2;
    return { people: matching.slice(0, max), truncated: listed.some((l) => l.more) || matching.length > max };
  }
  if (department && colleges.length === 1) {
    const year = Number(raw.year) || 0;
    const section = typeof raw.section === "string" ? raw.section.trim().toUpperCase() : "";
    const listed = kind === "FACULTY"
      ? await facultyOfDepartment(db, colleges[0], department)
      : await studentsOfDepartment(db, colleges[0], department, year, section);
    const people = [...listed.people];
    // A department too long to read whole: the typed name / ID is also looked up directly, then held to the same filters.
    if (listed.more && q.length >= 2) {
      const have = new Set(people.map((p) => p.recordId));
      const found = kind === "FACULTY"
        ? (await facultyHits(db, colleges[0], q)).filter((p) => !p.exited && p.department === department)
        : await studentsFoundIn(db, colleges[0], q, department, year, section);
      people.push(...found.filter((p) => !have.has(p.recordId)));
    }
    const needle = q.toLowerCase();
    const matching = people
      .filter((p) => !needle || [p.name, p.employeeId, p.rollNumber].some((v) => v?.toLowerCase().includes(needle)))
      .sort((a, b) => (a.kind === "STUDENT" ? compareRollNumbers(a.rollNumber, b.rollNumber) : a.name.localeCompare(b.name)));
    return { people: matching.slice(0, MAX_LISTED), truncated: listed.more || matching.length > MAX_LISTED };
  }
  if (q.length < 2) return { people: [], truncated: false };
  const perCollege = await Promise.all(colleges.map((c) => (kind === "FACULTY" ? facultyHits(db, c, q) : studentHits(db, c, q))));
  const all2 = perCollege.flat();
  return { people: all2.slice(0, MAX_HITS * 2), truncated: all2.length > MAX_HITS * 2 };
}

interface Listed { people: PersonHit[]; more: boolean }

async function facultyOfDepartment(db: Db, c: DeskCollege, department: string): Promise<Listed> {
  const snap = await college(db, c.id).collection("facultyMembers").where("department", "==", department).limit(MAX_LISTED + 1).get();
  const people = snap.docs.slice(0, MAX_LISTED).map((d) => facultyPerson(c, d.id, d.data() as FacultyDoc)).filter((p) => !p.exited);
  return { people, more: snap.docs.length > MAX_LISTED };
}

/** A Regular student of this department (or branch), year and section. */
function studentMatches(s: StudentRecord, department: string, year: number, section: string): boolean {
  if ((s.status ?? "REGULAR") !== "REGULAR") return false;
  if (s.department !== department && s.secondaryDepartment !== department) return false;
  if (year && s.year !== year) return false;
  return !section || (s.section ?? "").toUpperCase() === section;
}

/** By Regd. No, or by the start of the name. */
async function studentsFoundIn(db: Db, c: DeskCollege, q: string, department: string, year: number, section: string): Promise<PersonHit[]> {
  const col = college(db, c.id).collection("students");
  const title = q.toLowerCase().replace(/(^|[\s.])([a-z])/g, (_m, p: string, ch: string) => p + ch.toUpperCase());
  const spellings = [...new Set([q, title, q.toUpperCase()])];
  const snaps = await Promise.all([
    col.where("rollNumberUpper", "==", q.toUpperCase()).limit(3).get(),
    ...spellings.map((n) => col.where("name", ">=", n).where("name", "<=", `${n}\uf8ff`).limit(MAX_LISTED).get()),
  ]);
  const byId = new Map(snaps.flatMap((s) => s.docs).map((d) => [d.id, d.data() as StudentRecord & { uid?: string }]));
  return [...byId].filter(([, s]) => studentMatches(s, department, year, section)).map(([id, s]) => studentPerson(c, id, s));
}

async function studentsOfDepartment(db: Db, c: DeskCollege, department: string, year: number, section: string): Promise<Listed> {
  const col = college(db, c.id).collection("students");
  // A 1st-year student of a shared year is filed under Basic Science with their branch as `secondaryDepartment`.
  const byField = (field: string) => {
    let q = col.where(field, "==", department);
    if (year) q = q.where("year", "==", year);
    return q.limit(MAX_STUDENTS_READ + 1).get();
  };
  const [own, core] = await Promise.all([byField("department"), byField("secondaryDepartment")]);
  const seen = new Set<string>();
  const out: PersonHit[] = [];
  for (const d of [...own.docs.slice(0, MAX_STUDENTS_READ), ...core.docs.slice(0, MAX_STUDENTS_READ)]) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const s = d.data() as StudentRecord & { uid?: string };
    if (!studentMatches(s, department, year, section)) continue;
    out.push(studentPerson(c, d.id, s));
  }
  return { people: out, more: own.docs.length > MAX_STUDENTS_READ || core.docs.length > MAX_STUDENTS_READ };
}

async function facultyHits(db: Db, c: DeskCollege, q: string): Promise<PersonHit[]> {
  const col = college(db, c.id).collection("facultyMembers");
  const name = q.replace(/\s+/g, " ");
  // Names are stored as typed by the office (often ALL CAPS, sometimes Title Case): try each spelling of the prefix.
  const title = name.toLowerCase().replace(/(^|[\s.])([a-z])/g, (_m, p: string, ch: string) => p + ch.toUpperCase());
  const spellings = [...new Set([name, name.charAt(0).toUpperCase() + name.slice(1), title, name.toUpperCase()])];
  const ids = [...new Set([q, q.toUpperCase()])];
  const snaps = await Promise.all([
    ...ids.map((id) => col.where("employeeId", "==", id).limit(3).get()),
    // `legalName` (Full Name as per SSC) is the faculty name, stored UPPER CASE; `name` is an older field some records still carry.
    ...["legalName", "name"].flatMap((field) => spellings.map((n) => col.where(field, ">=", n).where(field, "<=", `${n}\uf8ff`).limit(MAX_HITS).get())),
  ]);
  const seen = new Set<string>();
  const out: PersonHit[] = [];
  for (const d of snaps.flatMap((s) => s.docs)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    out.push(facultyPerson(c, d.id, d.data() as FacultyDoc));
  }
  return out;
}

async function studentHits(db: Db, c: DeskCollege, q: string): Promise<PersonHit[]> {
  const snap = await college(db, c.id).collection("students").where("rollNumberUpper", "==", q.toUpperCase()).limit(3).get();
  return snap.docs.map((d) => studentPerson(c, d.id, d.data() as StudentRecord & { uid?: string; rollNumberUpper?: string }));
}

interface FacultyDoc { legalName?: string; honorific?: string; name?: string; department?: string; employeeId?: string; userUid?: string; status?: string }

function facultyPerson(c: DeskCollege, id: string, f: FacultyDoc): PersonHit {
  return {
    kind: "FACULTY", collegeId: c.id, collegeName: c.name, recordId: id, ...(f.userUid ? { uid: f.userUid } : {}),
    name: facultyDisplayName(f) || f.name || "", department: f.department ?? "", ...(f.employeeId ? { employeeId: f.employeeId } : {}),
    status: f.status ?? "", ...(isReadOnlyFacultyStatus(f.status) ? { exited: true } : {}),
  };
}

interface SupportingDoc { legalName?: string; nameAsPerPan?: string; department?: string; employeeId?: string; userUid?: string; status?: string; staffGroup?: string; staffCategory?: string }

function supportingPerson(c: DeskCollege, id: string, s: SupportingDoc): PersonHit {
  return {
    kind: "SUPPORTING", collegeId: c.id, collegeName: c.name, recordId: id, ...(s.userUid ? { uid: s.userUid } : {}),
    name: supportingStaffDisplayName(s) || "", department: s.department ?? "", ...(s.employeeId ? { employeeId: s.employeeId } : {}),
    status: s.status ?? "", ...(isReadOnlyFacultyStatus(s.status) ? { exited: true } : {}),
  };
}

async function supportingOf(db: Db, c: DeskCollege, department: string): Promise<Listed> {
  const col = college(db, c.id).collection("supportingStaff");
  const snap = await (department ? col.where("department", "==", department) : col).limit(MAX_SUPPORTING_READ + 1).get();
  return { people: snap.docs.slice(0, MAX_SUPPORTING_READ).map((d) => supportingPerson(c, d.id, d.data() as SupportingDoc)), more: snap.docs.length > MAX_SUPPORTING_READ };
}

function studentPerson(c: DeskCollege, id: string, s: StudentRecord & { uid?: string }): PersonHit {
  return {
    kind: "STUDENT", collegeId: c.id, collegeName: c.name, recordId: id, ...(s.uid ? { uid: s.uid } : {}),
    name: s.name ?? "", department: s.department ?? "", ...(s.rollNumber ? { rollNumber: s.rollNumber } : {}),
    ...(s.year ? { year: s.year } : {}), ...(s.section ? { section: s.section } : {}), status: s.status ?? "REGULAR",
  };
}

/** The person as stored now (never what the browser sent), checked: active faculty / supporting staff with a login, a Regular student. */
async function loadPerson(db: Db, locationId: string, raw: { kind?: unknown; collegeId?: unknown; recordId?: unknown }) {
  const kind = raw.kind === "STUDENT" ? "STUDENT" : raw.kind === "FACULTY" ? "FACULTY" : raw.kind === "SUPPORTING" ? "SUPPORTING" : null;
  const collegeId = typeof raw.collegeId === "string" ? raw.collegeId : "";
  const recordId = typeof raw.recordId === "string" ? raw.recordId : "";
  if (!kind || !collegeId || !/^[A-Za-z0-9_-]{1,128}$/.test(recordId)) throw new UnitError("Select the person.");
  const c = (await locationColleges(db, locationId)).find((x) => x.id === collegeId);
  if (!c) throw new UnitError("This person's college is not on this campus.", 403, "FORBIDDEN");
  if (kind === "FACULTY") {
    const d = await college(db, collegeId).collection("facultyMembers").doc(recordId).get();
    if (!d.exists) throw new UnitError("Faculty member not found. They may have been deleted.", 404, "NOT_FOUND");
    const p = facultyPerson(c, d.id, d.data() as FacultyDoc);
    if (p.exited) throw new UnitError(`${p.name} is resigned or retired and can't be added.`, 409, "EXITED");
    if (!p.uid) throw new UnitError(`${p.name} has no login yet. Set up their login first.`, 409, "NO_LOGIN");
    if (!p.department) throw new UnitError(`${p.name} has no department, so no HOD can approve this.`, 409, "NO_DEPARTMENT");
    const { exited: _e, status: _s, ...person } = p;
    void _e; void _s;
    return { person: person as UnitPerson, hodDepartment: p.department, studentScope: undefined };
  }
  if (kind === "SUPPORTING") {
    const d = await college(db, collegeId).collection("supportingStaff").doc(recordId).get();
    if (!d.exists) throw new UnitError("Supporting Staff member not found. They may have been deleted.", 404, "NOT_FOUND");
    const rec = d.data() as SupportingDoc;
    const p = supportingPerson(c, d.id, rec);
    if (p.exited) throw new UnitError(`${p.name} is resigned or retired and can't be added.`, 409, "EXITED");
    if (!p.uid) throw new UnitError(`${p.name} has no login yet. Set up their login first.`, 409, "NO_LOGIN");
    // Whoever owns the record approves: Department staff -> their HOD (then the Principal / VP); College and Admin
    // staff (and anyone not in an academic department) -> the Principal / VP only.
    const hodDepartment = staffGroupOf(rec) === "DEPT" && (await departmentHasHod(db, collegeId, p.department)) ? p.department : "";
    const { exited: _e, status: _s, ...person } = p;
    void _e; void _s;
    return { person: person as UnitPerson, hodDepartment, studentScope: undefined };
  }
  const d = await college(db, collegeId).collection("students").doc(recordId).get();
  if (!d.exists) throw new UnitError("Student not found. They may have been deleted.", 404, "NOT_FOUND");
  const s = { ...(d.data() as StudentRecord & { uid?: string }), id: d.id };
  if ((s.status ?? "REGULAR") !== "REGULAR") throw new UnitError(`${s.name} is not a Regular student and can't be added.`, 409, "NOT_REGULAR");
  const [owner, rules] = await Promise.all([ownershipOf(db, collegeId, s, new Map()), loadYearRules(db, collegeId)]);
  const studentScope = { sectionDepartment: owner.department, year: s.year, ...(s.courseId ? { courseId: s.courseId } : {}) };
  const hodDepartment = yearOwnerOf(rules, owner.department, studentScope);
  const { exited: _e, status: _s, ...person } = studentPerson(c, d.id, s);
  void _e; void _s;
  return { person: person as UnitPerson, hodDepartment, studentScope };
}

// ---------- requests: add a member / name a head ----------

export async function requestPerson(
  db: Db, actor: Actor, unitId: string, raw: { purpose?: unknown; kind?: unknown; collegeId?: unknown; recordId?: unknown },
): Promise<UnitMemberRequest> {
  const purpose: UnitRequestPurpose = raw.purpose === "HEAD" ? "HEAD" : "MEMBER";
  const unit0 = await getUnit(db, actor.locationId, unitId);
  const parent0 = unit0.parentId ? await getUnit(db, actor.locationId, unit0.parentId) : null;
  mustManage(actor, unit0, parent0);
  if (purpose === "HEAD") {
    // A top unit's head is named by the Administration; a sub-unit's by the Administration or the parent unit's head.
    const allowed = actor.kind === "ADMIN" || (!!parent0 && headsUnit(actor, { head: parent0.head, parentId: null }, null));
    if (!allowed) throw new UnitError(unit0.parentId ? "The unit's head names the sub-unit's head." : "The campus Administration names the unit's head.", 403, "FORBIDDEN");
  }
  const { person, hodDepartment, studentScope } = await loadPerson(db, actor.locationId, raw);
  if (purpose === "HEAD" && person.kind === "STUDENT") throw new UnitError("A unit's head must be a faculty or supporting staff member.");
  const kindBlock = kindAllowed(unit0, person.kind);
  if (kindBlock) throw new UnitError(kindBlock);
  const key = personKeyOf(person);
  const ref = requestsCol(db, person.collegeId).doc();
  const now = new Date();
  const step: UnitRequestStep = { action: "REQUESTED", byUid: actor.uid, byName: actor.name, byRole: actor.kind === "ADMIN" ? "ADMINISTRATION" : "UNIT_HEAD", at: now };
  const request: Omit<UnitMemberRequest, "id"> = {
    collegeId: person.collegeId, locationId: actor.locationId, unitId: unit0.id, unitName: unit0.name,
    ...(parent0 ? { parentUnitName: parent0.name } : {}), purpose, person, hodDepartment, ...(studentScope ? { studentScope } : {}),
    status: firstStage(person.kind !== "SUPPORTING" || !!hodDepartment),
    requestedBy: { uid: actor.uid, name: actor.name, ...(actor.kind === "STAFF" ? { collegeId: actor.collegeId } : {}), as: actor.kind === "ADMIN" ? "ADMINISTRATION" : "UNIT_HEAD" },
    history: [step], createdAt: now, updatedAt: now, version: 1,
  };
  await db.runTransaction(async (tx) => {
    const unit = await getUnit(db, actor.locationId, unitId, tx);
    const mRef = membershipRef(db, person.collegeId, key);
    const mSnap = await tx.get(mRef);
    if (!unit.active) throw new UnitError("This unit is closed.", 409, "CLOSED");
    if (purpose === "HEAD" && unit.pendingHead) throw new UnitError(`${unit.pendingHead.name} is already waiting for approval as this unit's head.`, 409, "HEAD_PENDING");
    if (purpose === "HEAD" && unit.head?.uid === person.uid && unit.head?.collegeId === person.collegeId) throw new UnitError(`${person.name} already heads this unit.`, 409, "ALREADY");
    const current = mSnap.exists ? (mSnap.data() as UnitMembership) : null;
    const block = requestBlocker(current, unit, purpose, person.name);
    if (block) throw new UnitError(block, 409, "IN_ANOTHER_UNIT");
    tx.set(ref, request);
    tx.set(mRef, {
      personKey: key, locationId: actor.locationId, active: current?.active ?? null,
      pending: { requestId: ref.id, unitId: unit.id, unitName: unit.name, purpose },
    } satisfies UnitMembership);
    if (purpose === "HEAD") tx.update(unitsCol(db, actor.locationId).doc(unit.id), { pendingHead: { requestId: ref.id, name: person.name, collegeName: person.collegeName }, updatedAt: now, version: unit.version + 1 });
  });
  const what = purpose === "HEAD" ? `as head of ${unit0.name}` : `to ${unit0.name}`;
  const ask = `${actor.name || "The campus Administration"} asks to add ${person.name} ${what}. It needs your approval.`;
  await Promise.allSettled([
    request.status === "PENDING_PRINCIPAL"
      ? notifyLeaders(db, person.collegeId, "Functional Unit Request", ask)
      : getDepartmentHeadUids(db, person.collegeId, hodDepartment).then((uids) => batchNotify(
        db, person.collegeId, uids, "FUNCTIONAL_UNIT_REQUEST", "Functional Unit Request", ask, "/hod/functional-units",
      )),
    writeAuditLogSafe(db, person.collegeId, { action: "FUNCTIONAL_UNIT_MEMBER_REQUESTED", performedBy: actor.uid, performedByName: actor.name, targetId: ref.id, details: { unitId, purpose, kind: person.kind, recordId: person.recordId } }),
  ]);
  return { ...request, id: ref.id };
}

/** Who may decide: the person's HOD (HOD stage), the Principal / VP of their college (either stage). */
async function deciderOf(db: Db, actor: Actor, req: UnitMemberRequest): Promise<Decider> {
  if (actor.kind !== "STAFF" || actor.collegeId !== req.collegeId) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  if (isLeader(actor.roles)) return "PRINCIPAL";
  if (!actor.roles.includes("HOD") || req.status !== "PENDING_HOD") throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  if (!(await hodDecides(db, actor, req))) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  return "HOD";
}

async function hodDecides(db: Db, actor: Extract<Actor, { kind: "STAFF" }>, req: UnitMemberRequest): Promise<boolean> {
  const scope = await getHodDepartmentScope(db, actor.collegeId, actor.uid, { activeOnly: false });
  if (req.person.kind !== "STUDENT") return facultyManageableDepartmentNames(scope).includes(req.hodDepartment);
  const s = req.studentScope;
  if (!s) return false;
  const rules = await loadYearRules(db, actor.collegeId);
  return hodOwnsItem(scope, rules, { scope: s.sectionDepartment, payload: { students: [{ year: s.year, courseId: s.courseId }] } });
}

export async function decideRequest(
  db: Db, actor: Actor, requestId: string, raw: { action?: unknown; remarks?: unknown; expectedVersion?: unknown },
): Promise<UnitMemberRequest> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  const action: DecideAction | null = raw.action === "APPROVE" ? "APPROVE" : raw.action === "REJECT" ? "REJECT" : null;
  if (!action) throw new UnitError("Choose Approve or Reject.");
  const remarks = cleanRemarks(raw.remarks, action === "REJECT");
  const ref = requestsCol(db, actor.collegeId).doc(requestId);
  const before = await ref.get();
  if (!before.exists) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  const decider = await deciderOf(db, actor, { ...(before.data() as UnitMemberRequest), id: before.id });

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const req = { ...(snap.data() as UnitMemberRequest), id: snap.id };
    if (raw.expectedVersion !== undefined && Number(raw.expectedVersion) !== req.version) throw new UnitError("This request changed. Reload and try again.", 409, "STALE");
    if (decider === "HOD" && req.status !== "PENDING_HOD") throw new UnitError("This request is no longer with the HOD.", 409, "DECIDED");
    const status = nextStatus(req.status, req.person.kind, decider, action);
    const key = personKeyOf(req.person);
    const mRef = membershipRef(db, req.collegeId, key);
    const uRef = unitsCol(db, req.locationId).doc(req.unitId);
    const [mSnap, uSnap] = await Promise.all([tx.get(mRef), tx.get(uRef)]);
    const unit = uSnap.exists ? asUnit(uSnap) : null;
    const membership = mSnap.exists ? (mSnap.data() as UnitMembership) : null;
    // The old head's own lookup has to be read before any write.
    const oldHead = status === "APPROVED" && req.purpose === "HEAD" && unit?.head ? unit.head : null;
    const oldHeadRef = oldHead ? membershipRef(db, oldHead.collegeId, oldHead.uid) : null;
    const oldHeadSnap = oldHeadRef ? await tx.get(oldHeadRef) : null;

    const now = new Date();
    const stepAction: UnitRequestStep["action"] = action === "REJECT" ? "REJECTED" : status === "APPROVED" ? "APPROVED" : "HOD_APPROVED";
    const step: UnitRequestStep = { action: stepAction, byUid: actor.uid, byName: actor.name, byRole: decider === "HOD" ? "HOD" : actor.roles.includes("PRINCIPAL") ? "PRINCIPAL" : "VICE_PRINCIPAL", at: now, ...(remarks ? { remarks } : {}) };
    const next = { ...req, status, history: [...req.history, step], updatedAt: now, version: req.version + 1 };

    if (status === "APPROVED") {
      if (!unit || !unit.active) throw new UnitError("This unit is closed. Reject the request instead.", 409, "CLOSED");
      if (membership?.pending?.requestId !== req.id) throw new UnitError("This request is no longer current.", 409, "STALE");
      applyApproval(db, tx, req, unit, membership, now, oldHead, oldHeadSnap?.exists ? (oldHeadSnap.data() as UnitMembership) : null);
    } else if (status === "REJECTED") {
      releasePending(db, tx, req, membership, unit, now);
    }
    tx.update(ref, { status: next.status, history: next.history, updatedAt: now, version: next.version });
    return next;
  });

  await afterDecision(db, actor, result, remarks);
  return result;
}

function applyApproval(
  db: Db, tx: Transaction, req: UnitMemberRequest, unit: FunctionalUnit, membership: UnitMembership | null, now: Date,
  oldHead: UnitHead | null, oldHeadMembership: UnitMembership | null,
) {
  const key = personKeyOf(req.person);
  const since = istDateKey(now);
  // Leaving where they were: a member of this unit becoming its head, or a member of the parent moving down.
  const prev = membership?.active;
  if (prev?.memberId) tx.set(membersCol(db, req.locationId).doc(prev.memberId), { active: false, removedAt: now, removedBy: { uid: "", name: "Moved" } }, { merge: true });
  const uRef = unitsCol(db, req.locationId).doc(unit.id);
  if (req.purpose === "HEAD") {
    const head: UnitHead = { ...(req.person.kind === "SUPPORTING" ? { kind: "SUPPORTING" as const } : {}), collegeId: req.person.collegeId, collegeName: req.person.collegeName, uid: req.person.uid!, facultyId: req.person.recordId, name: req.person.name, department: req.person.department };
    tx.update(uRef, { head, pendingHead: null, updatedAt: now, version: unit.version + 1 });
    if (oldHead && oldHeadMembership?.active?.unitId === unit.id && oldHeadMembership.active.role === "HEAD") {
      const ref = membershipRef(db, oldHead.collegeId, oldHead.uid);
      if (oldHeadMembership.pending) tx.set(ref, { ...oldHeadMembership, active: null });
      else tx.delete(ref);
    }
    tx.set(membershipRef(db, req.collegeId, key), {
      personKey: key, locationId: req.locationId, pending: null,
      active: { unitId: unit.id, unitName: unit.name, parentId: unit.parentId, role: "HEAD", since },
    } satisfies UnitMembership);
    return;
  }
  const memberId = memberIdOf(unit.id, req.person);
  const member: Omit<UnitMember, "id"> = { locationId: req.locationId, unitId: unit.id, unitName: unit.name, person: req.person, requestId: req.id, from: since, active: true };
  tx.set(membersCol(db, req.locationId).doc(memberId), member);
  tx.set(membershipRef(db, req.collegeId, key), {
    personKey: key, locationId: req.locationId, pending: null,
    active: { unitId: unit.id, unitName: unit.name, parentId: unit.parentId, role: "MEMBER", memberId, since },
  } satisfies UnitMembership);
}

function releasePending(db: Db, tx: Transaction, req: UnitMemberRequest, membership: UnitMembership | null, unit: FunctionalUnit | null, now: Date) {
  const mRef = membershipRef(db, req.collegeId, personKeyOf(req.person));
  if (membership?.pending?.requestId === req.id) {
    if (membership.active) tx.set(mRef, { ...membership, pending: null });
    else tx.delete(mRef);
  }
  if (req.purpose === "HEAD" && unit?.pendingHead?.requestId === req.id) {
    tx.update(unitsCol(db, req.locationId).doc(unit.id), { pendingHead: null, updatedAt: now, version: unit.version + 1 });
  }
}

async function afterDecision(db: Db, actor: Actor, req: UnitMemberRequest, remarks?: string) {
  const what = req.purpose === "HEAD" ? `${req.person.name} as head of ${req.unitName}` : `${req.person.name} for ${req.unitName}`;
  const tasks: Promise<unknown>[] = [
    writeAuditLogSafe(db, req.collegeId, { action: `FUNCTIONAL_UNIT_MEMBER_${req.status}`, performedBy: actor.uid, performedByName: actor.name, targetId: req.id, details: { unitId: req.unitId, purpose: req.purpose, ...(remarks ? { remarks } : {}) } }),
  ];
  const tell = (title: string, message: string) => {
    if (req.requestedBy.collegeId) tasks.push(notify(db, req.requestedBy.collegeId, req.requestedBy.uid, "FUNCTIONAL_UNIT_DECISION", title, message, "/functional-units"));
  };
  if (req.status === "PENDING_PRINCIPAL") {
    tasks.push(notifyLeaders(db, req.collegeId, "Functional Unit Request", `${actor.name} (HOD) approved ${what}. It needs your approval.`));
  } else if (req.status === "APPROVED") {
    tell("Functional Unit Request Approved", `${what} was approved by ${actor.name}.`);
    if (req.person.uid) tasks.push(notify(db, req.collegeId, req.person.uid, "FUNCTIONAL_UNIT_DECISION", "Added to a Functional Unit",
      req.purpose === "HEAD" ? `You are now the head of ${req.unitName}.` : `You are now a member of ${req.unitName}.`, req.purpose === "HEAD" ? "/functional-units" : undefined));
  } else if (req.status === "REJECTED") {
    tell("Functional Unit Request Rejected", `${what} was rejected by ${actor.name}${remarks ? `: ${remarks}` : "."}`);
  }
  await Promise.allSettled(tasks);
}

async function notifyLeaders(db: Db, collegeId: string, title: string, message: string) {
  // notifyRole reaches the seat holders and anyone acting in the seat (College Admin logins hold the Principal role).
  await Promise.allSettled(["PRINCIPAL", "VICE_PRINCIPAL"].map((r) => notifyRole(db, collegeId, r, "FUNCTIONAL_UNIT_REQUEST", title, message, "/principal/functional-units")));
}

/** The unit side withdraws a request still waiting (Administration, or whoever manages the unit). */
export async function cancelRequest(db: Db, actor: Actor, collegeId: string, requestId: string): Promise<void> {
  const ref = requestsCol(db, collegeId).doc(requestId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
    const req = { ...(snap.data() as UnitMemberRequest), id: snap.id };
    if (req.locationId !== actor.locationId) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
    const unit = await getUnit(db, actor.locationId, req.unitId, tx).catch(() => null);
    const parent = unit?.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx).catch(() => null) : null;
    if (!unit || !canManage(actor, unit, parent)) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
    if (req.status !== "PENDING_HOD" && req.status !== "PENDING_PRINCIPAL") throw new UnitError("This request has already been decided.", 409, "DECIDED");
    const mRef = membershipRef(db, req.collegeId, personKeyOf(req.person));
    const mSnap = await tx.get(mRef);
    const now = new Date();
    releasePending(db, tx, req, mSnap.exists ? (mSnap.data() as UnitMembership) : null, unit, now);
    tx.update(ref, {
      status: "CANCELLED", updatedAt: now, version: req.version + 1,
      history: [...req.history, { action: "CANCELLED", byUid: actor.uid, byName: actor.name, byRole: actor.kind === "ADMIN" ? "ADMINISTRATION" : "UNIT_HEAD", at: now }],
    });
  });
  await writeAuditLogSafe(db, collegeId, { action: "FUNCTIONAL_UNIT_MEMBER_CANCELLED", performedBy: actor.uid, performedByName: actor.name, targetId: requestId });
}

// ---------- removing ----------

export async function removeMember(db: Db, actor: Actor, unitId: string, memberId: string): Promise<void> {
  let removed: UnitMember | null = null;
  await db.runTransaction(async (tx) => {
    const unit = await getUnit(db, actor.locationId, unitId, tx);
    const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx) : null;
    mustManage(actor, unit, parent);
    const ref = membersCol(db, actor.locationId).doc(memberId);
    const snap = await tx.get(ref);
    const m = snap.exists ? ({ ...(snap.data() as Omit<UnitMember, "id">), id: snap.id }) : null;
    if (!m || m.unitId !== unit.id || !m.active) throw new UnitError("Member not found. They may have been removed.", 404, "NOT_FOUND");
    const mRef = membershipRef(db, m.person.collegeId, personKeyOf(m.person));
    const mSnap = await tx.get(mRef);
    const membership = mSnap.exists ? (mSnap.data() as UnitMembership) : null;
    tx.update(ref, { active: false, removedAt: new Date(), removedBy: { uid: actor.uid, name: actor.name } });
    if (membership?.active?.memberId === m.id) {
      if (membership.pending) tx.set(mRef, { ...membership, active: null });
      else tx.delete(mRef);
    }
    removed = m;
  });
  const m = removed as UnitMember | null;
  if (!m) return;
  await Promise.allSettled([
    // Their waiting leave / permissions go back to their HOD (lib/functionalUnits/leaveRoute.ts).
    m.person.uid ? import("./leaveRoute").then((x) => x.releaseUnitRoutes(db, { collegeId: m.person.collegeId, uid: m.person.uid! })) : Promise.resolve(),
    writeAuditLogSafe(db, m.person.collegeId, { action: "FUNCTIONAL_UNIT_MEMBER_REMOVED", performedBy: actor.uid, performedByName: actor.name, targetId: m.id, details: { unitId } }),
    getDepartmentHeadUids(db, m.person.collegeId, m.person.department).then((uids) => batchNotify(
      db, m.person.collegeId, uids, "FUNCTIONAL_UNIT_DECISION", "Removed from a Functional Unit", `${m.person.name} is no longer in ${m.unitName}.`,
    )),
    m.person.uid ? notify(db, m.person.collegeId, m.person.uid, "FUNCTIONAL_UNIT_DECISION", "Removed from a Functional Unit", `You are no longer a member of ${m.unitName}.`) : Promise.resolve(),
  ]);
}

/** Takes the head off a unit (Administration for a top unit; Administration or the parent's head for a sub-unit). */
export async function removeHead(db: Db, actor: Actor, unitId: string): Promise<void> {
  let old: UnitHead | null = null;
  await db.runTransaction(async (tx) => {
    const unit = await getUnit(db, actor.locationId, unitId, tx);
    const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx) : null;
    const allowed = actor.kind === "ADMIN" ? actor.locationId === unit.locationId : !!parent && headsUnit(actor, { head: parent.head, parentId: null }, null);
    if (!allowed) throw new UnitError("You do not have access to this unit.", 403, "FORBIDDEN");
    if (!unit.head) throw new UnitError("This unit has no head.", 409, "NO_HEAD");
    old = unit.head;
    const mRef = membershipRef(db, unit.head.collegeId, unit.head.uid);
    const mSnap = await tx.get(mRef);
    const membership = mSnap.exists ? (mSnap.data() as UnitMembership) : null;
    tx.update(unitsCol(db, actor.locationId).doc(unit.id), { head: null, updatedAt: new Date(), version: unit.version + 1 });
    if (membership?.active?.unitId === unit.id && membership.active.role === "HEAD") {
      if (membership.pending) tx.set(mRef, { ...membership, active: null });
      else tx.delete(mRef);
    }
  });
  const h = old as UnitHead | null;
  if (!h) return;
  await writeAuditLogSafe(db, h.collegeId, { action: "FUNCTIONAL_UNIT_HEAD_REMOVED", performedBy: actor.uid, performedByName: actor.name, targetId: unitId, details: { headUid: h.uid } });
  // Their own waiting requests go back to their HOD; a main unit left without a head hands its members' waiting
  // requests back to their HODs too (a sub-unit's stay with the main unit's head, who can decide them).
  const { releaseUnitRoutes } = await import("./leaveRoute");
  const unit = await getUnit(db, actor.locationId, unitId).catch(() => null);
  await Promise.allSettled([
    releaseUnitRoutes(db, { collegeId: h.collegeId, uid: h.uid }),
    unit && !unit.parentId
      ? locationColleges(db, actor.locationId).then((cs) => releaseUnitRoutes(db, { locationId: actor.locationId, collegeIds: cs.map((c) => c.id), approverUnitId: unitId }))
      : Promise.resolve(0),
  ]);
}

// ---------- the college side: HOD / Principal inbox, who of this college is where ----------

export interface CollegeUnitsView {
  requests: (UnitMemberRequest & { canDecide: boolean })[];
  members: UnitMember[];
  heads: (UnitHead & { unitId: string; unitName: string })[];
  decider: Decider | null;
}

export async function collegeView(db: Db, actor: Actor): Promise<CollegeUnitsView> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const leader = isLeader(actor.roles);
  const hod = actor.roles.includes("HOD");
  if (!leader && !hod) throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const [pending, members, units] = await Promise.all([
    requestsCol(db, actor.collegeId).where("status", "in", ["PENDING_HOD", "PENDING_PRINCIPAL"]).get(),
    membersCol(db, actor.locationId).where("person.collegeId", "==", actor.collegeId).get(),
    unitsCol(db, actor.locationId).get(),
  ]);
  let requests = pending.docs.map((d) => ({ ...(d.data() as Omit<UnitMemberRequest, "id">), id: d.id }));
  let memberRows = members.docs.map((d) => ({ ...(d.data() as Omit<UnitMember, "id">), id: d.id })).filter((m) => m.active);
  const heads = units.docs.map(asUnit).filter((u) => u.active && u.head?.collegeId === actor.collegeId).map((u) => ({ ...u.head!, unitId: u.id, unitName: u.name }));
  if (leader) {
    return { requests: requests.map((r) => ({ ...r, canDecide: true })), members: memberRows, heads, decider: "PRINCIPAL" };
  }
  const scope = await getHodDepartmentScope(db, actor.collegeId, actor.uid, { activeOnly: false });
  const rules = await loadYearRules(db, actor.collegeId);
  const own = new Set(facultyManageableDepartmentNames(scope));
  const isMine = (r: UnitMemberRequest) => r.person.kind !== "STUDENT"
    ? own.has(r.hodDepartment)
    : !!r.studentScope && hodOwnsItem(scope, rules, { scope: r.studentScope.sectionDepartment, payload: { students: [{ year: r.studentScope.year, courseId: r.studentScope.courseId }] } });
  requests = requests.filter(isMine);
  memberRows = memberRows.filter((m) => own.has(m.person.department));
  return {
    requests: requests.map((r) => ({ ...r, canDecide: r.status === "PENDING_HOD" })),
    members: memberRows, heads: heads.filter((h) => own.has(h.department)), decider: "HOD",
  };
}

/** The unit a person is in now (null = none). One document read. */
export async function membershipOf(db: Db, collegeId: string, personKey: string): Promise<UnitMembership | null> {
  const s = await membershipRef(db, collegeId, personKey).get();
  return s.exists ? (s.data() as UnitMembership) : null;
}

// ---------- audit ----------

async function auditAll(db: Db, actor: Actor, action: string, targetId: string, details: Record<string, unknown>) {
  // A unit belongs to the campus; record it in the acting login's college, or every college of the campus for the Administration.
  const colleges = actor.kind === "STAFF" ? [actor.collegeId] : (await locationColleges(db, actor.locationId)).map((c) => c.id);
  await Promise.allSettled(colleges.map((c) => writeAuditLogSafe(db, c, { action, performedBy: actor.uid, performedByName: actor.name, targetId, details: { ...details, by: actor.kind === "ADMIN" ? "Campus Administration" : "Unit Head" } })));
}

