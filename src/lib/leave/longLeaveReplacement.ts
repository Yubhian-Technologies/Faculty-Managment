// Long leave (over 15 days): the HOD names who takes each of the person's teaching assignments, the Timetable Incharge
// of that course and year checks the clashes and applies it (the same move as "Replace Faculty", but classes already
// taken stay with whoever took them), and it is handed back once the leave is over.
// colleges/{c}/longLeaveReplacements/{requestId}_{assignmentId}

import type { Firestore } from "firebase-admin/firestore";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { leaveDateKey } from "@/lib/leave/leaveDayParts";
import { applyOpensOn, replacementStage, type ReplacementStage } from "@/lib/leave/otherGrantRules";
import { colleagues, handoverItems, sourceDepartments, type Colleague } from "@/lib/faculty/transferRequests";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { replaceAssignmentFaculty } from "@/lib/teaching/replaceFaculty";
import { describeCell, findOverlap, loadTimingLookup } from "@/lib/timetable/facultyOverlap";
import { canHodManageAssignment, getHodDepartmentScope } from "@/lib/departments/scope";
import { isTimetableIncharge, isTimetableInchargeAnywhere, timetableInchargeDocId } from "@/lib/departments/timetableIncharge";
import type { DepartmentYearRow } from "@/lib/departments/managedBranches";
import { resolveHodDepartments, resolveUserName } from "@/lib/budget/departmentScope";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import type { LeaveRequest, LongLeaveReplacement } from "@/types/leave";
import type { Department, TeachingAssignment, TimetableIncharge, TimetableSlot } from "@/types";

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);
export const REPLACEMENTS_COL = (collegeId: string, db: Firestore) => col(db, collegeId).collection("longLeaveReplacements");

export interface ReplacementCaller { uid: string; role: string; email?: string; collegeId: string }

export type Result<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

const ID = /^[A-Za-z0-9_-]{1,400}$/;

async function loadRequest(db: Firestore, collegeId: string, id: string): Promise<LeaveRequest | null> {
  if (!ID.test(id)) return null;
  const snap = await REQUESTS_COL(collegeId, db).doc(id).get();
  return snap.exists ? ({ ...(snap.data() as LeaveRequest), id: snap.id }) : null;
}

const datesOf = (r: LeaveRequest) => ({
  fromDate: leaveDateKey(r.fromDate as unknown as Parameters<typeof leaveDateKey>[0]),
  toDate: leaveDateKey(r.toDate as unknown as Parameters<typeof leaveDateKey>[0]),
});

async function replacementsOf(db: Firestore, collegeId: string, requestId: string): Promise<LongLeaveReplacement[]> {
  const snap = await REPLACEMENTS_COL(collegeId, db).where("requestId", "==", requestId).get();
  return snap.docs.map((d) => ({ ...(d.data() as LongLeaveReplacement), id: d.id }));
}

/** The HOD of the person's department, or the Principal / VP. */
async function planScope(db: Firestore, caller: ReplacementCaller, request: LeaveRequest): Promise<{ departments: string[] } | null> {
  if (request.uid === caller.uid) return null;
  if (caller.role === "PRINCIPAL" || caller.role === "VICE_PRINCIPAL") return { departments: request.department ? [request.department] : [] };
  if (caller.role !== "HOD" || !request.department) return null;
  const { scope, names } = await sourceDepartments(db, caller.collegeId, caller.uid);
  return names.includes(request.department) ? { departments: scope.ownDepartmentNames.concat(scope.childDepartmentNames) } : null;
}

export interface PlanRow {
  assignmentId: string;
  label: string;
  toFacultyId: string;
  toFacultyName: string;
  status: LongLeaveReplacement["status"] | "NONE";
  blocked?: string;
}

export interface PlanView {
  requestId: string;
  employeeName: string;
  fromDate: string;
  toDate: string;
  leaveStatus: string;
  rows: PlanRow[];
  colleagues: Colleague[];
}

const labelOf = (r: Pick<LongLeaveReplacement, "subjectName" | "department" | "year" | "sectionName">) =>
  [r.subjectName, r.department, r.year ? `Year ${r.year}` : "", r.sectionName ? `Section ${r.sectionName}` : ""].filter(Boolean).join(" · ");

export interface LongLeaveListItem { requestId: string; employeeName: string; department: string; fromDate: string; toDate: string; status: string }

/** Long leaves of the caller's departments that are still waiting or running: the ones a replacement can be planned for. */
export async function longLeaves(db: Firestore, caller: ReplacementCaller): Promise<LongLeaveListItem[]> {
  const snap = await REQUESTS_COL(caller.collegeId, db).where("isLongLeave", "==", true).get();
  if (snap.empty) return [];
  const depts = caller.role === "HOD" ? await resolveHodDepartments(db, caller.collegeId, caller.uid) : null;
  const today = istDateKey();
  return snap.docs
    .map((d) => ({ ...(d.data() as LeaveRequest), id: d.id }))
    .filter((r) => r.uid !== caller.uid && (!depts || (!!r.department && depts.includes(r.department))))
    .map((r) => ({ requestId: r.id, employeeName: r.employeeName, department: r.department ?? "", ...datesOf(r), status: r.status }))
    .filter((r) => replacementStage("PLANNED", { status: r.status, toDate: r.toDate }, today) !== "HIDDEN")
    .sort((a, b) => a.fromDate.localeCompare(b.fromDate));
}

/** What the HOD sees for one long leave: the person's teaching assignments and who is named for each. */
export async function planView(db: Firestore, caller: ReplacementCaller, requestId: string): Promise<Result<PlanView>> {
  const { collegeId } = caller;
  const request = await loadRequest(db, collegeId, requestId);
  if (!request) return fail(404, "Leave request not found. It may have been deleted.");
  const scope = await planScope(db, caller, request);
  if (!scope) return fail(403, "Only the HOD of this faculty member's department can plan the replacement.");
  if (!request.isLongLeave) return fail(400, "Replacement is only for a leave of more than 15 days.");

  const facultyId = await resolveFacultyMemberId(db, collegeId, request.uid);
  const [{ assignments }, saved, people] = await Promise.all([
    handoverItems(db, collegeId, caller.uid, facultyId, null),
    replacementsOf(db, collegeId, requestId),
    colleagues(db, collegeId, scope.departments, facultyId),
  ]);
  const byAssignment = new Map(saved.filter((r) => r.status !== "CANCELLED").map((r) => [r.assignmentId, r]));
  const rows: PlanRow[] = assignments.map((a) => {
    const r = byAssignment.get(a.id);
    byAssignment.delete(a.id);
    return {
      assignmentId: a.id, label: a.label, toFacultyId: r?.toFacultyId ?? "", toFacultyName: r?.toFacultyName ?? "",
      status: r?.status ?? "NONE", ...(a.blocked ? { blocked: a.blocked } : {}),
    };
  });
  // Already moved: no longer the person's assignment, so it comes from the saved rows.
  for (const r of byAssignment.values()) {
    rows.push({ assignmentId: r.assignmentId, label: labelOf(r), toFacultyId: r.toFacultyId, toFacultyName: r.toFacultyName, status: r.status });
  }
  return {
    ok: true,
    data: { requestId, employeeName: request.employeeName, ...datesOf(request), leaveStatus: request.status, rows, colleagues: people },
  };
}

/** The HOD's picks. An empty faculty removes a pick that isn't applied yet. */
export async function savePlan(
  db: Firestore, caller: ReplacementCaller, requestId: string, picks: { assignmentId: string; toFacultyId: string }[],
): Promise<Result<{ saved: number }>> {
  const { collegeId } = caller;
  const view = await planView(db, caller, requestId);
  if (!view.ok) return view;
  const { data } = view;
  const request = (await loadRequest(db, collegeId, requestId))!;
  const today = istDateKey();
  if (replacementStage("PLANNED", { status: request.status, toDate: data.toDate }, today) === "HIDDEN") {
    return fail(409, "This leave is closed, so no replacement can be planned for it.");
  }

  const rows = new Map(data.rows.map((r) => [r.assignmentId, r]));
  const people = new Map(data.colleagues.map((c) => [c.id, c]));
  const changed = picks.filter((p) => {
    const row = rows.get(p.assignmentId);
    return !row || (row.status !== "APPLIED" && row.status !== "HANDED_BACK" ? row.toFacultyId !== p.toFacultyId : !!p.toFacultyId && row.toFacultyId !== p.toFacultyId);
  });
  for (const p of changed) {
    const row = rows.get(p.assignmentId);
    if (!row) return fail(400, "One of the teaching assignments is no longer with this faculty member. Reload and try again.");
    if (row.status === "APPLIED" || row.status === "HANDED_BACK") return fail(409, `${row.label} is already replaced. Hand it back before choosing someone else.`);
    if (p.toFacultyId && !people.has(p.toFacultyId)) return fail(400, "Select a faculty member of your department.");
  }
  if (!changed.length) return { ok: true, data: { saved: 0 } };

  const facultyId = await resolveFacultyMemberId(db, collegeId, request.uid);
  const [name, refs] = await Promise.all([
    resolveUserName(db, collegeId, caller.uid),
    db.getAll(...changed.map((p) => col(db, collegeId).collection("teachingAssignments").doc(p.assignmentId))),
  ]);
  const now = new Date().toISOString();
  const batch = db.batch();
  const incharges = new Set<string>();
  for (const [i, p] of changed.entries()) {
    const ref = REPLACEMENTS_COL(collegeId, db).doc(`${requestId}_${p.assignmentId}`);
    if (!p.toFacultyId) { batch.set(ref, { status: "CANCELLED" }, { merge: true }); continue; }
    const a = refs[i].data() as TeachingAssignment | undefined;
    if (!a?.sectionId || !a.courseId || a.year == null) return fail(400, "This teaching assignment can't be replaced. Reload and try again.");
    const doc: Omit<LongLeaveReplacement, "id"> = {
      collegeId, requestId, assignmentId: p.assignmentId,
      fromFacultyId: facultyId, fromFacultyName: request.employeeName,
      toFacultyId: p.toFacultyId, toFacultyName: people.get(p.toFacultyId)!.name,
      courseId: a.courseId, year: Number(a.year), sectionId: a.sectionId,
      ...(a.sectionName ? { sectionName: a.sectionName } : {}),
      ...(a.subjectName ? { subjectName: a.subjectName } : {}),
      ...(request.department ? { department: request.department } : {}),
      fromDate: data.fromDate, toDate: data.toDate, status: "PLANNED",
      plannedBy: caller.uid, plannedByName: name || caller.email || "HOD", plannedAt: now,
    };
    batch.set(ref, doc);
    incharges.add(timetableInchargeDocId(a.courseId, Number(a.year)));
  }
  await batch.commit();

  await writeAuditLogSafe(db, collegeId, {
    action: "LONG_LEAVE_REPLACEMENT_PLANNED", performedBy: caller.uid, performedByName: name || caller.email || caller.role,
    targetId: requestId, details: { picks: changed.length },
  });
  for (const id of incharges) {
    const uid = ((await col(db, collegeId).collection("timetableIncharges").doc(id).get()).data() as TimetableIncharge | undefined)?.uid;
    if (!uid || uid === caller.uid) continue;
    await notify(db, collegeId, uid, "LONG_LEAVE_REPLACEMENT", "Long Leave Replacement",
      `${request.employeeName} is on leave from ${dmy(data.fromDate)} to ${dmy(data.toDate)}. Check the replacement faculty's timetable and apply it once the leave is approved.`,
      "/panel/timetable-incharge").catch(() => undefined);
  }
  return { ok: true, data: { saved: changed.length } };
}

export interface ReplacementAction {
  id: string;
  stage: ReplacementStage;
  label: string;
  fromFacultyName: string;
  toFacultyName: string;
  fromDate: string;
  toDate: string;
  opensOn: string;
  courseId: string;
  year: number;
  sectionId: string;
  /** Periods of this subject that the replacement faculty already teaches something else in. */
  conflicts: string[];
  /** The replacement faculty's week. */
  timetable: { day: string; periodNumber: number; subjectName: string; sectionName: string }[];
  periods: string[];
}

/** The replacement faculty's week against this subject's periods. */
async function clashesOf(db: Firestore, collegeId: string, assignmentId: string, toFacultyId: string) {
  const slotsCol = col(db, collegeId).collection("timetableSlots");
  const [mineSnap, theirsSnap] = await Promise.all([
    slotsCol.where("assignmentId", "==", assignmentId).get(),
    slotsCol.where("facultyId", "==", toFacultyId).get(),
  ]);
  const mine = mineSnap.docs.map((d) => d.data() as TimetableSlot);
  const theirs = theirsSnap.docs.map((d) => d.data() as TimetableSlot).filter((s) => s.assignmentId !== assignmentId);
  // Slots carry the section's id only.
  const sectionIds = [...new Set(theirs.map((s) => s.sectionId).filter(Boolean))];
  const sections = sectionIds.length ? await db.getAll(...sectionIds.map((id) => col(db, collegeId).collection("sections").doc(id))) : [];
  const names = new Map(sections.map((s) => [s.id, (s.data()?.name as string | undefined) ?? ""]));
  const sectionOf = (s: TimetableSlot) => names.get(s.sectionId) ?? "";
  const { lookup } = await loadTimingLookup(db, collegeId, [...mine, ...theirs].map((s) => ({ courseId: s.courseId, year: s.year })));
  const conflicts: string[] = [];
  for (const s of mine) {
    const hit = findOverlap(s, theirs, lookup);
    if (hit) conflicts.push(`${describeCell(s, lookup)}: already has ${hit.subjectName ?? "a class"}${sectionOf(hit) ? ` (Section ${sectionOf(hit)})` : ""}`);
  }
  return {
    conflicts,
    periods: mine.map((s) => describeCell(s, lookup)),
    timetable: theirs.map((s) => ({ day: s.day, periodNumber: s.periodNumber, subjectName: s.subjectName ?? "", sectionName: sectionOf(s) })),
  };
}

/** HOD (own assignments), Principal / VP, or the Timetable Incharge of the course and year. */
async function canAct(db: Firestore, caller: ReplacementCaller, r: LongLeaveReplacement): Promise<boolean> {
  if (caller.role === "PRINCIPAL" || caller.role === "VICE_PRINCIPAL") return true;
  if (caller.role !== "HOD") return isTimetableIncharge(db, caller.collegeId, caller.uid, r.courseId, r.year);
  const college = col(db, caller.collegeId);
  const [scope, depts, course] = await Promise.all([
    getHodDepartmentScope(db, caller.collegeId, caller.uid),
    college.collection("departments").get(),
    college.collection("courses").doc(r.courseId).get(),
  ]);
  const all = depts.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
  return canHodManageAssignment(db, caller.collegeId, scope, all, { department: r.department, year: r.year, courseId: r.courseId },
    (course.data() as { catalogId?: string } | undefined)?.catalogId);
}

/** What is waiting on this caller: replacements to apply (with their clashes) and to hand back. */
export async function replacementActions(db: Firestore, caller: ReplacementCaller): Promise<ReplacementAction[]> {
  const { collegeId } = caller;
  const snap = await REPLACEMENTS_COL(collegeId, db).where("status", "in", ["PLANNED", "APPLIED"]).get();
  if (snap.empty) return [];
  if (!["HOD", "PRINCIPAL", "VICE_PRINCIPAL"].includes(caller.role) && !(await isTimetableInchargeAnywhere(db, collegeId, caller.uid))) return [];
  let rows = snap.docs.map((d) => ({ ...(d.data() as LongLeaveReplacement), id: d.id }));
  const allowed = await Promise.all(rows.map((r) => canAct(db, caller, r)));
  rows = rows.filter((_, i) => allowed[i]);
  if (!rows.length) return [];

  const requests = await db.getAll(...[...new Set(rows.map((r) => r.requestId))].map((id) => REQUESTS_COL(collegeId, db).doc(id)));
  const byId = new Map(requests.filter((s) => s.exists).map((s) => [s.id, s.data() as LeaveRequest]));
  const today = istDateKey();
  const out: ReplacementAction[] = [];
  for (const r of rows) {
    const request = byId.get(r.requestId);
    if (!request) continue;
    const dates = datesOf(request);
    const stage = replacementStage(r.status, { status: request.status, toDate: dates.toDate }, today);
    if (stage === "HIDDEN" || stage === "DONE") continue;
    const week = stage === "TO_APPLY" || stage === "WAITING_APPROVAL"
      ? await clashesOf(db, collegeId, r.assignmentId, r.toFacultyId)
      : { conflicts: [], periods: [], timetable: [] };
    out.push({
      id: r.id, stage, label: labelOf(r), fromFacultyName: r.fromFacultyName, toFacultyName: r.toFacultyName,
      ...dates, opensOn: applyOpensOn(dates.fromDate), courseId: r.courseId, year: r.year, sectionId: r.sectionId, ...week,
    });
  }
  return out.sort((a, b) => a.fromDate.localeCompare(b.fromDate) || a.label.localeCompare(b.label));
}

/** APPLY: the replacement takes over the subject. HAND_BACK: it returns to the faculty member who was on leave. */
export async function actOnReplacement(db: Firestore, caller: ReplacementCaller, id: string, action: "APPLY" | "HAND_BACK"): Promise<Result<{ status: string }>> {
  const { collegeId } = caller;
  if (!ID.test(id)) return fail(404, "Replacement not found. It may have been deleted.");
  const ref = REPLACEMENTS_COL(collegeId, db).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return fail(404, "Replacement not found. It may have been deleted.");
  const r = { ...(snap.data() as LongLeaveReplacement), id };
  if (!(await canAct(db, caller, r))) return fail(403, "You are not the Timetable Incharge for this course and year.");
  const request = await loadRequest(db, collegeId, r.requestId);
  if (!request) return fail(404, "Leave request not found. It may have been deleted.");
  const dates = datesOf(request);
  const today = istDateKey();
  const stage = replacementStage(r.status, { status: request.status, toDate: dates.toDate }, today);
  const name = (await resolveUserName(db, collegeId, caller.uid)) || caller.email || caller.role;

  if (action === "APPLY") {
    if (stage === "WAITING_APPROVAL") return fail(409, "The leave is not approved yet.");
    if (stage !== "TO_APPLY") return fail(409, "This replacement can no longer be applied.");
    if (today < applyOpensOn(dates.fromDate)) return fail(409, `This replacement can be applied from ${dmy(applyOpensOn(dates.fromDate))}.`);
    const { conflicts } = await clashesOf(db, collegeId, r.assignmentId, r.toFacultyId);
    if (conflicts.length) return fail(409, `Move the clashing periods first. ${r.toFacultyName} - ${conflicts.join("; ")}.`);
  } else if (stage !== "TO_HAND_BACK" && stage !== "IN_PLACE") {
    return fail(409, "There is nothing to hand back.");
  }

  const current = (await col(db, collegeId).collection("teachingAssignments").doc(r.assignmentId).get()).data() as TeachingAssignment | undefined;
  const holder = action === "APPLY" ? r.fromFacultyId : r.toFacultyId;
  const next = action === "APPLY" ? r.toFacultyId : r.fromFacultyId;
  if (action === "APPLY" && current?.facultyId !== holder) return fail(409, "This teaching assignment was changed by someone else. Choose the replacement again.");
  // Handing back something someone has since reassigned (or removed): nothing to move, only close it.
  const moves = current?.facultyId === holder;
  if (moves) {
    const moved = await replaceAssignmentFaculty({
      db, collegeId, assignmentId: r.assignmentId, newFacultyId: next, keepHistory: true,
      reason: `Long leave of ${r.fromFacultyName} (${dmy(dates.fromDate)} to ${dmy(dates.toDate)})`,
      writer: { uid: caller.uid, name },
    });
    if (!moved.ok) return fail(moved.status, moved.error);
    const what = `${r.subjectName ?? "a subject"}${r.sectionName ? ` (Section ${r.sectionName})` : ""}`;
    if (moved.newUid) await notify(db, collegeId, moved.newUid, "TEACHING_ASSIGNMENT_REPLACED", "You now teach a subject", `You are now the faculty for ${what}, in place of ${moved.fromFacultyName}.`).catch(() => undefined);
    if (moved.oldUid) await notify(db, collegeId, moved.oldUid, "TEACHING_ASSIGNMENT_REPLACED", "Teaching assignment changed", `${moved.toFacultyName} now teaches ${what}.`).catch(() => undefined);
  }

  const status = action === "APPLY" ? "APPLIED" : "HANDED_BACK";
  const at = new Date().toISOString();
  await ref.set(action === "APPLY" ? { status, appliedByName: name, appliedAt: at } : { status, handedBackByName: name, handedBackAt: at }, { merge: true });
  await writeAuditLogSafe(db, collegeId, {
    action: action === "APPLY" ? "LONG_LEAVE_REPLACEMENT_APPLIED" : "LONG_LEAVE_REPLACEMENT_HANDED_BACK",
    performedBy: caller.uid, performedByName: name, targetId: id,
    details: { from: r.fromFacultyName, to: r.toFacultyName, subjectName: r.subjectName ?? "", sectionName: r.sectionName ?? "" },
  });
  return { ok: true, data: { status } };
}
