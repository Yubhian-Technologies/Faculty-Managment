import { FieldValue, type DocumentReference, type Firestore, type Query, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { getInChunks } from "@/lib/firestore/inQuery";
import { claimSectionKey, sectionKeyDocId, SectionKeyTakenError } from "@/lib/sections/sectionKeys";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { expireSharedTags } from "@/lib/cache/sharedCache";
import { sectionCoreTag } from "@/lib/students/sectionCore";
import { sectionTodayTag } from "@/lib/students/sectionToday";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { PERMISSION_KIND } from "@/lib/studentPermissions/types";

// Renaming a section, everywhere (see .claude/rules/section-rename.md).
//
// Students are linked to a section by department + section NAME + year + course (not by its id), and many records keep
// their own copy of the name. A rename therefore has to carry ALL of them, or the renamed section silently loses its
// students, marks, permissions ... Both rename paths use this one engine: Edit Section (sections/[id] PATCH) and a
// department short-code change (lib/departments/sectionCodeRename.ts).
//
// Safe to stop and run again:
//   - the section carries `pendingRename { from, to }` from the start until everything is written;
//   - every step only rewrites values equal to the OLD name, so a second run finds nothing done twice;
//   - the students are written (and committed) BEFORE the section's own name, so a failure never leaves the section
//     under the new name with its students under the old one. A retry finds the students still on the old name.
// Not rewritten on purpose: audit logs, issued fee receipts, certificates and other issued documents, messages already
// sent, and the semester archive snapshots.

/** Collections that keep a COPY of the section name beside the section id (`sectionId` + `sectionName`). */
export const SECTION_NAME_COPIES = [
  "teachingAssignments",
  "facultyAssignmentRequests",
  "timetableDrafts",
  "studentAttendance",
  "studentAttendanceSetAside",
  "crtAttendance",
  "attendanceBroughtForward",
  "midMarksSheets",
  "ceaMarks",
  "internalExamMarks",
  "users",
  "labAttendanceAllocations",
  "longLeaveReplacements",
] as const;

/** Collections that keep the copy inside a list, one entry per class period / section (`[collection, field]`). */
export const SECTION_NAME_LISTS = [
  ["classAdjustments", "legs"],
  ["leaveRequests", "periodSubstitutions"],
  ["midQuestionBanks", "sections"],
  ["feedbackForms", "targets"],
  ["facultyAssignedModules", "modules"],
] as const;

/** Collections that keep a student's own `section` beside `studentId` (rewritten for this section's students). */
export const STUDENT_SECTION_COPIES = ["studentFees", "openElectiveEnrollments", "gatePasses"] as const;

/** Location-wide sports records: `collegeId` + `studentId` + `sectionId` + `sectionName`. */
export const SPORTS_SECTION_COPIES = ["sportsEnrollments", "sportsEventParticipants"] as const;

/**
 * Every type in src/types that has a `sectionName` field, and where the rename handles it - or why it is left alone.
 * `sectionRename.inventory.test.ts` fails on a type that is not listed here, so a new feature cannot forget it.
 */
export const SECTION_NAME_TYPE_COVERAGE: Record<string, string> = {
  CeaMarksSheet: "copies: ceaMarks",
  ClassAdjustmentLeg: "lists: classAdjustments.legs",
  InternalExamMarksBatch: "copies: internalExamMarks",
  MidMarksSheet: "copies: midMarksSheets",
  MidBankSection: "lists: midQuestionBanks.sections",
  StudentAttendanceSession: "copies: studentAttendance / studentAttendanceSetAside / crtAttendance",
  LabAttendanceAllocation: "copies: labAttendanceAllocations",
  FeedbackTarget: "lists: feedbackForms.targets",
  FacultyAssignmentRequest: "copies: facultyAssignmentRequests",
  TimetableDraft: "copies: timetableDrafts",
  TeachingAssignment: "copies: teachingAssignments (+ legacy free-text `section`)",
  FMSUser: "copies: users (older section-bound logins)",
  LongLeaveReplacement: "copies: longLeaveReplacements",
  PeriodSubstitution: "lists: leaveRequests.periodSubstitutions",
  FacultyAssignedModule: "lists: facultyAssignedModules.modules",
  SportsEnrollment: "sports: sportsEnrollments",
  SportsEventParticipant: "sports: sportsEventParticipants",
  // Left alone, with the reason:
  SportsAttendanceEntry: "skip: label rebuilt from the enrollment each time sports attendance is opened",
  LabOccupancyEntry: "skip: computed on read (labs schedule), never stored",
  InternalMark: "skip: no writer",
  TrainingBeneficiarySection: "skip: a faculty profile's record of a past training (an issued document)",
};

/** The rename applied to a stored copy: the name itself, or the shared-year form that ends with it ("BSM-CSD-A" for "CSD-A"). null = leave. */
export function renamedSectionCopy(value: unknown, from: string, to: string): string | null {
  if (typeof value !== "string" || from === to) return null;
  if (value === from) return to;
  return value.endsWith(`-${from}`) ? `${value.slice(0, -from.length)}${to}` : null;
}

/** A list of items: those of `sectionId` get the renamed copy. null = nothing changed. */
export function renamedSectionList<T extends { sectionId?: string; sectionName?: string }>(
  list: unknown,
  plans: ReadonlyMap<string, { from: string; to: string }>,
): T[] | null {
  if (!Array.isArray(list)) return null;
  let changed = false;
  const next = list.map((item: T) => {
    const plan = item && typeof item === "object" ? plans.get(item.sectionId ?? "") : undefined;
    const sectionName = plan ? renamedSectionCopy(item.sectionName, plan.from, plan.to) : null;
    if (!sectionName) return item;
    changed = true;
    return { ...item, sectionName };
  });
  return changed ? next : null;
}

interface PermissionStudent { id?: string; department?: string; section?: string; year?: number }

/**
 * A Student Permission request with students of the renamed section: their `section`, and the "<section>|<year>" keys
 * rebuilt from the students (a same-named section of another department keeps its key). null = nothing to change.
 */
export function renamedPermissionPatch(
  payload: { students?: PermissionStudent[]; sectionKeys?: string[] } | undefined,
  match: { from: string; to: string; year: number; department: string; studentIds: ReadonlySet<string> },
): Record<string, unknown> | null {
  const students = payload?.students;
  if (!Array.isArray(students)) return null;
  let changed = false;
  const next = students.map((s) => {
    const mine = !!s && s.section === match.from && Number(s.year) === match.year
      && (match.studentIds.has(s.id ?? "") || s.department === match.department);
    if (!mine) return s;
    changed = true;
    return { ...s, section: match.to };
  });
  if (!changed) return null;
  const patch: Record<string, unknown> = { "payload.students": next };
  if (Array.isArray(payload?.sectionKeys)) {
    patch["payload.sectionKeys"] = Array.from(new Set(next.map((s) => `${s?.section ?? ""}|${s?.year ?? ""}`)));
  }
  return patch;
}

export interface PendingRename { from: string; to: string; byUid?: string; byName?: string; startedAt: string }

export interface SectionRef {
  id: string;
  ref: DocumentReference;
  name?: string;
  department?: string;
  year?: number;
  courseId?: string;
  secondaryDepartments?: string[];
  pendingRename?: PendingRename;
}

export interface RenamePlan { section: SectionRef; from: string; to: string }

export interface SectionRenameCounts {
  students: number;
  /** Students moved, per section id. */
  studentsBySection: Record<string, number>;
  /** Per collection / step: records rewritten. */
  records: Record<string, number>;
  /** Legacy free-text teaching assignments left alone because another section of the department has the same name. */
  legacyAssignmentsAmbiguous: number;
}

export const totalRecords = (c: SectionRenameCounts) => Object.values(c.records).reduce((a, b) => a + b, 0);

export class SectionRenamePendingError extends Error {
  constructor(readonly pendingTo: string) {
    super("SECTION_RENAME_PENDING");
  }
}

const identityOf = (s: SectionRef, name: string) => ({
  department: s.department ?? "", courseId: s.courseId ?? "", year: s.year ?? 0, name, secondaryDepartment: s.secondaryDepartments?.[0] ?? "",
});

export const sectionRefOf = (d: { id: string; ref: DocumentReference; data(): unknown }): SectionRef => ({ id: d.id, ref: d.ref, ...(d.data() as object) });

/**
 * Step 1 for Edit Section, in one transaction: the new name must be free (the duplicate lock, plus the same check
 * against sections that predate the lock), and the section is marked `pendingRename`. Its own name is not changed yet.
 * Resuming a rename that stopped (same target) is allowed; a different target while one is waiting is refused.
 * Returns the plan, or null when there is nothing to rename.
 */
export async function startSectionRename(
  db: Firestore,
  collegeId: string,
  sectionId: string,
  requestedTo: string,
  actor: { uid: string; name: string },
): Promise<RenamePlan | null> {
  const sections = db.collection("colleges").doc(collegeId).collection("sections");
  const ref = sections.doc(sectionId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("SECTION_NOT_FOUND");
    const section = sectionRefOf(snap);
    const pending = section.pendingRename;
    if (pending && pending.to !== requestedTo) throw new SectionRenamePendingError(pending.to);
    const from = pending?.from ?? section.name ?? "";
    const to = requestedTo;
    if (!from || from === to) return null;

    const siblings = await tx.get(
      sections.where("department", "==", section.department ?? "").where("courseId", "==", section.courseId ?? "").where("year", "==", section.year ?? 0),
    );
    const secondary = (section.secondaryDepartments?.[0] ?? "").toLowerCase();
    const clash = siblings.docs.some((d) => d.id !== sectionId
      && String(d.get("name") ?? "").toUpperCase() === to.toUpperCase()
      && String((d.get("secondaryDepartments") as string[] | undefined)?.[0] ?? "").toLowerCase() === secondary);
    if (clash) throw new SectionKeyTakenError();
    await claimSectionKey(tx, db, collegeId, identityOf(section, to), ref);
    if (!pending) {
      const marker: PendingRename = { from, to, byUid: actor.uid, byName: actor.name, startedAt: new Date().toISOString() };
      tx.update(ref, { pendingRename: marker });
    }
    return { section, from, to };
  });
}

const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);

/** The section's students: those still on the old name and those already moved by an earlier, unfinished run. */
async function sectionStudents(db: Firestore, collegeId: string, p: RenamePlan): Promise<{ onFrom: QueryDocumentSnapshot[]; all: Set<string> }> {
  const s = p.section;
  const scoped = (q: Query) => (s.courseId ? q.where("courseId", "==", s.courseId) : q);
  const students = college(db, collegeId).collection("students");
  const byName = (name: string) => Promise.all(["department", "secondaryDepartment"].map((field) =>
    scoped(students.where(field, "==", s.department ?? "").where("section", "==", name).where("year", "==", s.year ?? 0)).get()));
  const [fromSnaps, toSnaps] = await Promise.all([byName(p.from), byName(p.to)]);
  const onFrom = [...new Map(fromSnaps.flatMap((x) => x.docs).map((d) => [d.id, d])).values()];
  const all = new Set([...onFrom.map((d) => d.id), ...toSnaps.flatMap((x) => x.docs).map((d) => d.id)]);
  return { onFrom, all };
}

const inYear = (value: unknown, year: number | undefined) => value == null || Number(value) === Number(year ?? 0);

/** Core: students (committed first), the records that copy a student's section, students who left it, then the section's own name. */
async function renameCore(db: Firestore, collegeId: string, p: RenamePlan, counts: SectionRenameCounts): Promise<Set<string>> {
  const c = college(db, collegeId);
  const s = p.section;
  const now = new Date();
  const { onFrom, all } = await sectionStudents(db, collegeId, p);

  const students = new ChunkedBatch(db);
  for (const d of onFrom) students.update(d.ref, { section: p.to, updatedAt: now });
  await students.commit();
  counts.students += onFrom.length;
  counts.studentsBySection[s.id] = (counts.studentsBySection[s.id] ?? 0) + onFrom.length;

  const copies = new ChunkedBatch(db);
  const add = (key: string, n = 1) => { counts.records[key] = (counts.records[key] ?? 0) + n; };
  for (const name of STUDENT_SECTION_COPIES) {
    const found = new Map<string, QueryDocumentSnapshot>();
    for (const d of await getInChunks([...all], (chunk) => c.collection(name).where("studentId", "in", chunk))) found.set(d.id, d as QueryDocumentSnapshot);
    // Fee accounts of students no longer in the section are found by department, as the short-code rename always did.
    if (name === "studentFees") {
      const scoped = (q: Query) => (s.courseId ? q.where("courseId", "==", s.courseId) : q);
      for (const d of (await scoped(c.collection(name).where("department", "==", s.department ?? "").where("section", "==", p.from)).get()).docs) found.set(d.id, d);
    }
    for (const d of found.values()) {
      if (d.get("section") !== p.from || !inYear(d.get("year"), s.year)) continue;
      copies.update(d.ref, { section: p.to });
      add(name);
    }
  }
  // Students who have left the section keep where they left from.
  for (const [departmentField, sectionField, yearField] of [
    ["detainedFromDepartment", "detainedFromSection", "detainedFromYear"],
    ["discontinuedFrom.department", "discontinuedFrom.section", "discontinuedFrom.year"],
  ]) {
    const left = await c.collection("students").where(departmentField, "==", s.department ?? "").where(sectionField, "==", p.from).get();
    for (const d of left.docs) {
      if (!inYear(d.get(yearField), s.year)) continue;
      copies.update(d.ref, { [sectionField]: p.to });
      add("studentsLeftSection");
    }
  }
  await copies.commit();

  // Last: the section's own name and the duplicate lock of the new name.
  await s.ref.update({ name: p.to, updatedAt: now });
  await c.collection("sectionKeys").doc(sectionKeyDocId(identityOf(s, p.to))).set({ sectionId: s.id, updatedAt: now });
  return all;
}

/** Records that copy the name beside the section id, legacy free-text assignments, Student Permissions and sports. */
async function renameCopies(db: Firestore, collegeId: string, p: RenamePlan, studentIds: Set<string>, counts: SectionRenameCounts): Promise<void> {
  const c = college(db, collegeId);
  const s = p.section;
  const batch = new ChunkedBatch(db);
  const add = (key: string, n = 1) => { counts.records[key] = (counts.records[key] ?? 0) + n; };

  for (const name of SECTION_NAME_COPIES) {
    for (const d of (await c.collection(name).where("sectionId", "==", s.id).get()).docs) {
      const next = renamedSectionCopy(d.get("sectionName"), p.from, p.to);
      if (next) { batch.update(d.ref, { sectionName: next }); add(name); }
    }
  }

  // Old semester-scoped teaching assignments name their section as free text (no sectionId), so they match a
  // department's section by name alone - only rewritten when no other section of the department has that name.
  const legacy = (await c.collection("teachingAssignments").where("department", "==", s.department ?? "").where("section", "==", p.from).get()).docs
    .filter((d) => !d.get("sectionId"));
  if (legacy.length > 0) {
    const sameName = (await c.collection("sections").where("department", "==", s.department ?? "").where("name", "in", [p.from, p.to]).get()).docs
      .filter((d) => d.id !== s.id);
    if (sameName.length === 0) for (const d of legacy) { batch.update(d.ref, { section: p.to }); add("legacyTeachingAssignments"); }
    else counts.legacyAssignmentsAmbiguous += legacy.length;
  }
  await batch.commit();

  // Student Permissions: the class in-charge register and On Duty find a request by its students' section. Found by
  // the section key, and by the section's students (a request raised before the key existed has no `sectionKeys`).
  const requests = c.collection("approvalRequests");
  const found = new Map<string, QueryDocumentSnapshot>();
  for (const d of (await requests.where("payload.sectionKeys", "array-contains", `${p.from}|${s.year ?? 0}`).get()).docs) found.set(d.id, d);
  for (const d of await getInChunks([...studentIds], (chunk) => requests.where("payload.studentIds", "array-contains-any", chunk))) found.set(d.id, d as QueryDocumentSnapshot);
  const permissions = [...found.values()].filter((d) => d.get("kind") === PERMISSION_KIND);
  const match = { from: p.from, to: p.to, year: Number(s.year ?? 0), department: s.department ?? "", studentIds };
  for (let i = 0; i < permissions.length; i += 100) {
    const slice = permissions.slice(i, i + 100).map((d) => d.ref);
    add("studentPermissions", await db.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...slice);
      let changed = 0;
      for (const snap of snaps) {
        if (!snap.exists) continue;
        const data = snap.data() as { payload?: { students?: PermissionStudent[]; sectionKeys?: string[] }; version?: number };
        const patch = renamedPermissionPatch(data.payload, match);
        if (!patch) continue;
        tx.update(snap.ref, { ...patch, version: (data.version ?? 0) + 1, updatedAt: new Date().toISOString() });
        changed++;
      }
      return changed;
    }));
  }

  // Sports (kept per location).
  const locationId = (await c.get()).get("locationId") as string | undefined;
  if (locationId) {
    const sports = new ChunkedBatch(db);
    for (const name of SPORTS_SECTION_COPIES) {
      const docs = (await db.collection("locations").doc(locationId).collection(name).where("collegeId", "==", collegeId).where("sectionName", "==", p.from).get()).docs;
      for (const d of docs) {
        const own = d.get("sectionId") ? d.get("sectionId") === s.id : studentIds.has(String(d.get("studentId") ?? ""));
        if (own) { sports.update(d.ref, { sectionName: p.to }); add(name); }
      }
    }
    await sports.commit();
  }
}

/** Lists (one scan of each collection for all the sections being renamed). */
async function renameLists(db: Firestore, collegeId: string, plans: RenamePlan[], counts: SectionRenameCounts): Promise<void> {
  const byId = new Map(plans.map((p) => [p.section.id, { from: p.from, to: p.to }]));
  const batch = new ChunkedBatch(db);
  for (const [name, field] of SECTION_NAME_LISTS) {
    for (const d of (await college(db, collegeId).collection(name).select(field).get()).docs) {
      const next = renamedSectionList(d.get(field), byId);
      if (next) { batch.update(d.ref, { [field]: next }); counts.records[name] = (counts.records[name] ?? 0) + 1; }
    }
  }
  await batch.commit();
}

function expireCaches(collegeId: string): void {
  invalidateSectionRosterCache(collegeId);
  expireSharedTags([sectionCoreTag(collegeId), sectionTodayTag(collegeId)]);
  expireFacultySlots(collegeId);
}

/**
 * Renames the sections of `plans` everywhere (steps 2-4). Marks each section `pendingRename` first when it is not
 * already, and clears the mark only when everything is written. Throws on a failure - the mark stays, and running the
 * same plans again finishes the job.
 */
export async function applySectionRenames(
  db: Firestore,
  collegeId: string,
  plans: RenamePlan[],
  actor?: { uid: string; name: string },
): Promise<SectionRenameCounts> {
  const counts: SectionRenameCounts = { students: 0, studentsBySection: {}, records: {}, legacyAssignmentsAmbiguous: 0 };
  const live = plans.filter((p) => p.from && p.to && p.from !== p.to);
  if (live.length === 0) return counts;

  for (const p of live) {
    if (p.section.pendingRename?.to === p.to) continue;
    const marker: PendingRename = { from: p.from, to: p.to, ...(actor ? { byUid: actor.uid, byName: actor.name } : {}), startedAt: new Date().toISOString() };
    await p.section.ref.update({ pendingRename: marker });
  }
  try {
    for (const p of live) {
      const studentIds = await renameCore(db, collegeId, p, counts);
      await renameCopies(db, collegeId, p, studentIds, counts);
    }
    await renameLists(db, collegeId, live, counts);
    for (const p of live) await p.section.ref.update({ pendingRename: FieldValue.delete() });
  } finally {
    // Whatever was written must not be hidden by a cached roster / section view, even when a step failed.
    expireCaches(collegeId);
  }
  return counts;
}

/** Finishes a rename that stopped: the section's own `pendingRename`. null when nothing is waiting. */
export async function resumeSectionRename(db: Firestore, collegeId: string, sectionId: string): Promise<{ plan: RenamePlan; counts: SectionRenameCounts } | null> {
  const snap = await college(db, collegeId).collection("sections").doc(sectionId).get();
  if (!snap.exists) return null;
  const section = sectionRefOf(snap);
  const pending = section.pendingRename;
  if (!pending) return null;
  const plan = { section, from: pending.from, to: pending.to };
  return { plan, counts: await applySectionRenames(db, collegeId, [plan]) };
}
