import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentSemester, resolveSectionCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { CRT_SLOT_KIND } from "@/lib/timetable/overlay";
import { forgetCrtReplacers } from "@/lib/timetable/crtReplace";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { istDateKey } from "@/lib/attendance/istTime";
import { getNoClassReason, sectionsOffOn } from "@/lib/studentAttendance/classDay";
import { CRT_COLLECTION } from "./mirror";
import { addDaysISO, cleanItem, expectedDates, hostOf, planSync, precheckItem, reductionByHost, CRT_TOPIC, type CellSubjectSlot, type CrtIssue, type CrtItem } from "./rules";

// Reads and writes for CRT overlays. The items of a section live in `crtOverlays/{sectionId}`. Each item is turned into
// ONE timetable slot (kind "CRT", same cell as the regular subject, or alone in an empty period) plus ONE assignment -
// non-teaching unless the item says `inTeachingLoad` - both with a deterministic id, so syncing is idempotent. The marker may be faculty OR supporting staff, so the assignment carries
// `markerType` / `markerUid`; its `facultyId` is the marker's own record id (a supporting-staff id is never looked up as
// a faculty record). The subject is a virtual one (id CRT_SUBJECT_ID, no master document), flagged non-teaching.

export const CRT_OVERLAYS = "crtOverlays";
// Not "__crt__": Firestore reserves ids of that form, and every lookup of a subject by id (many routes do one for each
// assignment / slot) throws INVALID_ARGUMENT on it. Periods saved earlier under the old id are moved by
// scripts/fix-crt-subject-id.mjs; the lookups also leave a reserved id out (lib/firestore/reservedIds.ts).
export const CRT_SUBJECT_ID = "crt-overlay";

const collegeRef = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);
export const crtSlotId = (sectionId: string, itemId: string) => `crt_${sectionId}_${itemId}`;
export const crtAssignmentId = (sectionId: string, itemId: string) => `crt_${sectionId}_${itemId}`;

interface SectionInfo { id: string; name: string; department: string; courseId: string; year: number }
export interface CrtContext { section: SectionInfo; semester: number | null; academicYear: string }

export async function loadCrtContext(db: Firestore, collegeId: string, sectionId: string): Promise<CrtContext | null> {
  const snap = await collegeRef(db, collegeId).collection("sections").doc(sectionId).get();
  if (!snap.exists) return null;
  const x = snap.data() as { name: string; department: string; courseId: string; year: number };
  const section: SectionInfo = { id: sectionId, name: x.name, department: x.department, courseId: x.courseId, year: Number(x.year) };
  const [semester, academicYear] = await Promise.all([
    resolveSectionCurrentSemester(db, collegeId, section.courseId, section.year),
    resolveCollegeAcademicYear(db, collegeId),
  ]);
  return { section, semester, academicYear };
}

/** The items saved for this section's CURRENT semester (an earlier semester's record is history). */
export async function loadItems(db: Firestore, collegeId: string, ctx: CrtContext): Promise<CrtItem[]> {
  const snap = await collegeRef(db, collegeId).collection(CRT_OVERLAYS).doc(ctx.section.id).get();
  const d = snap.data() as { semester?: number | null; academicYear?: string; items?: CrtItem[] } | undefined;
  if (!d || !matchesCurrentSemester(d.semester ?? null, ctx.semester) || !matchesCurrentAcademicYear(d.academicYear ?? null, ctx.academicYear)) return [];
  return d.items ?? [];
}

type SlotDoc = CellSubjectSlot & { id: string; day: string; periodNumber: number; semester?: number | null; academicYear?: string | null; crtItemId?: string; subjectName?: string; facultyName?: string };

async function liveSectionSlots(db: Firestore, collegeId: string, ctx: CrtContext): Promise<SlotDoc[]> {
  const snap = await collegeRef(db, collegeId).collection("timetableSlots").where("sectionId", "==", ctx.section.id).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as object) }) as SlotDoc)
    .filter((s) => matchesCurrentSemester(s.semester ?? null, ctx.semester) && matchesCurrentAcademicYear(s.academicYear ?? null, ctx.academicYear));
}

const cellOf = (slots: SlotDoc[], day: string, periodNumber: number) => slots.filter((s) => s.day === day && Number(s.periodNumber) === periodNumber);

export interface CrtView {
  items: (CrtItem & { host?: { subjectName: string; facultyName: string }; hostIssue?: "NONE" | "SEVERAL" })[];
  /** Cells ("MON_3") that hold a subject now - the add form asks the subject questions only for these. */
  subjectCells: string[];
}

export async function describeCrt(db: Firestore, collegeId: string, sectionId: string): Promise<CrtView | null> {
  const ctx = await loadCrtContext(db, collegeId, sectionId);
  if (!ctx) return null;
  const [items, slots] = await Promise.all([loadItems(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const subjectCells = Array.from(new Set(
    slots.filter((s) => s.kind !== "CRT" && s.kind !== "COUNSELLING").map((s) => `${s.day}_${Number(s.periodNumber)}`),
  ));
  return {
    items: items.map((i) => {
      const h = hostOf(cellOf(slots, i.day, i.periodNumber));
      return { ...i, ...(h.host ? { host: { subjectName: (h.host as SlotDoc).subjectName ?? "", facultyName: (h.host as SlotDoc).facultyName ?? "" } } : { hostIssue: h.reason }) };
    }),
    subjectCells,
  };
}

export type AddResult =
  | { ok: true; id: string; warnings: CrtIssue[] }
  | { ok: false; code: string; error: string; issues: CrtIssue[] };

async function saveItems(db: Firestore, collegeId: string, ctx: CrtContext, items: CrtItem[], actorUid: string) {
  await collegeRef(db, collegeId).collection(CRT_OVERLAYS).doc(ctx.section.id).set({
    collegeId, sectionId: ctx.section.id, semester: ctx.semester, academicYear: ctx.academicYear, items, updatedBy: actorUid, updatedAt: new Date(),
  });
}

/** Adds CRT to one or several periods of one day (`periodNumbers`). All or nothing: one refused period saves none. */
export async function addCrtItem(db: Firestore, collegeId: string, sectionId: string, raw: Partial<CrtItem> & { periodNumbers?: number[]; markers?: Pick<CrtItem, "markerType" | "markerId" | "markerUid" | "markerName">[] }, actor: { uid: string; name?: string }): Promise<AddResult> {
  const ctx = await loadCrtContext(db, collegeId, sectionId);
  if (!ctx) return { ok: false, code: "NOT_FOUND", error: "Section not found. It may have been deleted.", issues: [] };
  const { periodNumbers, markers, ...one } = raw;
  const people = markers?.length ? markers : [{ markerType: one.markerType!, markerId: one.markerId!, markerUid: one.markerUid!, markerName: one.markerName ?? "" }];
  const periods = [...new Set(periodNumbers?.length ? periodNumbers : [one.periodNumber])].sort((a, b) => Number(a) - Number(b));
  const slots = await liveSectionSlots(db, collegeId, ctx);
  const overlayRef = collegeRef(db, collegeId).collection(CRT_OVERLAYS).doc(ctx.section.id);
  const { items: added, warnings, blocked } = await db.runTransaction(async (tx) => {
    const oSnap = await tx.get(overlayRef);
    const d = oSnap.data() as { semester?: number | null; academicYear?: string; items?: CrtItem[] } | undefined;
    const curItems = (!d || !matchesCurrentSemester(d.semester ?? null, ctx.semester) || !matchesCurrentAcademicYear(d.academicYear ?? null, ctx.academicYear))
      ? [] : (d.items ?? []);
    const nextAdded: CrtItem[] = [];
    const nextWarnings: CrtIssue[] = [];
    for (const person of people) for (const periodNumber of periods) {
      const id = `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const { item, issues: cleanIssues } = cleanItem({ ...one, ...person, periodNumber, id });
      if (!item) return { items: [], warnings: [], blocked: { code: "INVALID", error: cleanIssues[0]?.message ?? "Check the details and try again.", issues: cleanIssues } };
      const issues = precheckItem(item, cellOf(slots, item.day, item.periodNumber), [...curItems, ...nextAdded]);
      const blocking = issues.find((i) => i.blocking);
      const prefix = people.length > 1 ? `${item.markerName || "Selected person"}, ` : "";
      if (blocking) return { items: [], warnings: [], blocked: { code: blocking.code, error: periods.length > 1 || people.length > 1 ? `${prefix}Period ${item.periodNumber}: ${blocking.message}` : blocking.message, issues } };
      nextAdded.push(item);
      nextWarnings.push(...issues);
    }
    tx.set(overlayRef, {
      collegeId, sectionId: ctx.section.id, semester: ctx.semester, academicYear: ctx.academicYear,
      items: [...curItems, ...nextAdded], updatedAt: new Date(), updatedBy: actor.uid,
    });
    return { items: nextAdded, warnings: nextWarnings, blocked: null };
  });
  if (blocked) return { ok: false, ...blocked };
  await syncCrtSlots(db, collegeId, sectionId, actor);
  const [first] = added;
  const list = periods;
  await writeAuditLogSafe(db, collegeId, {
    action: "CRT_PERIOD_ADDED", performedBy: actor.uid, performedByName: actor.name ?? "", targetId: sectionId,
    details: { sectionName: ctx.section.name, day: first.day, periodNumbers: list, marker: people.map((p) => p.markerName).join(", "), countsForSubject: first.countsForSubject, replacesSubjectLoad: first.replacesSubjectLoad, replacesInTimetable: first.replacesInTimetable === true, inTeachingLoad: first.inTeachingLoad === true },
  });
  for (const p of people) {
    await notify(db, collegeId, p.markerUid, "CRT_PERIOD", "CRT assigned to you",
      `You have been assigned to handle CRT for ${ctx.section.name} on ${first.day}, period${list.length > 1 ? "s" : ""} ${list.join(", ")}.`, p.markerType === "STAFF" ? "/college-staff" : "/panel/mark-attendance");
  }
  return { ok: true, id: first.id, warnings };
}

export async function removeCrtItem(db: Firestore, collegeId: string, sectionId: string, itemId: string, actor: { uid: string; name?: string }): Promise<{ ok: boolean; error?: string }> {
  const ctx = await loadCrtContext(db, collegeId, sectionId);
  if (!ctx) return { ok: false, error: "Section not found. It may have been deleted." };
  const overlayRef = collegeRef(db, collegeId).collection(CRT_OVERLAYS).doc(ctx.section.id);
  const gone = await db.runTransaction(async (tx) => {
    const oSnap = await tx.get(overlayRef);
    const d = oSnap.data() as { semester?: number | null; academicYear?: string; items?: CrtItem[] } | undefined;
    const curItems = (!d || !matchesCurrentSemester(d.semester ?? null, ctx.semester) || !matchesCurrentAcademicYear(d.academicYear ?? null, ctx.academicYear))
      ? [] : (d.items ?? []);
    const found = curItems.find((i) => i.id === itemId);
    if (!found) return null;
    tx.set(overlayRef, {
      collegeId, sectionId: ctx.section.id, semester: ctx.semester, academicYear: ctx.academicYear,
      items: curItems.filter((i) => i.id !== itemId), updatedAt: new Date(), updatedBy: actor.uid,
    });
    return found;
  });
  if (!gone) return { ok: false, error: "CRT period not found. It may have been removed." };
  await syncCrtSlots(db, collegeId, sectionId, actor);
  await writeAuditLogSafe(db, collegeId, {
    action: "CRT_PERIOD_REMOVED", performedBy: actor.uid, performedByName: actor.name ?? "", targetId: sectionId,
    details: { sectionName: ctx.section.name, day: gone.day, periodNumber: gone.periodNumber, marker: gone.markerName },
  });
  return { ok: true };
}

/**
 * Brings the section's CRT slots in line with its items: one slot + one assignment per item, in the item's cell. Safe to
 * run any time. The slot also records which assignment of the regular subject it overlays (`hostAssignmentId`, when the
 * cell holds exactly one subject), refreshed on every run so a republished timetable is followed. Submitted attendance is
 * never touched.
 */
export async function syncCrtSlots(db: Firestore, collegeId: string, sectionId: string, actor: { uid: string; name?: string }): Promise<{ added: number; removed: number; updated: number }> {
  const ctx = await loadCrtContext(db, collegeId, sectionId);
  if (!ctx) return { added: 0, removed: 0, updated: 0 };
  const col = collegeRef(db, collegeId);
  const [items, slots] = await Promise.all([loadItems(db, collegeId, ctx), liveSectionSlots(db, collegeId, ctx)]);
  const existing = slots.filter((s) => (s as { kind?: string }).kind === CRT_SLOT_KIND && s.crtItemId).map((s) => ({ id: s.id, itemId: s.crtItemId! }));
  const plan = planSync(existing, items);
  const deptIndex = await loadDepartmentIndex(db, collegeId);
  const course = await col.collection("courses").doc(ctx.section.courseId).get();
  const courseData = (course.data() ?? {}) as { name?: string; departmentId?: string };

  for (const id of plan.remove) {
    const slot = slots.find((s) => s.id === id);
    await col.collection("timetableSlots").doc(id).delete();
    if (slot?.assignmentId) {
      // A CRT period that was taken off leaves no assignment behind (it listed in Teaching Assignments as if still current).
      // Only one with attendance recorded is kept, retired (isPast), because those sessions point at it.
      const used = await col.collection(CRT_COLLECTION).where("assignmentId", "==", slot.assignmentId).limit(1).get();
      const ref = col.collection("teachingAssignments").doc(slot.assignmentId);
      if (used.empty) await ref.delete().catch(() => undefined);
      else await ref.update({ isPast: true, updatedAt: new Date() }).catch(() => undefined);
    }
  }
  if (plan.remove.length > 0) expireFacultySlots(collegeId); // the markers' shared timetable lists (lib/timetable/facultySlots.ts)

  let added = 0; let updated = 0;
  const now = new Date();
  for (const item of items) {
    const host = hostOf(cellOf(slots, item.day, item.periodNumber).filter((s) => (s as { kind?: string }).kind !== CRT_SLOT_KIND)).host;
    const aid = crtAssignmentId(ctx.section.id, item.id);
    const sid = crtSlotId(ctx.section.id, item.id);
    const exists = existing.some((e) => e.itemId === item.id);
    const assignment = stampDepartmentIds({
      collegeId, facultyId: item.markerId, facultyName: item.markerName, markerUid: item.markerUid, markerType: item.markerType,
      department: ctx.section.department, departmentId: courseData.departmentId, courseId: ctx.section.courseId, courseName: courseData.name ?? "",
      year: ctx.section.year, sectionId: ctx.section.id, sectionName: ctx.section.name,
      subjectId: CRT_SUBJECT_ID, subjectName: CRT_TOPIC, subjectCode: CRT_TOPIC, subjectType: "NON_TEACHING",
      // Off the marker's Teaching Assignments / Teaching Load / resume / individual timetable unless the incharge chose to
      // show it there (`inTeachingLoad`; older items have none, so they stay hidden as before). Every reader of these two
      // flags - the Teaching Load tables, faculty-load, the timetable sheets - follows them, so nothing else changes.
      isNonTeachingLoad: !item.inTeachingLoad, excludeFromResume: !item.inTeachingLoad,
      crt: true, crtItemId: item.id, hoursPerWeek: 1, inTeachingLoad: item.inTeachingLoad === true,
      countsForSubject: item.countsForSubject, replacesSubjectLoad: item.replacesSubjectLoad,
      hostAssignmentId: host ? host.assignmentId : FieldValue.delete(),
      ...(item.fromDate ? { activeFrom: item.fromDate } : {}), ...(item.toDate ? { activeTo: item.toDate } : {}),
      assignedBy: actor.uid, assignedByName: actor.name ?? "CRT", isPast: false, updatedAt: now,
      assignmentAcademicYear: "", assignmentSemester: "", ...(ctx.semester != null ? { timetableSemester: ctx.semester } : {}),
    }, deptIndex);
    await col.collection("teachingAssignments").doc(aid).set({ ...assignment, ...(exists ? {} : { createdAt: now }) }, { merge: true });
    const slot = stampDepartmentIds({
      collegeId, department: ctx.section.department, assignmentId: aid, facultyId: item.markerId, facultyName: item.markerName,
      courseId: ctx.section.courseId, year: ctx.section.year, sectionId: ctx.section.id, subjectId: CRT_SUBJECT_ID, subjectName: CRT_TOPIC,
      day: item.day, periodNumber: item.periodNumber, classroom: null, source: "MANUAL", isPinned: false,
      kind: CRT_SLOT_KIND, replacesInTimetable: item.replacesInTimetable === true, crtItemId: item.id, markerUid: item.markerUid, markerType: item.markerType,
      hostAssignmentId: host ? host.assignmentId : FieldValue.delete(),
      ...(item.fromDate ? { activeFrom: item.fromDate } : {}), ...(item.toDate ? { activeTo: item.toDate } : {}),
      ...(ctx.semester != null ? { semester: ctx.semester } : {}), academicYear: ctx.academicYear, updatedAt: now,
    }, deptIndex);
    await col.collection("timetableSlots").doc(sid).set({ ...slot, ...(exists ? {} : { createdAt: now, replacesFrom: item.fromDate ?? istDateKey(now) }) }, { merge: true });
    if (exists) updated++; else added++;
  }
  forgetCrtReplacers();
  if (items.length > 0) expireFacultySlots(collegeId);
  return { added, removed: plan.remove.length, updated };
}

export type MarkerResult =
  | { ok: true; marker: Pick<CrtItem, "markerType" | "markerId" | "markerUid" | "markerName"> }
  | { ok: false; error: string };

/**
 * The person who will handle CRT, read from their own record - the client only names the record. They need a
 * login (to sign in and mark) and must still be with the college.
 */
export async function resolveMarker(db: Firestore, collegeId: string, markerType: unknown, markerId: unknown): Promise<MarkerResult> {
  if ((markerType !== "FACULTY" && markerType !== "STAFF") || typeof markerId !== "string" || !markerId.trim()) {
    return { ok: false, error: "Select the faculty or supporting staff who will handle CRT." };
  }
  const coll = markerType === "FACULTY" ? "facultyMembers" : "supportingStaff";
  const snap = await collegeRef(db, collegeId).collection(coll).doc(markerId.trim()).get();
  if (!snap.exists) return { ok: false, error: "That person was not found. They may have been removed." };
  const d = snap.data() as { userUid?: string; legalName?: string; displayName?: string; name?: string; status?: string; officeOnly?: unknown };
  if (!d.userUid) return { ok: false, error: "This person has no login yet. Create their login first so they can handle CRT." };
  if (d.status === "RESIGNED" || d.status === "RETIRED") return { ok: false, error: "This person has left the college and cannot be given CRT." };
  if (d.status === "INACTIVE") return { ok: false, error: "This person is inactive and cannot be given CRT." };
  return { ok: true, marker: { markerType, markerId: snap.id, markerUid: d.userUid, markerName: String(d.legalName ?? d.displayName ?? d.name ?? "") } };
}

/**
 * Periods per week each subject assignment of the college gives up to CRT today (see reductionByHost). One query on the
 * college's CRT assignments - normally a handful - so every load report can subtract it.
 */
export async function loadCrtReductions(db: Firestore, collegeId: string, asOf: string = istDateKey()): Promise<Map<string, number>> {
  const snap = await collegeRef(db, collegeId).collection("teachingAssignments").where("crt", "==", true).get();
  return reductionByHost(snap.docs.map((d) => d.data() as Parameters<typeof reductionByHost>[0][number]), asOf);
}

export interface CrtAttendanceRow {
  itemId: string;
  date: string;
  periodNumber: number;
  markerName: string;
  markerType: "FACULTY" | "STAFF";
  countsForSubject: boolean;
  status: "NOT_MARKED" | "DRAFT" | "SUBMITTED" | "NO_CLASS";
  noClassReason?: string;
  presentCount?: number;
  totalStudents?: number;
  absentees?: string[];
  /** The subject's period took these marks as its own attendance. */
  mirrored?: boolean;
  /** Why they were NOT copied onto the subject, when CRT counts for it. */
  mirrorNote?: string;
}

const MAX_RANGE_DAYS = 62;

/**
 * What the HOD / Principal / Timetable Incharge sees: every date a CRT period fell on in [from, to] (up to today), whether
 * it was marked, by whom, and whether the subject took the marks. Periods nobody marked are listed too ("Not marked").
 */
export async function crtAttendanceView(db: Firestore, collegeId: string, sectionId: string, from: string, to: string, today: string = istDateKey()): Promise<{ rows: CrtAttendanceRow[] } | null> {
  const ctx = await loadCrtContext(db, collegeId, sectionId);
  if (!ctx) return null;
  if (to < from) [from, to] = [to, from];
  // A longer range than the page ever asks for is cut, so one request can never read hundreds of sessions.
  if (addDaysISO(from, MAX_RANGE_DAYS) < to) to = addDaysISO(from, MAX_RANGE_DAYS);
  const items = await loadItems(db, collegeId, ctx);
  const wanted = items.flatMap((i) => expectedDates(i, from, to, today).map((date) => ({ item: i, date })));
  if (wanted.length === 0) return { rows: [] };
  const col = collegeRef(db, collegeId);
  const dates = [...new Set(wanted.map((w) => w.date))];
  const [snaps, closed, off] = await Promise.all([
    db.getAll(...wanted.map((w) => col.collection(CRT_COLLECTION).doc(`${crtAssignmentId(sectionId, w.item.id)}_${w.date}_${w.item.periodNumber}`))),
    Promise.all(dates.map(async (d) => [d, await getNoClassReason(db, collegeId, d)] as const)),
    Promise.all(dates.map(async (d) => [d, (await sectionsOffOn(db, collegeId, d, [sectionId])).get(sectionId) ?? null] as const)),
  ]);
  const closedBy = new Map<string, string>();
  for (const [d, r] of [...closed, ...off]) if (r) closedBy.set(d, r);
  const rows = wanted.map(({ item, date }, i): CrtAttendanceRow => {
    const base = { itemId: item.id, date, periodNumber: item.periodNumber, markerName: item.markerName, markerType: item.markerType, countsForSubject: item.countsForSubject };
    const s = snaps[i].exists ? (snaps[i].data() as { status?: string; presentCount?: number; totalStudents?: number; entries?: { name?: string; status?: string | null }[]; mirrorsToAssignmentId?: string; mirrorNote?: string }) : null;
    if (!s) {
      const reason = closedBy.get(date);
      return reason ? { ...base, status: "NO_CLASS", noClassReason: reason } : { ...base, status: "NOT_MARKED" };
    }
    const submitted = s.status === "SUBMITTED";
    return {
      ...base, status: submitted ? "SUBMITTED" : "DRAFT", presentCount: s.presentCount ?? 0, totalStudents: s.totalStudents ?? 0,
      ...(submitted ? { absentees: (s.entries ?? []).filter((e) => e.status === "ABSENT").map((e) => e.name ?? "") } : {}),
      ...(submitted && s.mirrorsToAssignmentId ? { mirrored: true } : {}),
      ...(submitted && !s.mirrorsToAssignmentId && s.mirrorNote ? { mirrorNote: s.mirrorNote } : {}),
    };
  });
  return { rows: rows.sort((a, b) => b.date.localeCompare(a.date) || a.periodNumber - b.periodNumber) };
}
export { MAX_RANGE_DAYS };
