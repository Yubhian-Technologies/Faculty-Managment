import type { Firestore, Transaction } from "firebase-admin/firestore";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { isFacultyAvailable } from "@/types/core";
import type {
  ActionRound, Meeting, MeetingAction, MeetingConfig, MeetingPerson, MeetingRecord, MeetingStatus, RecordItem,
  SectionValue,
} from "@/types/meeting";
import {
  actionCapabilities, canReviewAction, canViewMeeting, capabilitiesFor, isCoordinator, isLeadership, isMeetingHod, planList,
  type Actor, type Capabilities, type ListParams,
} from "./access";
import {
  canAddActions, canCloseMeeting, canReplan, canWriteRecord, cleanAction, cleanConfig, cleanDecision, cleanPlan, cleanRecord, cleanRequest,
  clip, coordinatorChangeError, DEFAULT_CONFIG, isLate, LIMITS, nextActionStatus, nextMeetingStatus, shouldClose,
} from "./rules";

// Firestore side of HOD meetings (types/meeting.ts). Every function takes the database, so it runs on the real
// Admin SDK in the routes and on the in-memory fake in tests. Writes that change state run in a transaction that
// re-reads the document, so two people acting at once can never both succeed (first one wins, the other gets a 409).
// Nothing here sends a notification or an audit entry: functions return them in an Outcome and the route publishes them
// (lib/meetings/publish.ts), which keeps these rules testable and a failed notification from undoing a saved change.

export class MeetingError extends Error {
  constructor(readonly status: number, message: string, readonly code: string = "ERROR") {
    super(message);
  }
}
const notFound = () => new MeetingError(404, "Meeting not found. It may have been deleted.", "NOT_FOUND");
const forbidden = (message: string) => new MeetingError(403, message, "FORBIDDEN");
const conflict = (message: string, code: string) => new MeetingError(409, message, code);
const invalid = (message: string) => new MeetingError(400, message, "INVALID");

export interface Notice { toUids?: string[]; toRoles?: string[]; type: string; title: string; message: string; link: string }
export interface AuditNote { action: string; targetId: string; details: Record<string, unknown> }
export interface Outcome<T> { data: T; notices: Notice[]; audits: AuditNote[] }
export interface Ctx { today: string; now: Date }

const MAX_ACTIONS_PER_MEETING = 200;
const MAX_ROUNDS = 50;
const MAX_HISTORY = 100;

/* ---------- paths ---------- */

const collegeRef = (db: Firestore, c: string) => db.collection("colleges").doc(c);
export const meetingsCol = (db: Firestore, c: string) => collegeRef(db, c).collection("meetings");
export const actionsCol = (db: Firestore, c: string) => collegeRef(db, c).collection("meetingActions");
const recordRef = (db: Firestore, c: string, id: string) => meetingsCol(db, c).doc(id).collection("record").doc("main");
const configRef = (db: Firestore, c: string) => collegeRef(db, c).collection("settings").doc("meetingConfig");

export const linkFor = (role: "HOD" | "LEADERSHIP" | "FACULTY", id: string) =>
  role === "HOD" ? `/hod/meetings/${id}` : role === "LEADERSHIP" ? `/principal/meetings/${id}` : `/panel/meetings/${id}`;

/* ---------- mapping documents to API shapes ---------- */

function iso(v: unknown): string | undefined {
  const t = v as { toDate?: () => Date } | Date | string | undefined;
  if (!t) return undefined;
  if (typeof t === "string") return t;
  return (t instanceof Date ? t : t.toDate?.())?.toISOString();
}

export function toMeeting(id: string, d: FirebaseFirestore.DocumentData): Meeting {
  return {
    id, typeId: d.typeId ?? "", typeName: d.typeName ?? "", title: d.title ?? "", purpose: d.purpose ?? "",
    date: d.date, startTime: d.startTime ?? "", endTime: d.endTime ?? "", mode: d.mode === "ONLINE" ? "ONLINE" : "IN_PERSON",
    venue: d.venue ?? "", link: d.link ?? "", extra: d.extra ?? {}, agenda: d.agenda ?? [],
    departmentId: d.departmentId ?? "", departmentName: d.departmentName ?? "", hodUid: d.hodUid ?? "", hodName: d.hodName ?? "",
    requestedTo: d.requestedTo ?? ["PRINCIPAL", "VICE_PRINCIPAL"], status: d.status as MeetingStatus, rev: d.rev ?? 0,
    decision: d.decision ? { ...d.decision, at: iso(d.decision.at) } : undefined,
    proposal: d.proposal ? { ...d.proposal, at: iso(d.proposal.at) } : undefined,
    coordinator: d.coordinator, coordinatorUid: d.coordinatorUid, participants: d.participants ?? [],
    participantUids: d.participantUids ?? [], coordinatorHistory: d.coordinatorHistory ?? [],
    actionTotal: d.actionTotal ?? 0, actionDone: d.actionDone ?? 0, actionAwaiting: d.actionAwaiting ?? 0,
    createdAt: iso(d.createdAt), updatedAt: iso(d.updatedAt), heldAt: iso(d.heldAt), closedAt: iso(d.closedAt),
  };
}

export function toAction(id: string, d: FirebaseFirestore.DocumentData): MeetingAction {
  return {
    id, meetingId: d.meetingId, meetingTitle: d.meetingTitle ?? "", departmentName: d.departmentName ?? "", title: d.title ?? "",
    details: d.details ?? "", responsibility: d.responsibility ?? "", deadline: d.deadline, assigneeUid: d.assigneeUid,
    assigneeName: d.assigneeName ?? "", assignedByUid: d.assignedByUid ?? "", assignedByName: d.assignedByName ?? "",
    mappings: d.mappings ?? [], linkedItemIds: d.linkedItemIds ?? [], status: d.status, rounds: d.rounds ?? [], rev: d.rev ?? 0,
    createdAt: iso(d.createdAt), updatedAt: iso(d.updatedAt),
  };
}

export function toRecord(d: FirebaseFirestore.DocumentData | undefined): MeetingRecord | null {
  if (!d) return null;
  return {
    sections: d.sections ?? {}, attendance: d.attendance ?? {}, status: d.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT", rev: d.rev ?? 0,
    updatedAt: iso(d.updatedAt), updatedByName: d.updatedByName, submittedAt: iso(d.submittedAt), submittedByName: d.submittedByName,
  };
}

/** Everyone named on the meeting, uid -> name (HOD, coordinator, faculty). */
export function peopleOf(m: Pick<Meeting, "hodUid" | "hodName" | "coordinator" | "participants">): Map<string, string> {
  const map = new Map<string, string>([[m.hodUid, m.hodName]]);
  if (m.coordinator) map.set(m.coordinator.uid, m.coordinator.name);
  for (const p of m.participants) map.set(p.uid, p.name);
  return map;
}

/** Who may be given an action item: the coordinator and the faculty (not the HOD). */
export const assignableUids = (m: Pick<Meeting, "coordinator" | "participants">): Set<string> =>
  new Set([...(m.coordinator ? [m.coordinator.uid] : []), ...m.participants.map((p) => p.uid)]);

const everyone = (m: Meeting, except?: string) => m.participantUids.filter((u) => u !== except);

/* ---------- configuration ---------- */

export async function loadConfig(db: Firestore, c: string): Promise<MeetingConfig> {
  const d = (await configRef(db, c).get()).data() as Partial<MeetingConfig> | undefined;
  return {
    types: d?.types?.length ? d.types : DEFAULT_CONFIG.types,
    sections: d?.sections?.length ? d.sections : DEFAULT_CONFIG.sections,
    rev: d?.rev ?? 0,
  };
}

export async function saveConfig(db: Firestore, c: string, actor: Actor, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingConfig>> {
  if (!isLeadership(actor)) throw forbidden("Only the Principal or Vice Principal can change the meeting setup.");
  const cleaned = cleanConfig(body);
  if (typeof cleaned === "string") throw invalid(cleaned);
  const ref = configRef(db, c);
  const data = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const rev = (snap.data()?.rev as number | undefined) ?? 0;
    if (body.rev !== rev) throw conflict("The meeting setup was changed elsewhere. Reload the page and try again.", "STALE");
    tx.set(ref, { ...cleaned, rev: rev + 1, updatedAt: ctx.now, updatedBy: actor.uid, updatedByName: actor.name });
    return { types: cleaned.types, sections: cleaned.sections, rev: rev + 1 };
  });
  return { data, notices: [], audits: [{ action: "MEETING_CONFIG_CHANGED", targetId: "meetingConfig", details: { types: data.types.length, sections: data.sections.length } }] };
}

/* ---------- faculty lookup ---------- */

/** uid -> display name for active faculty of `departmentName` with a login; throws naming how many don't qualify. */
export async function resolveFaculty(db: Firestore, c: string, uids: string[], departmentName: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(uids)];
  for (let i = 0; i < unique.length; i += 30) {
    const snap = await collegeRef(db, c).collection("facultyMembers").where("userUid", "in", unique.slice(i, i + 30)).get();
    for (const doc of snap.docs) {
      const f = doc.data() as { userUid?: string; department?: string; status?: string; legalName?: string; honorific?: string };
      const name = facultyDisplayName(f);
      if (f.userUid && name && f.department === departmentName && isFacultyAvailable(f.status)) out.set(f.userUid, name);
    }
  }
  const missing = unique.filter((u) => !out.has(u)).length;
  if (missing) throw invalid(`${missing} selected ${missing === 1 ? "person is" : "people are"} not active faculty of ${departmentName} with a login.`);
  return out;
}

/** The active faculty of a department with a login, for the HOD's pickers. */
export async function listDepartmentFaculty(db: Firestore, c: string, departmentName: string): Promise<MeetingPerson[]> {
  const snap = await collegeRef(db, c).collection("facultyMembers").where("department", "==", departmentName).get();
  const out: MeetingPerson[] = [];
  for (const doc of snap.docs) {
    const f = doc.data() as { userUid?: string; status?: string; legalName?: string; honorific?: string };
    const name = facultyDisplayName(f);
    if (f.userUid && name && isFacultyAvailable(f.status)) out.push({ uid: f.userUid, name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- request, decision, proposal, cancel ---------- */

export async function createMeeting(
  db: Firestore, c: string, actor: Actor, dept: { id: string; name: string }, body: Record<string, unknown>, ctx: Ctx,
): Promise<Outcome<Meeting>> {
  if (actor.role !== "HOD") throw forbidden("Only an HOD can request a meeting.");
  if (!actor.departmentIds.includes(dept.id)) throw forbidden("You can request a meeting only for a department you head.");
  const config = await loadConfig(db, c);
  const clean = cleanRequest(body, config.types, ctx.today);
  if (typeof clean === "string") throw invalid(clean);
  const ref = meetingsCol(db, c).doc();
  const doc = {
    ...clean, departmentId: dept.id, departmentName: dept.name, hodUid: actor.uid, hodName: actor.name,
    requestedTo: ["PRINCIPAL", "VICE_PRINCIPAL"], status: "REQUESTED", rev: 1, participants: [], participantUids: [actor.uid],
    coordinatorHistory: [], actionTotal: 0, actionDone: 0, actionAwaiting: 0, createdAt: ctx.now, updatedAt: ctx.now,
  };
  await ref.set(doc);
  return {
    data: toMeeting(ref.id, doc),
    notices: [{
      toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"], type: "MEETING_REQUESTED", title: "Meeting Request",
      message: `${actor.name} (${dept.name}) requested a meeting on ${clean.date}: ${clean.title}.`, link: linkFor("LEADERSHIP", ref.id),
    }],
    audits: [{ action: "MEETING_REQUESTED", targetId: ref.id, details: { title: clean.title, date: clean.date, department: dept.name } }],
  };
}

async function loadMeetingTx(tx: Transaction, ref: FirebaseFirestore.DocumentReference): Promise<Meeting> {
  const snap = await tx.get(ref);
  if (!snap.exists) throw notFound();
  return toMeeting(snap.id, snap.data()!);
}

/** Principal / VP decision. The first decision wins; whoever comes second gets a 409. */
export async function decideMeeting(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  if (!isLeadership(actor)) throw forbidden("Only the Principal or Vice Principal can decide a meeting request.");
  const d = cleanDecision(body, ctx.today);
  if (typeof d === "string") throw invalid(d);
  const ref = meetingsCol(db, c).doc(id);
  const meeting = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    const next = nextMeetingStatus(d.decision, cur.status);
    if (!next) {
      throw conflict(`This request is no longer waiting for a decision${cur.decision ? ` (already decided by ${cur.decision.byName})` : ""}.`, "ALREADY_DECIDED");
    }
    const at = ctx.now.toISOString();
    const patch: Record<string, unknown> = { status: next, rev: cur.rev + 1, updatedAt: ctx.now };
    if (d.decision === "PROPOSE") patch.proposal = { date: d.date, startTime: d.startTime, byUid: actor.uid, byName: actor.name, at, remark: d.remark };
    else patch.decision = { decision: d.decision, byUid: actor.uid, byName: actor.name, at, remark: d.remark };
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  const verb = d.decision === "ACCEPT" ? "accepted" : d.decision === "DECLINE" ? "declined" : "proposed another time for";
  return {
    data: meeting,
    notices: [{
      toUids: [meeting.hodUid], type: "MEETING_DECIDED",
      title: `Meeting Request ${d.decision === "ACCEPT" ? "Accepted" : d.decision === "DECLINE" ? "Declined" : "Needs a New Time"}`,
      message: `${actor.name} ${verb} "${meeting.title}"${d.decision === "PROPOSE" ? `: ${d.date} at ${d.startTime}` : ""}${d.remark ? `. ${d.remark}` : "."}`, link: linkFor("HOD", id),
    }],
    audits: [{ action: "MEETING_DECIDED", targetId: id, details: { decision: d.decision, remark: d.remark } }],
  };
}

/** The HOD answers a proposed new time: accept it (the meeting moves) or withdraw the request. */
export async function answerProposal(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  const accept = body.accept === true;
  const reason = clip(body.reason, LIMITS.reason);
  if (!accept && !reason) throw invalid("Enter the reason for withdrawing the request.");
  const ref = meetingsCol(db, c).doc(id);
  const meeting = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor)) throw forbidden("Only the HOD of this department can answer a proposed time.");
    const proposal = cur.proposal;
    const next = nextMeetingStatus(accept ? "CONFIRM_PROPOSAL" : "CANCEL", cur.status);
    if (!next || cur.status !== "RESCHEDULE_PROPOSED" || !proposal) throw conflict("There is no proposed time to answer.", "NO_PROPOSAL");
    const patch: Record<string, unknown> = { status: next, rev: cur.rev + 1, updatedAt: ctx.now };
    if (accept) {
      patch.date = proposal.date;
      patch.startTime = proposal.startTime;
      if (cur.endTime && cur.endTime <= proposal.startTime) patch.endTime = "";
    } else {
      patch.cancelReason = reason;
      patch.cancelledAt = ctx.now;
      patch.cancelledByName = actor.name;
    }
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  return {
    data: meeting,
    notices: [{
      toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"], type: "MEETING_DECIDED", title: accept ? "Proposed Time Accepted" : "Meeting Request Withdrawn",
      message: accept ? `${actor.name} accepted the new time for "${meeting.title}": ${meeting.date} at ${meeting.startTime}.` : `${actor.name} withdrew "${meeting.title}": ${reason}`,
      link: linkFor("LEADERSHIP", id),
    }],
    audits: [{ action: accept ? "MEETING_DECIDED" : "MEETING_CANCELLED", targetId: id, details: { proposalAnswer: accept ? "ACCEPT" : "WITHDRAW", reason } }],
  };
}

export async function cancelMeeting(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  const reason = clip(body.reason, LIMITS.reason);
  if (!reason) throw invalid("Enter the reason for cancelling.");
  const ref = meetingsCol(db, c).doc(id);
  const { meeting, before } = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor)) throw forbidden("Only the HOD of this department can cancel the meeting.");
    const next = nextMeetingStatus("CANCEL", cur.status);
    if (!next) throw conflict("This meeting can no longer be cancelled.", "BAD_STATE");
    if (cur.actionTotal > 0) throw conflict("This meeting already has action items. Remove them first.", "HAS_ACTIONS");
    const patch = { status: next, rev: cur.rev + 1, updatedAt: ctx.now, cancelReason: reason, cancelledAt: ctx.now, cancelledByName: actor.name };
    tx.update(ref, patch);
    return { meeting: toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData), before: cur.status };
  });
  const waitingOnLeadership = before === "REQUESTED" || before === "RESCHEDULE_PROPOSED";
  return {
    data: meeting,
    notices: [{
      ...(waitingOnLeadership ? { toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"] } : { toUids: everyone(meeting, actor.uid) }),
      type: "MEETING_CANCELLED", title: "Meeting Cancelled", message: `${actor.name} cancelled "${meeting.title}" (${meeting.date}): ${reason}`,
      link: waitingOnLeadership ? linkFor("LEADERSHIP", id) : linkFor("FACULTY", id),
    }],
    audits: [{ action: "MEETING_CANCELLED", targetId: id, details: { reason, from: before } }],
  };
}

/* ---------- planning: coordinator + faculty ---------- */

export async function planMeeting(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  const plan = cleanPlan(body);
  if (typeof plan === "string") throw invalid(plan);
  const ref = meetingsCol(db, c).doc(id);
  const pre = await ref.get();
  if (!pre.exists) throw notFound();
  const m0 = toMeeting(id, pre.data()!);
  if (!isMeetingHod(m0, actor)) throw forbidden("Only the HOD of this department can plan the meeting.");

  const facultyUids = plan.participantUids.filter((u) => u !== m0.hodUid);
  const names = await resolveFaculty(db, c, [plan.coordinatorUid, ...facultyUids], m0.departmentName);
  const coordinator: MeetingPerson = { uid: plan.coordinatorUid, name: names.get(plan.coordinatorUid)! };
  const participants: MeetingPerson[] = facultyUids.filter((u) => u !== plan.coordinatorUid).map((uid) => ({ uid, name: names.get(uid)! }));
  const participantUids = [...new Set([m0.hodUid, coordinator.uid, ...participants.map((p) => p.uid)])];

  const { cur, meeting, changed, removed } = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!canReplan(cur.status)) throw conflict("This meeting can no longer be planned.", "BAD_STATE");
    const next = cur.status === "HELD" ? "HELD" : nextMeetingStatus("PLAN", cur.status);
    if (!next) throw conflict("This meeting can no longer be planned.", "BAD_STATE");
    const reasonError = coordinatorChangeError(cur.coordinator?.uid, coordinator.uid, plan.reason);
    if (reasonError) throw invalid(reasonError);

    // Someone leaving the meeting must not leave unfinished action items behind.
    const removed = cur.participantUids.filter((u) => !participantUids.includes(u));
    if (removed.length) {
      const open = (await tx.get(actionsCol(db, c).where("meetingId", "==", id))).docs
        .map((d) => d.data() as { assigneeUid: string; assigneeName: string; status: string })
        .filter((a) => removed.includes(a.assigneeUid) && a.status !== "ACCEPTED");
      if (open.length) throw conflict(`Reassign or finish the action items of ${[...new Set(open.map((a) => a.assigneeName))].join(", ")} before removing them.`, "HAS_OPEN_ACTIONS");
    }

    const changed = !cur.coordinator || cur.coordinator.uid !== coordinator.uid;
    const history = changed
      ? [...cur.coordinatorHistory, {
          at: ctx.now.toISOString(), byUid: actor.uid, byName: actor.name, fromUid: cur.coordinator?.uid ?? null, fromName: cur.coordinator?.name ?? null,
          toUid: coordinator.uid, toName: coordinator.name, reason: plan.reason || "Assigned",
        }].slice(-MAX_HISTORY)
      : cur.coordinatorHistory;
    const patch = {
      status: next, coordinator, coordinatorUid: coordinator.uid, participants, participantUids, coordinatorHistory: history,
      rev: cur.rev + 1, updatedAt: ctx.now,
    };
    tx.update(ref, patch);
    return { cur, meeting: toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData), changed, removed };
  });

  const notices: Notice[] = [];
  if (changed) {
    notices.push({ toUids: [coordinator.uid], type: "MEETING_COORDINATOR_CHANGED", title: "You Are the Meeting Coordinator", message: `${actor.name} made you coordinator of "${meeting.title}" on ${meeting.date}.`, link: linkFor("FACULTY", id) });
    const old = cur.coordinator;
    if (old && participantUids.includes(old.uid)) {
      notices.push({ toUids: [old.uid], type: "MEETING_COORDINATOR_CHANGED", title: "No Longer the Coordinator", message: `${actor.name} replaced you as coordinator of "${meeting.title}": ${plan.reason}`, link: linkFor("FACULTY", id) });
    }
  }
  const added = participants.filter((p) => !cur.participantUids.includes(p.uid)).map((p) => p.uid);
  if (added.length) notices.push({ toUids: added, type: "MEETING_PLANNED", title: "Added to a Meeting", message: `${actor.name} added you to "${meeting.title}" on ${meeting.date} at ${meeting.startTime}.`, link: linkFor("FACULTY", id) });
  if (removed.length) notices.push({ toUids: removed, type: "MEETING_REMOVED", title: "Removed from a Meeting", message: `${actor.name} removed you from "${meeting.title}" (${meeting.date}).`, link: linkFor("FACULTY", id) });
  return {
    data: meeting, notices,
    audits: [{ action: changed ? "MEETING_COORDINATOR_CHANGED" : "MEETING_PLANNED", targetId: id, details: { coordinator: coordinator.name, from: cur.coordinator?.name ?? null, reason: plan.reason, participants: participants.length } }],
  };
}

/* ---------- minutes ---------- */

const itemIds = (sections: Record<string, SectionValue>): Set<string> => {
  const ids = new Set<string>();
  for (const v of Object.values(sections)) {
    if (Array.isArray(v)) for (const x of v) if (x && typeof x === "object") ids.add((x as RecordItem).id);
  }
  return ids;
};

export async function saveRecord(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<{ meeting: Meeting; record: MeetingRecord }>> {
  const submit = body.submit === true;
  const config = await loadConfig(db, c);
  const mRef = meetingsCol(db, c).doc(id);
  const rRef = recordRef(db, c, id);
  const out = await db.runTransaction(async (tx) => {
    const [mSnap, rSnap] = await Promise.all([tx.get(mRef), tx.get(rRef)]);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(id, mSnap.data()!);
    if (!isCoordinator(m, actor)) throw forbidden("Only the meeting coordinator can write the minutes.");
    if (!canWriteRecord(m.status, m.date, ctx.today)) {
      throw m.status === "PLANNED" ? conflict(`The minutes open on the meeting day (${m.date}).`, "NOT_YET") : conflict("The minutes are already submitted.", "LOCKED");
    }
    const rev = (rSnap.data()?.rev as number | undefined) ?? 0;
    if (body.rev !== rev) throw conflict("The minutes were changed elsewhere. Reload the page and try again.", "STALE");
    const cleaned = cleanRecord(body, config.sections, peopleOf(m), submit);
    if (typeof cleaned === "string") throw invalid(cleaned);
    const doc: Record<string, unknown> = {
      sections: cleaned.sections, attendance: cleaned.attendance, status: submit ? "SUBMITTED" : "DRAFT", rev: rev + 1,
      updatedAt: ctx.now, updatedByName: actor.name,
      ...(submit ? { submittedAt: ctx.now, submittedByName: actor.name } : {}),
    };
    tx.set(rRef, doc);
    let meeting = m;
    if (submit) {
      const held = nextMeetingStatus("SUBMIT_RECORD", m.status)!;
      const closes = shouldClose(held, m.actionTotal, m.actionDone);
      const patch = { status: closes ? "CLOSED" : held, heldAt: ctx.now, ...(closes ? { closedAt: ctx.now } : {}), rev: m.rev + 1, updatedAt: ctx.now };
      tx.update(mRef, patch);
      meeting = toMeeting(id, { ...m, ...patch } as FirebaseFirestore.DocumentData);
    }
    return { meeting, record: toRecord(doc)! };
  });
  return {
    data: out,
    notices: submit ? [{ toUids: everyone(out.meeting, actor.uid), type: "MEETING_RECORD_SUBMITTED", title: "Meeting Minutes Recorded", message: `${actor.name} submitted the minutes of "${out.meeting.title}" (${out.meeting.date}).`, link: linkFor("FACULTY", id) }] : [],
    audits: submit ? [{ action: "MEETING_RECORD_SUBMITTED", targetId: id, details: { title: out.meeting.title } }] : [],
  };
}

/** Closing by hand (coordinator or HOD): the minutes are in and no action item is waiting. Needed when a meeting has none. */
export async function closeMeeting(db: Firestore, c: string, actor: Actor, id: string, ctx: Ctx): Promise<Outcome<Meeting>> {
  const ref = meetingsCol(db, c).doc(id);
  const meeting = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor) && !isCoordinator(cur, actor)) throw forbidden("Only the coordinator or the HOD can close the meeting.");
    const next = nextMeetingStatus("CLOSE", cur.status);
    if (!next) throw conflict("Only a meeting whose minutes are submitted can be closed.", "BAD_STATE");
    if (!canCloseMeeting(cur.status, cur.actionTotal, cur.actionDone)) throw conflict("Some action items are not accepted yet.", "OPEN_ACTIONS");
    const patch = { status: next, closedAt: ctx.now, rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  return {
    data: meeting,
    notices: [{ toUids: everyone(meeting, actor.uid), type: "MEETING_CLOSED", title: "Meeting Closed", message: `${actor.name} closed "${meeting.title}".`, link: linkFor("FACULTY", id) }],
    audits: [{ action: "MEETING_CLOSED", targetId: id, details: { title: meeting.title } }],
  };
}

/* ---------- action items ---------- */

export async function addAction(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  const mRef = meetingsCol(db, c).doc(id);
  const aRef = actionsCol(db, c).doc();
  const action = await db.runTransaction(async (tx) => {
    const [mSnap, rSnap] = await Promise.all([tx.get(mRef), tx.get(recordRef(db, c, id))]);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(id, mSnap.data()!);
    if (!isCoordinator(m, actor)) throw forbidden("Only the meeting coordinator can add action items.");
    if (!canAddActions(m.status, m.date, ctx.today)) throw conflict(m.status === "CLOSED" ? "This meeting is closed." : `Action items open on the meeting day (${m.date}).`, "BAD_STATE");
    if (m.actionTotal >= MAX_ACTIONS_PER_MEETING) throw invalid(`A meeting can have at most ${MAX_ACTIONS_PER_MEETING} action items.`);
    const clean = cleanAction(body, assignableUids(m), m.date);
    if (typeof clean === "string") throw invalid(clean);
    const known = itemIds((rSnap.data()?.sections as Record<string, SectionValue> | undefined) ?? {});
    if (clean.linkedItemIds.some((x) => !known.has(x))) throw invalid("Link the action item only to targets or responsibilities saved in the minutes.");
    const doc = {
      meetingId: id, meetingTitle: m.title, departmentName: m.departmentName, ...clean, assigneeName: peopleOf(m).get(clean.assigneeUid)!,
      assignedByUid: actor.uid, assignedByName: actor.name, status: "ASSIGNED", rounds: [], rev: 1, createdAt: ctx.now, updatedAt: ctx.now,
    };
    tx.set(aRef, doc);
    tx.update(mRef, { actionTotal: m.actionTotal + 1, updatedAt: ctx.now });
    return toAction(aRef.id, doc);
  });
  return {
    data: action,
    notices: [{ toUids: [action.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: "New Action Item", message: `${actor.name} assigned you "${action.title}" from "${action.meetingTitle}". Deadline ${action.deadline}.`, link: linkFor("FACULTY", id) }],
    audits: [],
  };
}

export async function editAction(db: Firestore, c: string, actor: Actor, actionId: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  const aRef = actionsCol(db, c).doc(actionId);
  const { action, reassigned } = await db.runTransaction(async (tx) => {
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists) throw notFound();
    const cur = toAction(actionId, aSnap.data()!);
    const mSnap = await tx.get(meetingsCol(db, c).doc(cur.meetingId));
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(mSnap.id, mSnap.data()!);
    if (!canReviewAction(m, actor)) throw forbidden("Only the coordinator or the HOD can change an action item.");
    if (cur.status !== "ASSIGNED" && cur.status !== "RETURNED") throw conflict("An action item that was submitted or accepted can't be edited.", "BAD_STATE");
    if (body.rev !== cur.rev) throw conflict("This action item was changed elsewhere. Reload the page and try again.", "STALE");
    const clean = cleanAction(body, assignableUids(m), m.date);
    if (typeof clean === "string") throw invalid(clean);
    const patch = { ...clean, assigneeName: peopleOf(m).get(clean.assigneeUid)!, rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(aRef, patch);
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), reassigned: clean.assigneeUid !== cur.assigneeUid };
  });
  return {
    data: action,
    notices: [{ toUids: [action.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: reassigned ? "New Action Item" : "Action Item Updated", message: `${actor.name} ${reassigned ? "assigned you" : "updated"} "${action.title}". Deadline ${action.deadline}.`, link: linkFor("FACULTY", action.meetingId) }],
    audits: [],
  };
}

export async function removeAction(db: Firestore, c: string, actor: Actor, actionId: string, ctx: Ctx): Promise<Outcome<{ id: string }>> {
  const aRef = actionsCol(db, c).doc(actionId);
  const gone = await db.runTransaction(async (tx) => {
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists) throw notFound();
    const cur = toAction(actionId, aSnap.data()!);
    const mRef = meetingsCol(db, c).doc(cur.meetingId);
    const mSnap = await tx.get(mRef);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(mSnap.id, mSnap.data()!);
    if (!canReviewAction(m, actor)) throw forbidden("Only the coordinator or the HOD can remove an action item.");
    if (cur.status !== "ASSIGNED") throw conflict("Only an action item that hasn't been submitted yet can be removed.", "BAD_STATE");
    const total = Math.max(0, m.actionTotal - 1);
    const closes = shouldClose(m.status, total, m.actionDone);
    tx.delete(aRef);
    tx.update(mRef, { actionTotal: total, updatedAt: ctx.now, ...(closes ? { status: "CLOSED", closedAt: ctx.now, rev: m.rev + 1 } : {}) });
    return cur;
  });
  return {
    data: { id: actionId },
    notices: [{ toUids: [gone.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: "Action Item Removed", message: `${actor.name} removed "${gone.title}".`, link: linkFor("FACULTY", gone.meetingId) }],
    audits: [{ action: "MEETING_ACTION_REMOVED", targetId: actionId, details: { title: gone.title, meetingId: gone.meetingId } }],
  };
}

/** The assignee's summary of the work. Allowed any time after assignment; after the deadline it is stamped late, not refused. */
export async function submitAction(db: Firestore, c: string, actor: Actor, actionId: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  const summary = clip(body.summary, LIMITS.summary);
  if (!summary) throw invalid("Enter the summary of the work done.");
  const aRef = actionsCol(db, c).doc(actionId);
  const { action, meeting } = await db.runTransaction(async (tx) => {
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists) throw notFound();
    const cur = toAction(actionId, aSnap.data()!);
    if (cur.assigneeUid !== actor.uid) throw forbidden("Only the person this action item is assigned to can submit it.");
    const mRef = meetingsCol(db, c).doc(cur.meetingId);
    const mSnap = await tx.get(mRef);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(mSnap.id, mSnap.data()!);
    const next = nextActionStatus("SUBMIT", cur.status);
    if (!next) throw conflict(cur.status === "ACCEPTED" ? "This action item is already accepted." : "This action item is already submitted and waiting for review.", "BAD_STATE");
    const round: ActionRound = { no: cur.rounds.length + 1, kind: "SUBMITTED", byUid: actor.uid, byName: actor.name, at: ctx.now.toISOString(), text: summary, ...(isLate(cur.deadline, ctx.today) ? { late: true } : {}) };
    const patch = { status: next, rounds: [...cur.rounds, round].slice(-MAX_ROUNDS), rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(aRef, patch);
    tx.update(mRef, { actionAwaiting: m.actionAwaiting + 1, updatedAt: ctx.now });
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), meeting: m };
  });
  const reviewers = [...new Set([meeting.coordinator?.uid, meeting.hodUid].filter((u): u is string => !!u && u !== actor.uid))];
  return {
    data: action,
    notices: [{ toUids: reviewers, type: "MEETING_ACTION_SUBMITTED", title: "Action Item Submitted", message: `${actor.name} submitted "${action.title}" from "${action.meetingTitle}" for review.`, link: linkFor("FACULTY", action.meetingId) }],
    audits: [],
  };
}

/** Coordinator / HOD accept a submission or send it back with a remark; the assignee revises and submits again. */
export async function reviewAction(db: Firestore, c: string, actor: Actor, actionId: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  const decision = body.decision;
  if (decision !== "ACCEPT" && decision !== "RETURN") throw invalid("Select accept or return.");
  const text = clip(body.remark, LIMITS.remark);
  if (decision === "RETURN" && !text) throw invalid("Enter what needs to be corrected.");
  const aRef = actionsCol(db, c).doc(actionId);
  const { action, closed } = await db.runTransaction(async (tx) => {
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists) throw notFound();
    const cur = toAction(actionId, aSnap.data()!);
    const mRef = meetingsCol(db, c).doc(cur.meetingId);
    const mSnap = await tx.get(mRef);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(mSnap.id, mSnap.data()!);
    if (!canReviewAction(m, actor)) throw forbidden("Only the coordinator or the HOD can review an action item.");
    const next = nextActionStatus(decision, cur.status);
    if (!next) throw conflict("This action item is not waiting for review.", "BAD_STATE");
    if (body.rev !== cur.rev) throw conflict("The summary was changed after you opened it. Reload the page and review the latest.", "STALE");
    const round: ActionRound = { no: cur.rounds.length + 1, kind: decision === "ACCEPT" ? "ACCEPTED" : "RETURNED", byUid: actor.uid, byName: actor.name, at: ctx.now.toISOString(), text };
    const patch = { status: next, rounds: [...cur.rounds, round].slice(-MAX_ROUNDS), rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(aRef, patch);
    const done = m.actionDone + (decision === "ACCEPT" ? 1 : 0);
    const closes = shouldClose(m.status, m.actionTotal, done);
    tx.update(mRef, {
      actionAwaiting: Math.max(0, m.actionAwaiting - 1), actionDone: done, updatedAt: ctx.now,
      ...(closes ? { status: "CLOSED", closedAt: ctx.now, rev: m.rev + 1 } : {}),
    });
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), closed: closes ? m : null };
  });
  const notices: Notice[] = [{
    toUids: [action.assigneeUid], type: decision === "ACCEPT" ? "MEETING_ACTION_ACCEPTED" : "MEETING_ACTION_RETURNED",
    title: decision === "ACCEPT" ? "Action Item Accepted" : "Action Item Returned",
    message: decision === "ACCEPT" ? `${actor.name} accepted "${action.title}".` : `${actor.name} returned "${action.title}": ${text}`, link: linkFor("FACULTY", action.meetingId),
  }];
  if (closed) {
    notices.push({ toUids: everyone(closed, actor.uid), type: "MEETING_CLOSED", title: "Meeting Closed", message: `Every action item of "${closed.title}" is accepted. The meeting is closed.`, link: linkFor("FACULTY", closed.id) });
  }
  return { data: action, notices, audits: closed ? [{ action: "MEETING_CLOSED", targetId: closed.id, details: { title: closed.title } }] : [] };
}

/* ---------- reads ---------- */

export interface MeetingDetail {
  meeting: Meeting;
  record: MeetingRecord | null;
  actions: (MeetingAction & { can: ReturnType<typeof actionCapabilities> })[];
  can: Capabilities;
  config: Pick<MeetingConfig, "sections">;
}

export async function getMeetingDetail(db: Firestore, c: string, actor: Actor, id: string, ctx: Ctx): Promise<MeetingDetail> {
  const mSnap = await meetingsCol(db, c).doc(id).get();
  if (!mSnap.exists) throw notFound();
  const meeting = toMeeting(id, mSnap.data()!);
  // The same answer as "not found" for a stranger, so a meeting id can't be probed.
  if (!canViewMeeting(meeting, actor)) throw notFound();
  const [rSnap, aSnap, config] = await Promise.all([
    recordRef(db, c, id).get(), actionsCol(db, c).where("meetingId", "==", id).limit(MAX_ACTIONS_PER_MEETING).get(), loadConfig(db, c),
  ]);
  const actions = aSnap.docs.map((d) => toAction(d.id, d.data())).sort((a, b) => a.deadline.localeCompare(b.deadline) || a.title.localeCompare(b.title));
  return {
    meeting, record: toRecord(rSnap.data()), config: { sections: config.sections },
    actions: actions.map((a) => ({ ...a, can: actionCapabilities(meeting, a, actor) })),
    can: capabilitiesFor(meeting, actor, ctx.today),
  };
}

export interface Page<T> { items: T[]; nextCursor: string | null }

export function pageSize(raw: unknown, fallback = 20): number {
  const n = typeof raw === "string" ? parseInt(raw, 10) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 50) : fallback;
}

export async function listMeetings(db: Firestore, c: string, actor: Actor, params: ListParams, opts: { limit?: number; cursor?: string }): Promise<Page<Meeting>> {
  const plan = planList(actor, params);
  if (plan === "NOT_ALLOWED") throw forbidden("You do not have access to this list.");
  if (plan === "BAD_STATUS") throw invalid("Select a valid status.");
  if (plan === "BAD_SCOPE") throw invalid("Select a valid list.");
  const limit = opts.limit ?? 20;
  let q: FirebaseFirestore.Query = meetingsCol(db, c);
  for (const f of plan.filters) q = q.where(f.field, f.op, f.value);
  q = q.orderBy("date", plan.direction);
  if (opts.cursor) {
    const at = await meetingsCol(db, c).doc(opts.cursor).get();
    if (!at.exists) throw invalid("The page link has expired. Reload the list.");
    q = q.startAfter(at);
  }
  const snap = await q.limit(limit + 1).get();
  const docs = snap.docs.slice(0, limit);
  return { items: docs.map((d) => toMeeting(d.id, d.data())), nextCursor: snap.docs.length > limit ? docs[docs.length - 1].id : null };
}

export type MyActionState = "open" | "submitted" | "done" | "all";

/** One person's action items: one query on (assigneeUid, status, deadline). */
export async function listMyActions(db: Firestore, c: string, uid: string, state: string, opts: { limit?: number; cursor?: string }): Promise<Page<MeetingAction>> {
  const s: MyActionState = state === "submitted" || state === "done" || state === "all" ? state : "open";
  let q: FirebaseFirestore.Query = actionsCol(db, c).where("assigneeUid", "==", uid);
  if (s === "open") q = q.where("status", "in", ["ASSIGNED", "RETURNED"]);
  else if (s === "submitted") q = q.where("status", "==", "SUBMITTED");
  else if (s === "done") q = q.where("status", "==", "ACCEPTED");
  q = q.orderBy("deadline", s === "done" ? "desc" : "asc");
  if (opts.cursor) {
    const at = await actionsCol(db, c).doc(opts.cursor).get();
    if (!at.exists) throw invalid("The page link has expired. Reload the list.");
    q = q.startAfter(at);
  }
  const limit = opts.limit ?? 20;
  const snap = await q.limit(limit + 1).get();
  const docs = snap.docs.slice(0, limit);
  return { items: docs.map((d) => toAction(d.id, d.data())), nextCursor: snap.docs.length > limit ? docs[docs.length - 1].id : null };
}
