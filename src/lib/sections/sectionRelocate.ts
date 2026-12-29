import { createHash, randomUUID } from "node:crypto";
import { FieldValue, type DocumentData, type DocumentReference, type Firestore, type Query, type Transaction, type WriteBatch } from "firebase-admin/firestore";
import { getInChunks } from "@/lib/firestore/inQuery";
import { claimSectionKey, SectionKeyTakenError } from "@/lib/sections/sectionKeys";
import { SECTION_NAME_COPIES, SECTION_NAME_LISTS, SPORTS_SECTION_COPIES, STUDENT_SECTION_COPIES } from "@/lib/sections/sectionRename";
import { departmentHistoryEntry } from "@/lib/students/departmentHistory";
import { stampDepartmentIds } from "@/lib/departments/stampIds";
import type { DepartmentIndex } from "@/lib/departments/resolve";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { invalidateSectionCountCache } from "@/lib/students/sectionCounts";
import { expireSharedTags } from "@/lib/cache/sharedCache";
import { sectionCoreTag } from "@/lib/students/sectionCore";
import { sectionTodayTag } from "@/lib/students/sectionToday";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { PERMISSION_KIND } from "@/lib/studentPermissions/types";

// Moving a section to another department / year / course / branch, with every record that copies those values
// (see .claude/rules/section-move.md). Modelled on the rename engine (./sectionRename.ts):
//   - the section carries `pendingMove` from the start until everything is written; its own identity changes LAST;
//   - only values equal to the OLD ones are rewritten, so running it again finishes a stopped move;
//   - every write is journaled with the values it replaced (colleges/{c}/sectionMoveJournal), written in the same
//     batch, so `undoSectionMove` puts back exactly what was there.
// Not moved on purpose: audit logs, fee receipts, certificates and other issued documents, semester archives, Mid
// timetables and seating plans.

export const MOVE_JOURNAL = "sectionMoveJournal";

/** Besides SECTION_NAME_COPIES: flat records found by `sectionId` that carry the section's department / year / course. */
export const SECTION_ID_ONLY = ["timetableSlots", "counsellingPeriods"] as const;

/**
 * Every type in src/types that has `sectionId` beside a department, year or course field, and where the move handles it
 * - or why it is left alone. `sectionRelocate.inventory.test.ts` fails on a type that is not listed.
 */
export const SECTION_MOVE_TYPE_COVERAGE: Record<string, string> = {
  CeaMarksSheet: "by sectionId: ceaMarks",
  ClassAdjustmentLeg: "lists: classAdjustments.legs",
  FMSUser: "by sectionId: users (class leader)",
  FacultyAssignedModule: "lists: facultyAssignedModules.modules",
  InternalExamMarksBatch: "by sectionId: internalExamMarks",
  LongLeaveReplacement: "by sectionId: longLeaveReplacements",
  PeriodSubstitution: "lists: leaveRequests.periodSubstitutions",
  MidMarksSheet: "by sectionId: midMarksSheets",
  StudentAttendanceSession: "by sectionId: studentAttendance / studentAttendanceSetAside / crtAttendance",
  LabAttendanceAllocation: "by sectionId: labAttendanceAllocations",
  FeedbackTarget: "lists: feedbackForms.targets",
  TeachingAssignment: "by sectionId: teachingAssignments (+ legacy free-text `section`)",
  FacultyAssignmentRequest: "by sectionId: facultyAssignmentRequests",
  TimetableSlot: "by sectionId: timetableSlots",
  TimetableDraft: "by sectionId: timetableDrafts",
  SportsEnrollment: "sports: sportsEnrollments",
  SportsEventParticipant: "sports: sportsEventParticipants",
  // Left alone, with the reason:
  LabOccupancyEntry: "skip: computed on read (labs schedule), never stored",
  InternalMark: "skip: no writer",
  TrainingBeneficiaryDepartmentEntry: "skip: a faculty profile's record of a past training (an issued document)",
};

export interface SectionDims {
  department: string;
  departmentId: string;
  year: number;
  courseId: string;
  courseName: string;
  secondaryDepartment: string;
  secondaryDepartmentId: string;
}

export interface PendingMove {
  moveId: string;
  from: SectionDims;
  to: SectionDims;
  /** The section's own identity fields, written last. */
  sectionUpdates: Record<string, unknown>;
  renameTo?: string;
  byUid: string;
  byName: string;
  startedAt: string;
}

/** The fields of a section update that wait for the records to move. */
export const MOVE_SECTION_FIELDS = [
  "department", "departmentId", "year", "courseId", "courseName", "secondaryDepartments", "secondaryDepartmentIds",
  "regulation", "batch",
] as const;

export function dimsOf(s: Record<string, unknown>): SectionDims {
  return {
    department: String(s.department ?? ""),
    departmentId: String(s.departmentId ?? ""),
    year: Number(s.year ?? 0),
    courseId: String(s.courseId ?? ""),
    courseName: String(s.courseName ?? ""),
    secondaryDepartment: String((s.secondaryDepartments as string[] | undefined)?.[0] ?? ""),
    secondaryDepartmentId: String((s.secondaryDepartmentIds as string[] | undefined)?.[0] ?? ""),
  };
}

/**
 * Whether this edit moves the section. A branch counts only when it goes from one branch to another: adding or
 * clearing one changes no stored value of anyone.
 */
export function isSectionMove(from: SectionDims, to: SectionDims): boolean {
  return from.department !== to.department || from.year !== to.year || from.courseId !== to.courseId
    || (!!from.secondaryDepartment && !!to.secondaryDepartment && from.secondaryDepartment !== to.secondaryDepartment);
}

type Field = keyof SectionDims;

/** What to change in a record that copies the section's values: only the fields still holding the old value. */
export function movedFields(
  record: Record<string, unknown> | undefined,
  from: SectionDims,
  to: SectionDims,
  // Fields stored under another name (e.g. detainedFromYear).
  names: Partial<Record<Field, string>> = {},
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (!record) return patch;
  for (const field of Object.keys(from) as Field[]) {
    const was = from[field];
    const next = to[field];
    if (!was || !next || was === next) continue;
    const name = names[field] ?? field;
    const value = valueAt(record, name);
    if (field === "year" ? value != null && Number(value) === was : value === was) patch[name] = next;
  }
  return patch;
}

const valueAt = (record: Record<string, unknown>, path: string): unknown =>
  path.split(".").reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], record);

export interface MoveTarget {
  sectionId: string;
  ref: DocumentReference;
  name: string;
  from: SectionDims;
  to: SectionDims;
}

export interface MoveResult {
  students: number;
  /** Per collection / step: records rewritten (or, in a preview, that would be). */
  records: Record<string, number>;
  studentIds: string[];
  /** Legacy free-text teaching assignments left alone because another section has the same name. */
  legacyAssignmentsAmbiguous: number;
}

// ---------- journaled writes ----------

const BATCH_LIMIT = 450;

/** Writes a change and the journal of what it replaced in one batch. In a preview it only counts. */
class Journal {
  private batch: WriteBatch;
  private ops = 0;

  constructor(private readonly db: Firestore, private readonly collegeId: string, private readonly moveId: string, private readonly sectionId: string, readonly dry: boolean) {
    this.batch = db.batch();
  }

  entry(path: string, fields: string[], current: Record<string, unknown> | undefined) {
    const before: { f: string; v: unknown }[] = [];
    const absent: string[] = [];
    for (const f of fields) {
      const v = current ? valueAt(current, f) : undefined;
      if (v === undefined) absent.push(f);
      else before.push({ f, v });
    }
    return { moveId: this.moveId, sectionId: this.sectionId, path, before, absent };
  }

  ref(path: string, fields: string[]): DocumentReference {
    const hash = createHash("sha256").update(`${path}|${[...fields].sort().join(",")}`).digest("hex").slice(0, 32);
    return this.db.collection("colleges").doc(this.collegeId).collection(MOVE_JOURNAL).doc(`${this.moveId}__${hash}`);
  }

  private async room(n: number) {
    if (this.ops + n <= BATCH_LIMIT) return;
    await this.commit();
  }

  async update(ref: DocumentReference, patch: Record<string, unknown>, current: DocumentData | undefined) {
    const fields = Object.keys(patch);
    if (this.dry || fields.length === 0) return;
    await this.room(2);
    this.batch.set(this.ref(ref.path, fields), this.entry(ref.path, fields, current));
    this.batch.update(ref, patch);
    this.ops += 2;
  }

  async create(ref: DocumentReference, data: DocumentData) {
    if (this.dry) return;
    await this.room(2);
    this.batch.set(this.ref(ref.path, ["created"]), { moveId: this.moveId, sectionId: this.sectionId, path: ref.path, created: true });
    this.batch.set(ref, data);
    this.ops += 2;
  }

  /** The same, inside a transaction. */
  txUpdate(tx: Transaction, ref: DocumentReference, patch: Record<string, unknown>, current: DocumentData | undefined) {
    const fields = Object.keys(patch);
    tx.set(this.ref(ref.path, fields), this.entry(ref.path, fields, current));
    tx.update(ref, patch);
  }

  async commit() {
    if (this.ops === 0) return;
    await this.batch.commit();
    this.batch = this.db.batch();
    this.ops = 0;
  }
}

// ---------- the move ----------

const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);

interface PermissionStudent { id?: string; department?: string; section?: string; year?: number }

/** Students first, then every record that copies the section's values. The section document is not touched. */
async function moveRecords(
  db: Firestore, collegeId: string, t: MoveTarget, deptIndex: DepartmentIndex, journal: Journal,
): Promise<MoveResult> {
  const c = college(db, collegeId);
  const { from, to, name } = t;
  const out: MoveResult = { students: 0, records: {}, studentIds: [], legacyAssignmentsAmbiguous: 0 };
  const add = (key: string, n = 1) => { out.records[key] = (out.records[key] ?? 0) + n; };
  const now = new Date();

  // Students are linked by department (or branch) + section name + year + course.
  const students = c.collection("students");
  const scoped = (q: Query, courseId: string) => (courseId ? q.where("courseId", "==", courseId) : q);
  const inSection = async (d: SectionDims) => (name && d.department
    ? (await Promise.all(["department", "secondaryDepartment"].map((field) =>
      scoped(students.where(field, "==", d.department).where("section", "==", name).where("year", "==", d.year), d.courseId).get())))
      .flatMap((s) => s.docs)
    : []);
  const [atOld, atNew] = await Promise.all([inSection(from), inSection(to)]);
  const oldDocs = [...new Map(atOld.map((d) => [d.id, d])).values()];
  // With an unchanged branch, students of a same-named section of another branch are not this section's.
  const ofBranch = (d: DocumentData) => !from.secondaryDepartment || !d.secondaryDepartment
    || d.department !== from.department || d.secondaryDepartment === from.secondaryDepartment || d.secondaryDepartment === to.secondaryDepartment;
  const mine = oldDocs.filter((d) => ofBranch(d.data()));
  const ids = new Set([...mine.map((d) => d.id), ...atNew.filter((d) => ofBranch(d.data())).map((d) => d.id)]);
  out.studentIds = [...ids];

  for (const d of mine) {
    const data = d.data();
    const change: Record<string, unknown> = {};
    const bySecondary = data.department !== from.department;
    if (from.department !== to.department) change[bySecondary ? "secondaryDepartment" : "department"] = to.department;
    if (from.year !== to.year) change.year = to.year;
    if (from.courseId !== to.courseId && to.courseId) change.courseId = to.courseId;
    if (from.secondaryDepartment && to.secondaryDepartment && from.secondaryDepartment !== to.secondaryDepartment
      && data.secondaryDepartment === from.secondaryDepartment) {
      change.secondaryDepartment = to.secondaryDepartment;
    }
    if (Object.keys(change).length === 0) continue;
    out.students++;
    await journal.update(d.ref, stampDepartmentIds({ ...change, updatedAt: now }, deptIndex), data);
    if (change.department || change.year) {
      const history = departmentHistoryEntry(
        db, collegeId, d.id, String(bySecondary ? data.department ?? "" : to.department), name, to.year, now,
      );
      await journal.create(history.ref, history.data);
    }
  }
  await journal.commit();

  // A student's own copy (fee account, open elective, gate pass), for this section's students.
  for (const collection of STUDENT_SECTION_COPIES) {
    for (const d of await getInChunks(out.studentIds, (chunk) => c.collection(collection).where("studentId", "in", chunk))) {
      const data = d.data() as Record<string, unknown>;
      if (data.section !== name || (data.year != null && Number(data.year) !== from.year)) continue;
      const patch = movedFields(data, from, to);
      if (Object.keys(patch).length === 0) continue;
      add(collection);
      await journal.update(d.ref as DocumentReference, patch, data);
    }
  }
  // Students who have left the section keep where they left from - moved with it, so they can be put back.
  for (const [prefix, names] of [
    ["detainedFrom", { department: "detainedFromDepartment", year: "detainedFromYear", courseId: "detainedFromCourseId" }],
    ["discontinuedFrom", { department: "discontinuedFrom.department", year: "discontinuedFrom.year", courseId: "discontinuedFrom.courseId" }],
  ] as const) {
    if (!name || !from.department) break;
    const sectionField = prefix === "detainedFrom" ? "detainedFromSection" : "discontinuedFrom.section";
    for (const d of (await students.where(names.department, "==", from.department).where(sectionField, "==", name).get()).docs) {
      const data = d.data() as Record<string, unknown>;
      const year = valueAt(data, names.year);
      if (year != null && Number(year) !== from.year) continue;
      const patch = movedFields(data, from, to, names);
      if (Object.keys(patch).length === 0) continue;
      add("studentsLeftSection");
      await journal.update(d.ref, patch, data);
    }
  }

  for (const collection of [...SECTION_NAME_COPIES, ...SECTION_ID_ONLY]) {
    for (const d of (await c.collection(collection).where("sectionId", "==", t.sectionId).get()).docs) {
      const data = d.data() as Record<string, unknown>;
      const patch = {
        ...movedFields(data, from, to),
        ...(collection === "facultyAssignmentRequests" ? movedFields(data, from, to, { department: "requestingDepartment" }) : {}),
      };
      delete (patch as { requestingDepartmentId?: unknown }).requestingDepartmentId;
      if (Object.keys(patch).length === 0) continue;
      add(collection);
      await journal.update(d.ref, patch, data);
    }
  }

  // Old semester-scoped teaching assignments name their section as free text (no sectionId): only when no other
  // section of the old department has that name.
  if (name && from.department && from.department !== to.department) {
    const legacy = (await c.collection("teachingAssignments").where("department", "==", from.department).where("section", "==", name).get()).docs
      .filter((d) => !d.get("sectionId"));
    if (legacy.length > 0) {
      const others = (await c.collection("sections").where("department", "==", from.department).where("name", "==", name).get()).docs
        .filter((d) => d.id !== t.sectionId);
      if (others.length > 0) out.legacyAssignmentsAmbiguous = legacy.length;
      else for (const d of legacy) {
        const data = d.data();
        add("legacyTeachingAssignments");
        await journal.update(d.ref, movedFields(data, from, to), data);
      }
    }
  }

  for (const [collection, field] of SECTION_NAME_LISTS) {
    for (const d of (await c.collection(collection).select(field, "departments").get()).docs) {
      const list = d.get(field);
      if (!Array.isArray(list)) continue;
      let changed = false;
      const next = list.map((item: Record<string, unknown>) => {
        if (item?.sectionId !== t.sectionId) return item;
        const patch = movedFields(item, from, to);
        if (Object.keys(patch).length === 0) return item;
        changed = true;
        return { ...item, ...patch };
      });
      if (!changed) continue;
      const patch: Record<string, unknown> = { [field]: next };
      // A feedback form also lists its targets' departments.
      if (collection === "feedbackForms" && Array.isArray(d.get("departments"))) {
        patch.departments = [...new Set(next.map((x) => x.department).filter(Boolean))];
      }
      add(collection);
      await journal.update(d.ref, patch, { [field]: list, departments: d.get("departments") });
    }
  }
  await journal.commit();

  await movePermissions(db, collegeId, t, ids, journal, add);

  const locationId = (await c.get()).get("locationId") as string | undefined;
  if (locationId) {
    for (const collection of SPORTS_SECTION_COPIES) {
      const found = await db.collection("locations").doc(locationId).collection(collection)
        .where("collegeId", "==", collegeId).where("sectionName", "==", name).get();
      for (const d of found.docs) {
        const own = d.get("sectionId") ? d.get("sectionId") === t.sectionId : ids.has(String(d.get("studentId") ?? ""));
        if (!own) continue;
        const data = d.data();
        const patch = movedFields(data, from, to);
        if (Object.keys(patch).length === 0) continue;
        add(collection);
        await journal.update(d.ref, patch, data);
      }
    }
    await journal.commit();
  }
  return out;
}

/** Student Permission requests: their students' department / year, and the "<section>|<year>" keys. */
async function movePermissions(
  db: Firestore, collegeId: string, t: MoveTarget, studentIds: Set<string>, journal: Journal, add: (key: string) => void,
) {
  const { from, to, name } = t;
  const requests = college(db, collegeId).collection("approvalRequests");
  const found = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const d of (await requests.where("payload.sectionKeys", "array-contains", `${name}|${from.year}`).get()).docs) found.set(d.id, d);
  for (const d of await getInChunks([...studentIds], (chunk) => requests.where("payload.studentIds", "array-contains-any", chunk))) {
    found.set(d.id, d as FirebaseFirestore.QueryDocumentSnapshot);
  }
  const patchOf = (data: DocumentData): Record<string, unknown> | null => {
    const students = (data.payload as { students?: PermissionStudent[]; sectionKeys?: string[] } | undefined)?.students;
    if (!Array.isArray(students)) return null;
    let changed = false;
    const next = students.map((s) => {
      if (!s || s.section !== name || Number(s.year) !== from.year || !(studentIds.has(s.id ?? "") || s.department === from.department)) return s;
      const patch = movedFields(s as Record<string, unknown>, from, to);
      if (Object.keys(patch).length === 0) return s;
      changed = true;
      return { ...s, ...patch };
    });
    if (!changed) return null;
    return {
      "payload.students": next,
      ...(Array.isArray(data.payload.sectionKeys) ? { "payload.sectionKeys": [...new Set(next.map((s) => `${s?.section ?? ""}|${s?.year ?? ""}`))] } : {}),
      version: Number(data.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
  };
  const refs = [...found.values()].filter((d) => d.get("kind") === PERMISSION_KIND && patchOf(d.data()));
  if (journal.dry) { refs.forEach(() => add("studentPermissions")); return; }
  for (let i = 0; i < refs.length; i += 100) {
    const slice = refs.slice(i, i + 100).map((d) => d.ref);
    const changed = await db.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...slice);
      let n = 0;
      for (const snap of snaps) {
        const data = snap.data();
        const patch = data ? patchOf(data) : null;
        if (!data || !patch) continue;
        journal.txUpdate(tx, snap.ref, patch, data);
        n++;
      }
      return n;
    });
    for (let k = 0; k < changed; k++) add("studentPermissions");
  }
}

/** What a move would change, without writing anything. */
export function previewSectionMove(db: Firestore, collegeId: string, t: MoveTarget, deptIndex: DepartmentIndex): Promise<MoveResult> {
  return moveRecords(db, collegeId, t, deptIndex, new Journal(db, collegeId, "preview", t.sectionId, true));
}

/** Subjects taught in the section that the new department / year / course does not offer. */
export async function curriculumWarnings(db: Firestore, collegeId: string, t: MoveTarget): Promise<string[]> {
  const c = college(db, collegeId);
  const assignments = (await c.collection("teachingAssignments").where("sectionId", "==", t.sectionId).get()).docs
    .map((d) => d.data() as { subjectId?: string; isPast?: boolean })
    .filter((a) => a.subjectId && !a.isPast);
  const ids = [...new Set(assignments.map((a) => a.subjectId!))];
  if (ids.length === 0) return [];
  const subjects = await db.getAll(...ids.map((id) => c.collection("subjects").doc(id)));
  const departments = [t.to.department, t.to.secondaryDepartment].filter(Boolean);
  return subjects.flatMap((s) => {
    const x = s.data() as { name?: string; department?: string; year?: number; courseId?: string } | undefined;
    if (!x) return [];
    const off = (x.year && x.year !== t.to.year) || (x.courseId && t.to.courseId && x.courseId !== t.to.courseId)
      || (x.department && t.from.department !== t.to.department && x.department === t.from.department && !departments.includes(x.department));
    return off ? [`${x.name ?? "A subject"} is not in the new curriculum.`] : [];
  });
}

/**
 * Step 1, in one transaction: the new identity must be free, its duplicate lock is claimed and the section is marked
 * `pendingMove`. Nothing else is changed yet.
 */
export async function startSectionMove(
  db: Firestore, collegeId: string, sectionId: string,
  move: Omit<PendingMove, "moveId" | "startedAt">,
): Promise<PendingMove> {
  const sections = college(db, collegeId).collection("sections");
  const ref = sections.doc(sectionId);
  const pending: PendingMove = { ...move, moveId: randomUUID(), startedAt: new Date().toISOString() };
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("SECTION_NOT_FOUND");
    if (snap.get("pendingMove") || snap.get("pendingRename")) throw new Error("SECTION_BUSY");
    const name = String(snap.get("name") ?? "");
    const names = [name, move.renameTo ?? name].map((n) => n.toUpperCase());
    const siblings = await tx.get(
      sections.where("department", "==", move.to.department).where("courseId", "==", move.to.courseId).where("year", "==", move.to.year),
    );
    const secondary = move.to.secondaryDepartment.toLowerCase();
    const clash = siblings.docs.some((d) => d.id !== sectionId
      && names.includes(String(d.get("name") ?? "").toUpperCase())
      && String((d.get("secondaryDepartments") as string[] | undefined)?.[0] ?? "").toLowerCase() === secondary);
    if (clash) throw new SectionKeyTakenError();
    await claimSectionKey(tx, db, collegeId, {
      department: move.to.department, courseId: move.to.courseId, year: move.to.year, name, secondaryDepartment: move.to.secondaryDepartment,
    }, ref);
    tx.update(ref, { pendingMove: pending });
    return pending;
  });
}

async function expireCaches(collegeId: string) {
  invalidateSectionRosterCache(collegeId);
  expireSharedTags([sectionCoreTag(collegeId), sectionTodayTag(collegeId)]);
  expireFacultySlots(collegeId);
  await invalidateSectionCountCache(collegeId);
}

/**
 * Runs (or finishes) the move the section is marked with. The section's own identity is written last and the mark
 * cleared with it. Throws on a failure - the mark stays and running it again finishes the job.
 */
export async function runSectionMove(
  db: Firestore, collegeId: string, sectionId: string, deptIndex: DepartmentIndex,
): Promise<{ move: PendingMove; result: MoveResult } | null> {
  const ref = college(db, collegeId).collection("sections").doc(sectionId);
  const snap = await ref.get();
  const move = snap.data()?.pendingMove as PendingMove | undefined;
  if (!move) return null;
  const journal = new Journal(db, collegeId, move.moveId, sectionId, false);
  try {
    const target = { sectionId, ref, name: String(snap.get("name") ?? ""), from: move.from, to: move.to };
    const result = await moveRecords(db, collegeId, target, deptIndex, journal);
    const updates = { ...move.sectionUpdates, updatedAt: new Date() };
    const batch = db.batch();
    const fields = Object.keys(updates);
    batch.set(journal.ref(ref.path, fields), journal.entry(ref.path, fields, snap.data()));
    batch.update(ref, { ...updates, pendingMove: FieldValue.delete() });
    await batch.commit();
    return { move, result };
  } finally {
    // Whatever was written must not be hidden by a cached roster / section view, even when a step failed.
    await expireCaches(collegeId);
  }
}

/** Puts back every value a move replaced, from its journal. */
export async function undoSectionMove(db: Firestore, collegeId: string, moveId: string): Promise<number> {
  const entries = (await college(db, collegeId).collection(MOVE_JOURNAL).where("moveId", "==", moveId).get()).docs;
  let batch = db.batch();
  let ops = 0;
  let sectionRef: DocumentReference | null = null;
  for (const d of entries) {
    const e = d.data() as { path: string; sectionId: string; created?: boolean; before?: { f: string; v: unknown }[]; absent?: string[] };
    const ref = db.doc(e.path);
    sectionRef ??= college(db, collegeId).collection("sections").doc(e.sectionId);
    if (e.created) batch.delete(ref);
    else {
      batch.update(ref, Object.fromEntries([
        ...(e.before ?? []).map((x) => [x.f, x.v] as const),
        ...(e.absent ?? []).map((f) => [f, FieldValue.delete()] as const),
      ]));
    }
    if (++ops >= BATCH_LIMIT) { await batch.commit(); batch = db.batch(); ops = 0; }
  }
  if (sectionRef) {
    batch.update(sectionRef, { pendingMove: FieldValue.delete() });
    ops++;
  }
  if (ops > 0) await batch.commit();
  await expireCaches(collegeId);
  return entries.length;
}
