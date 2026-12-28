// Unit Permission: a (sub-)unit's students working at the unit during class periods, and the unit's own attendance.
//
//   locations/{l}/unitWork/{workId}   who, which date, which periods, and the unit's marks
//
// The class side rides on the day's on-duty document of each student's college (lib/studentAttendance/onDuty.ts),
// which every roster build already reads - so this costs class marking NO extra reads:
//   "unit:{workId}"  = [periods]   the class period is a locked ABSENT ("Unit Permission (<unit>)")
//   "unitp:{workId}" = [periods]   the unit marked them Present: a locked PRESENT, counted as attended
// Both are written in the same transaction as the work document. Sessions that already exist for those periods (a
// class marked before or after the unit) are brought in line right after (syncUnitLocksInSessions), with the tally.

import { compareRollNumbers } from "@/lib/students/listOrder";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { onDutyDayRef, syncUnitLocksInSessions, unitSourceId } from "@/lib/studentAttendance/onDuty";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { locationColleges } from "@/lib/visitorPasses/server";
import type { UnitMember, UnitWork, UnitWorkMark, UnitWorkStudent } from "@/types/functionalUnit";
import { UnitError } from "./rules";
import { getUnit, membersCol, mustManage, type Actor } from "./server";

type Db = Firestore;

export const unitWorkCol = (db: Db, l: string) => db.collection("locations").doc(l).collection("unitWork");

export const MAX_DAYS_AHEAD = 30;
export const MAX_PERIOD = 12;
const LEFT = new Set(["DISCONTINUED", "GRADUATED", "DETAINED"]);

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------- pure checks ----------

export function cleanPeriods(raw: unknown): "ALL" | number[] {
  if (raw === "ALL") return "ALL";
  if (!Array.isArray(raw)) throw new UnitError("Select the periods, or the whole day.");
  const out = [...new Set(raw.map(Number))].sort((a, b) => a - b);
  if (out.length === 0) throw new UnitError("Select the periods, or the whole day.");
  if (out.some((n) => !Number.isInteger(n) || n < 1 || n > MAX_PERIOD)) throw new UnitError(`Periods must be between 1 and ${MAX_PERIOD}.`);
  return out;
}

export function cleanWorkDate(raw: unknown, today: string): string {
  const d = typeof raw === "string" ? raw.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new UnitError("Select the date.");
  if (d < today) throw new UnitError("The date can't be in the past.");
  if (d > addDays(today, MAX_DAYS_AHEAD)) throw new UnitError(`The date must be within ${MAX_DAYS_AHEAD} days from today.`);
  return d;
}

export function cleanReason(raw: unknown): string {
  const r = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (r.length < 3) throw new UnitError("Enter the work they will do at the unit (at least 3 characters).");
  if (r.length > 300) throw new UnitError("The work description can be at most 300 characters.");
  return r;
}

export const periodsLabel = (p: UnitWork["periods"]) => (p === "ALL" ? "Whole day" : `P${p.join(", P")}`);

// ---------- giving ----------

export async function giveUnitWork(
  db: Db, actor: Actor, raw: { unitId?: unknown; date?: unknown; periods?: unknown; reason?: unknown; memberIds?: unknown }, now = new Date(),
): Promise<UnitWork> {
  const unitId = typeof raw.unitId === "string" ? raw.unitId : "";
  const date = cleanWorkDate(raw.date, istDateKey(now));
  const periods = cleanPeriods(raw.periods);
  const reason = cleanReason(raw.reason);
  const memberIds = Array.isArray(raw.memberIds) ? [...new Set(raw.memberIds.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(x)))] : [];
  if (memberIds.length === 0) throw new UnitError("Select the students.");
  if (memberIds.length > 200) throw new UnitError("Select at most 200 students at a time.");
  const colleges = new Map((await locationColleges(db, actor.locationId)).map((c) => [c.id, c.name]));
  const ref = unitWorkCol(db, actor.locationId).doc();
  let work: UnitWork | null = null;

  await db.runTransaction(async (tx) => {
    const unit = await getUnit(db, actor.locationId, unitId, tx);
    const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx) : null;
    mustManage(actor, unit, parent);
    if (!unit.active) throw new UnitError("This unit is closed.", 409, "CLOSED");
    const memberSnaps = await Promise.all(memberIds.map((id) => tx.get(membersCol(db, actor.locationId).doc(id))));
    const members = memberSnaps.map((s) => (s.exists ? ({ ...(s.data() as Omit<UnitMember, "id">), id: s.id }) : null));
    if (members.some((m) => !m || !m.active || m.unitId !== unit.id || m.person.kind !== "STUDENT")) {
      throw new UnitError("Some of the selected students are no longer members of this unit. Reload and try again.", 409, "STALE");
    }
    const studentSnaps = await Promise.all(members.map((m) => tx.get(db.collection("colleges").doc(m!.person.collegeId).collection("students").doc(m!.person.recordId))));
    const students: UnitWorkStudent[] = studentSnaps.map((snap, i) => {
      const m = members[i]!;
      const d = snap.data() as { name?: string; rollNumber?: string; department?: string; year?: number; section?: string; status?: string } | undefined;
      if (!d) throw new UnitError(`${m.person.name}'s student record was not found.`, 409, "STALE");
      if (LEFT.has(String(d.status ?? "").toUpperCase())) throw new UnitError(`${m.person.name} is not attending classes (${String(d.status).toLowerCase()}).`, 409, "NOT_ATTENDING");
      if (!d.section) throw new UnitError(`${m.person.name} is not in a section, so they have no class periods.`, 409, "NO_SECTION");
      return {
        key: `${m.person.collegeId}__${snap.id}`, collegeId: m.person.collegeId, collegeName: colleges.get(m.person.collegeId) ?? m.person.collegeName,
        studentId: snap.id, name: d.name ?? m.person.name, rollNumber: d.rollNumber ?? m.person.rollNumber ?? "",
        department: d.department ?? m.person.department, year: Number(d.year) || 0, section: d.section,
      };
    });
    students.sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber) || a.name.localeCompare(b.name));
    work = {
      id: ref.id, locationId: actor.locationId, unitId: unit.id, unitName: unit.name, date, periods, reason, students, marks: {},
      status: "ACTIVE", createdBy: { uid: actor.uid, name: actor.name, ...(actor.kind === "STAFF" ? { collegeId: actor.collegeId } : {}) },
      createdAt: now, updatedAt: now, version: 1,
      history: [{ action: "GIVEN", byUid: actor.uid, byName: actor.name, at: now, detail: `${students.length} student${students.length === 1 ? "" : "s"}, ${periodsLabel(periods)}` }],
    };
    tx.set(ref, { ...work, studentKeys: students.map((s) => s.key) });
    writeCoverage(tx, db, work, students.map((s) => s.key), "SET");
  });

  const w = work as unknown as UnitWork;
  await afterChange(db, w, w.students);
  await auditColleges(db, actor, w, "FUNCTIONAL_UNIT_STUDENT_PERMISSION_GIVEN", { students: w.students.length, periods: periodsLabel(w.periods) });
  return w;
}

// The class-side coverage of each student in `keys`: "SET" = what the work's marks say now, "REMOVE" = none.
function writeCoverage(tx: FirebaseFirestore.Transaction, db: Db, work: UnitWork, keys: readonly string[], mode: "SET" | "REMOVE") {
  const byCollege = new Map<string, UnitWorkStudent[]>();
  const index = new Map(work.students.map((s) => [s.key, s]));
  for (const k of keys) {
    const s = index.get(k);
    if (!s) continue;
    byCollege.set(s.collegeId, [...(byCollege.get(s.collegeId) ?? []), s]);
  }
  for (const [collegeId, list] of byCollege) {
    const byStudent: Record<string, Record<string, unknown>> = {};
    for (const s of list) {
      const present = work.marks[s.key] === "PRESENT";
      byStudent[s.studentId] = mode === "REMOVE"
        ? { [unitSourceId(work.id, false)]: FieldValue.delete(), [unitSourceId(work.id, true)]: FieldValue.delete() }
        : { [unitSourceId(work.id, present)]: work.periods, [unitSourceId(work.id, !present)]: FieldValue.delete() };
    }
    tx.set(onDutyDayRef(db, collegeId, work.date), { date: work.date, byStudent, ...(mode === "SET" ? { labels: { [work.id]: work.unitName } } : {}) }, { merge: true });
  }
}

// Brings the class periods already opened for these students in line with the coverage (each college, each section).
async function afterChange(db: Db, work: UnitWork, students: readonly UnitWorkStudent[]) {
  const byCollege = new Map<string, Map<string, { section: string; year: number; studentIds: string[] }>>();
  for (const s of students) {
    const sections = byCollege.get(s.collegeId) ?? new Map();
    const k = `${s.section}|${s.year}`;
    const t = sections.get(k) ?? { section: s.section, year: s.year, studentIds: [] };
    t.studentIds.push(s.studentId);
    sections.set(k, t);
    byCollege.set(s.collegeId, sections);
  }
  await Promise.all([...byCollege].map(([collegeId, sections]) =>
    syncUnitLocksInSessions(db, collegeId, work.date, [...sections.values()]).catch((err) => console.error("[functional-units unit-work sync]", err))));
}

async function auditColleges(db: Db, actor: Actor, work: UnitWork, action: string, details: Record<string, unknown>) {
  const colleges = [...new Set(work.students.map((s) => s.collegeId))];
  await Promise.allSettled(colleges.map((c) => writeAuditLogSafe(db, c, {
    action, performedBy: actor.uid, performedByName: actor.name, targetId: work.id,
    details: { ...details, unitId: work.unitId, unitName: work.unitName, date: work.date },
  })));
}

// ---------- reading ----------

async function loadWork(db: Db, actor: Actor, workId: string, tx?: FirebaseFirestore.Transaction): Promise<UnitWork> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workId)) throw new UnitError("Unit Permission not found. It may have been deleted.", 404, "NOT_FOUND");
  const ref = unitWorkCol(db, actor.locationId).doc(workId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists) throw new UnitError("Unit Permission not found. It may have been deleted.", 404, "NOT_FOUND");
  const w = { ...(snap.data() as Omit<UnitWork, "id">), id: snap.id };
  const unit = await getUnit(db, actor.locationId, w.unitId, tx);
  const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId, tx) : null;
  mustManage(actor, unit, parent);
  return w;
}

/** The unit's permissions, newest date first (the last 120 days and those to come). */
export async function listUnitWork(db: Db, actor: Actor, unitId: string, now = new Date()): Promise<UnitWork[]> {
  const unit = await getUnit(db, actor.locationId, unitId);
  const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId).catch(() => null) : null;
  mustManage(actor, unit, parent);
  const from = addDays(istDateKey(now), -120);
  const snap = await unitWorkCol(db, actor.locationId).where("unitId", "==", unit.id).get();
  return snap.docs
    .map((d) => {
      const { studentKeys, ...rest } = d.data() as Omit<UnitWork, "id"> & { studentKeys?: string[] };
      void studentKeys;
      return { ...rest, id: d.id } as UnitWork;
    })
    .filter((w) => w.date >= from)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
}

// ---------- the unit's attendance ----------

export async function markUnitWork(
  db: Db, actor: Actor, workId: string, raw: { marks?: unknown; version?: unknown }, now = new Date(),
): Promise<UnitWork> {
  const input = raw.marks && typeof raw.marks === "object" && !Array.isArray(raw.marks) ? (raw.marks as Record<string, unknown>) : null;
  if (!input || Object.keys(input).length === 0) throw new UnitError("Mark the students present or absent.");
  let out: UnitWork | null = null;
  let changedKeys: string[] = [];
  await db.runTransaction(async (tx) => {
    const w = await loadWork(db, actor, workId, tx);
    if (w.status !== "ACTIVE") throw new UnitError("This Unit Permission was cancelled.", 409, "CANCELLED");
    if (raw.version !== undefined && Number(raw.version) !== w.version) throw new UnitError("Someone else changed this attendance. Reload and try again.", 409, "STALE");
    if (w.date > istDateKey(now)) throw new UnitError("Attendance can be taken on the day of the work, not before.", 409, "NOT_YET");
    const keys = new Set(w.students.map((s) => s.key));
    const marks = { ...w.marks };
    changedKeys = [];
    for (const [k, v] of Object.entries(input)) {
      if (!keys.has(k)) throw new UnitError("A student in the list is not part of this Unit Permission. Reload and try again.", 409, "STALE");
      if (v !== "PRESENT" && v !== "ABSENT") throw new UnitError("Mark each student present or absent.");
      if (marks[k] !== v) { marks[k] = v as UnitWorkMark; changedKeys.push(k); }
    }
    const present = Object.values(marks).filter((m) => m === "PRESENT").length;
    const next: UnitWork = {
      ...w, marks, markedBy: { uid: actor.uid, name: actor.name, at: now }, updatedAt: now, version: w.version + 1,
      history: [...w.history, { action: "MARKED" as const, byUid: actor.uid, byName: actor.name, at: now, detail: `${present} present, ${Object.keys(marks).length - present} absent` }].slice(-50),
    };
    tx.update(unitWorkCol(db, actor.locationId).doc(w.id), { marks, markedBy: next.markedBy, updatedAt: now, version: next.version, history: next.history });
    if (changedKeys.length > 0) writeCoverage(tx, db, next, changedKeys, "SET");
    out = next;
  });
  const w = out as unknown as UnitWork;
  if (changedKeys.length > 0) {
    const changed = new Set(changedKeys);
    await afterChange(db, w, w.students.filter((s) => changed.has(s.key)));
    await auditColleges(db, actor, w, "FUNCTIONAL_UNIT_STUDENT_ATTENDANCE_MARKED", { changed: changedKeys.length });
  }
  return w;
}

/** Cancels it before the day (or on the day, while the unit has marked nobody): the class periods are given back. */
export async function cancelUnitWork(db: Db, actor: Actor, workId: string, now = new Date()): Promise<UnitWork> {
  let out: UnitWork | null = null;
  await db.runTransaction(async (tx) => {
    const w = await loadWork(db, actor, workId, tx);
    if (w.status !== "ACTIVE") throw new UnitError("This Unit Permission is already cancelled.", 409, "CANCELLED");
    const today = istDateKey(now);
    if (w.date < today || (w.date === today && Object.keys(w.marks).length > 0)) {
      throw new UnitError("This Unit Permission can't be cancelled any more - the unit's attendance decides the class periods now.", 409, "STARTED");
    }
    const next: UnitWork = {
      ...w, status: "CANCELLED", updatedAt: now, version: w.version + 1,
      history: [...w.history, { action: "CANCELLED" as const, byUid: actor.uid, byName: actor.name, at: now }].slice(-50),
    };
    tx.update(unitWorkCol(db, actor.locationId).doc(w.id), { status: "CANCELLED", updatedAt: now, version: next.version, history: next.history });
    writeCoverage(tx, db, next, w.students.map((s) => s.key), "REMOVE");
    out = next;
  });
  const w = out as unknown as UnitWork;
  await afterChange(db, w, w.students);
  await auditColleges(db, actor, w, "FUNCTIONAL_UNIT_STUDENT_PERMISSION_CANCELLED", {});
  return w;
}
