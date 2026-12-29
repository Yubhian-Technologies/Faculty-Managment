import type { Firestore, Transaction } from "firebase-admin/firestore";
import { istTimeHHMM } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { isFacultyAvailable } from "@/types/core";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { findUsersWithMatchedRole } from "@/lib/roles/findUsersByRoles";
import { ACTION_FILES_MAX, actionFileFolder } from "./files";
import type {
  ActionFile, ActionRound, Meeting, MeetingAction, MeetingConfig, MeetingPerson, MeetingRecord, MeetingStatus, RecordItem,
  SectionValue,
} from "@/types/meeting";
import {
  actionCapabilities, canReviewAction, canViewMeeting, capabilitiesFor, isCoordinator, isLeadership, isMeetingHod, planList,
  type Actor, type Capabilities, type ListParams,
} from "./access";
import {
  canAddActions, canCloseMeeting, canCorrectRecord, canReplan, canWriteRecord, cleanAction, cleanConfig, cleanDecision, cleanPlan, cleanRecord, cleanRequest,
  clip, coordinatorChangeError, DEFAULT_CONFIG, EDITABLE_STATUSES, hasStarted, isDateKey, isLate, isTimeKey, LIMITS, meetingsOverlap, nextActionStatus, nextMeetingStatus,
  requestExpired,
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
/** `route`: the meeting the notices are about; publish() sends each recipient the link to their own pages (routeNotices). */
export interface Outcome<T> { data: T; notices: Notice[]; audits: AuditNote[]; route?: Meeting }
/** `time` = now as HH:MM in IST (worked out from `now` when left out). */
export interface Ctx { today: string; now: Date; time?: string }
const timeOf = (ctx: Ctx) => ctx.time ?? istTimeHHMM(ctx.now);

const MAX_ACTIONS_PER_MEETING = 200;
/** Above this many people, "minutes recorded" / "closed" go to the people who run the meeting or hold its work only. */
export const BIG_MEETING_PEOPLE = 25;
const CONFIG_TTL_MS = 60_000;
const PEOPLE_TTL_MS = 5 * 60_000;

// A small cache per database instance (so each test world starts empty): the meeting setup (60 s) and the college's
// people list for meetings the Principal / VP call (5 min, the biggest read of this module).
const caches = new WeakMap<object, Map<string, { at: number; value: Promise<unknown> }>>();
function memo<T>(db: Firestore, key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  let m = caches.get(db);
  if (!m) { m = new Map(); caches.set(db, m); }
  const hit = m.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  m.set(key, { at: Date.now(), value });
  value.catch(() => { if (m!.get(key)?.value === value) m!.delete(key); });
  return value;
}
const forget = (db: Firestore, key: string) => caches.get(db)?.delete(key);

const INACTIVE_TTL_MS = 10 * 60_000;
const GONE_STATUSES = ["RESIGNED", "RETIRED", "INACTIVE"];
/**
 * Logins that should get nothing: deactivated accounts and faculty who resigned / retired / are inactive. Read once per
 * college and kept 10 min per server (two queries returning only those people), not one read per recipient.
 */
function inactiveUids(db: Firestore, c: string): Promise<Set<string>> {
  return memo(db, `inactive|${c}`, INACTIVE_TTL_MS, async () => {
    const [users, faculty] = await Promise.all([
      collegeRef(db, c).collection("users").where("isActive", "==", false).get(),
      collegeRef(db, c).collection("facultyMembers").where("status", "in", GONE_STATUSES).get(),
    ]);
    return new Set([...users.docs.map((d) => d.id), ...faculty.docs.map((d) => String(d.get("userUid") ?? "")).filter(Boolean)]);
  });
}

/** The notices without people who have left (notices to roles are left as they are). */
export async function withoutInactive(db: Firestore, c: string, notices: Notice[]): Promise<Notice[]> {
  if (!notices.some((n) => n.toUids?.length)) return notices;
  const gone = await inactiveUids(db, c);
  if (gone.size === 0) return notices;
  return notices
    .map((n) => (n.toUids ? { ...n, toUids: n.toUids.filter((u) => !gone.has(u)) } : n))
    .filter((n) => !n.toUids || n.toUids.length > 0 || (n.toRoles?.length ?? 0) > 0);
}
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
    id, ...(d.kind === "LEADERSHIP" ? { kind: "LEADERSHIP" as const } : {}), typeId: d.typeId ?? "", typeName: d.typeName ?? "", title: d.title ?? "", purpose: d.purpose ?? "",
    date: d.date, startTime: d.startTime ?? "", endTime: d.endTime ?? "", mode: d.mode === "ONLINE" ? "ONLINE" : "IN_PERSON",
    venue: d.venue ?? "", link: d.link ?? "", extra: d.extra ?? {}, agenda: d.agenda ?? [],
    departmentId: d.departmentId ?? "", departmentName: d.departmentName ?? "", hodUid: d.hodUid ?? "", hodName: d.hodName ?? "",
    requestedTo: d.requestedTo ?? ["PRINCIPAL", "VICE_PRINCIPAL"], status: d.status as MeetingStatus, rev: d.rev ?? 0,
    decision: d.decision ? { ...d.decision, at: iso(d.decision.at) } : undefined,
    proposal: d.proposal ? { ...d.proposal, at: iso(d.proposal.at) } : undefined,
    ...(d.leader ? { leader: d.leader } : {}),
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
    ...(Array.isArray(d.corrections) && d.corrections.length ? { corrections: d.corrections } : {}),
  };
}

/** Everyone named on the meeting, uid -> name (HOD, coordinator, faculty). */
export function peopleOf(m: Pick<Meeting, "hodUid" | "hodName" | "coordinator" | "participants"> & Pick<Partial<Meeting>, "leader">): Map<string, string> {
  const map = new Map<string, string>([[m.hodUid, m.hodName]]);
  if (m.leader) map.set(m.leader.uid, m.leader.name);
  if (m.coordinator) map.set(m.coordinator.uid, m.coordinator.name);
  for (const p of m.participants) map.set(p.uid, p.name);
  return map;
}

/** Who may be given an action item: the coordinator and the faculty (not the HOD). */
export const assignableUids = (m: Pick<Meeting, "coordinator" | "participants">): Set<string> =>
  new Set([...(m.coordinator ? [m.coordinator.uid] : []), ...m.participants.map((p) => p.uid)]);

const everyone = (m: Meeting, except?: string) => m.participantUids.filter((u) => u !== except);

/**
 * Splits each notice sent to people (toUids) into one per page they open meetings on, with the link to it: the
 * Principal / VP's meetings pages (the leader, or the owner of a meeting they called), the HOD's (the requesting HOD,
 * and HODs invited to a Principal / VP meeting), or My Work for faculty. Notices to roles are left as they are.
 */
/**
 * Who hears about the minutes / a correction / the close: everyone on a small meeting; on a big one (over
 * BIG_MEETING_PEOPLE) only the people who run it (owner, leader, coordinator) and those holding its action items, so a
 * meeting of 300 doesn't write 300 notifications for each step.
 */
async function audienceOf(db: Firestore, c: string, m: Meeting, except?: string): Promise<string[]> {
  const all = everyone(m, except);
  if (all.length <= BIG_MEETING_PEOPLE) return all;
  const assignees = m.actionTotal > 0
    ? (await actionsCol(db, c).where("meetingId", "==", m.id).get()).docs.map((d) => String(d.get("assigneeUid") ?? ""))
    : [];
  const core = new Set([m.hodUid, m.leader?.uid, m.coordinator?.uid, ...assignees].filter((u): u is string => !!u));
  return all.filter((u) => core.has(u));
}

export function routeNotices(m: Meeting, notices: Notice[]): Notice[] {
  const lead = new Set<string>([...(m.leader ? [m.leader.uid] : []), ...(m.kind === "LEADERSHIP" ? [m.hodUid] : [])]);
  const hods = new Set<string>([
    ...(m.kind !== "LEADERSHIP" ? [m.hodUid] : []),
    ...m.participants.filter((p) => p.hod).map((p) => p.uid), ...(m.coordinator?.hod ? [m.coordinator.uid] : []),
  ]);
  const out: Notice[] = [];
  for (const n of notices) {
    if (!n.toUids?.length) { out.push(n); continue; }
    const groups: Record<"LEADERSHIP" | "HOD" | "FACULTY", string[]> = { LEADERSHIP: [], HOD: [], FACULTY: [] };
    for (const u of new Set(n.toUids)) groups[lead.has(u) ? "LEADERSHIP" : hods.has(u) ? "HOD" : "FACULTY"].push(u);
    for (const kind of ["LEADERSHIP", "HOD", "FACULTY"] as const) {
      if (groups[kind].length) out.push({ ...n, toUids: groups[kind], link: linkFor(kind, m.id) });
    }
    if (n.toRoles?.length) out.push({ ...n, toUids: undefined });
  }
  return out;
}

/* ---------- clashes ---------- */

/** Still to happen for the HOD (a request counts: they asked for that time). */
const HOD_BUSY: MeetingStatus[] = ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED"];
/** Still to happen for the Principal / VP who accepted it. */
const LEADER_BUSY: MeetingStatus[] = ["ACCEPTED", "PLANNED"];
type Slot = { id?: string; date: string; startTime: string; endTime?: string; hodUid: string };
const slotText = (o: Meeting) => `"${o.title}" (${o.departmentName}) on ${dmy(o.date)} at ${o.startTime}`;

/**
 * Why this time can't be used: the HOD already has a meeting then, or (`leaderUid`) the Principal / VP who would attend
 * has accepted one then. One query by date (single-field index); `read` runs it inside a transaction when given.
 */
async function clashOf(
  db: Firestore, c: string, slot: Slot, leaderUid?: string,
  read: (q: FirebaseFirestore.Query) => Promise<FirebaseFirestore.QuerySnapshot> = (q) => q.get(),
): Promise<string | null> {
  const snap = await read(meetingsCol(db, c).where("date", "==", slot.date));
  for (const d of snap.docs) {
    if (d.id === slot.id) continue;
    const o = toMeeting(d.id, d.data());
    if (!meetingsOverlap(slot, o)) continue;
    if (o.hodUid === slot.hodUid && HOD_BUSY.includes(o.status)) return `${o.hodName} already has ${slotText(o)}. Pick another time.`;
    if (leaderUid && o.leader?.uid === leaderUid && LEADER_BUSY.includes(o.status)) return `${o.leader.name} already has ${slotText(o)}. Pick another time.`;
  }
  return null;
}

/** The end time moved with a new start, keeping the meeting's length ("" stays ""). */
function shiftedEnd(m: Pick<Meeting, "startTime" | "endTime">, startTime: string): string {
  if (!m.endTime || !isTimeKey(m.endTime) || !isTimeKey(m.startTime)) return "";
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const end = mins(startTime) + (mins(m.endTime) - mins(m.startTime));
  return end > mins(startTime) && end < 24 * 60 ? `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}` : "";
}

/** The person who will attend from leadership becomes part of the meeting (lists, attendance, notices). */
function withLeader(cur: Meeting, leader: NonNullable<Meeting["leader"]>): Record<string, unknown> {
  const others = cur.participantUids.filter((u) => u !== cur.leader?.uid);
  return { leader, participantUids: [...new Set([...others, leader.uid])] };
}

/* ---------- configuration ---------- */

/** The college's meeting setup, cached 60 s per server (cleared when it is saved here). */
export function loadConfig(db: Firestore, c: string): Promise<MeetingConfig> {
  return memo(db, `config|${c}`, CONFIG_TTL_MS, async () => {
    const d = (await configRef(db, c).get()).data() as Partial<MeetingConfig> | undefined;
    return {
      types: d?.types?.length ? d.types : DEFAULT_CONFIG.types,
      sections: d?.sections?.length ? d.sections : DEFAULT_CONFIG.sections,
      rev: d?.rev ?? 0,
    };
  });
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
  forget(db, `config|${c}`);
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
  // The department's arranged faculty order (Arrange Order on Staff Profiles).
  return arrangeFacultyRows(db, c, out.sort((a, b) => a.name.localeCompare(b.name)), (p) => ({ department: departmentName, userUid: p.uid }));
}

/**
 * For a meeting the Principal / VP call: every active faculty member with a login, from any department, plus every HOD
 * (an HOD login with no faculty record included), each with their department and an HOD tag. HODs first.
 */
export function listCollegePeople(db: Firestore, c: string): Promise<MeetingPerson[]> {
  // Cached 5 min per server: the planner and Save Plan both need it, and it reads every faculty record of the college.
  return memo(db, `people|${c}`, PEOPLE_TTL_MS, () => readCollegePeople(db, c));
}

async function readCollegePeople(db: Firestore, c: string): Promise<MeetingPerson[]> {
  const [facultySnap, hodMatches] = await Promise.all([
    collegeRef(db, c).collection("facultyMembers").get(),
    findUsersWithMatchedRole(db, c, ["HOD"], { exact: true }),
  ]);
  const hodUids = new Set(hodMatches.map((m) => m.doc.id));
  const byUid = new Map<string, MeetingPerson>();
  for (const doc of facultySnap.docs) {
    const f = doc.data() as { userUid?: string; status?: string; legalName?: string; honorific?: string; department?: string };
    const name = facultyDisplayName(f);
    if (f.userUid && name && isFacultyAvailable(f.status)) byUid.set(f.userUid, { uid: f.userUid, name, department: f.department ?? "", hod: hodUids.has(f.userUid) });
  }
  for (const m of hodMatches) {
    if (byUid.has(m.doc.id)) continue;
    const u = m.doc.data() as { name?: string; department?: string; departmentName?: string };
    if (u.name) byUid.set(m.doc.id, { uid: m.doc.id, name: u.name, department: u.department ?? u.departmentName ?? "", hod: true });
  }
  return [...byUid.values()].sort((a, b) => Number(!!b.hod) - Number(!!a.hod) || (a.department ?? "").localeCompare(b.department ?? "") || a.name.localeCompare(b.name));
}

/**
 * The Principal / VP call a meeting themselves: no approval step, so it starts Accepted with them as its owner and the
 * leader; they then plan it with HODs and faculty of any department.
 */
export async function createLeadershipMeeting(db: Firestore, c: string, actor: Actor, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  if (!isLeadership(actor)) throw forbidden("Only the Principal or Vice Principal can call a meeting.");
  const config = await loadConfig(db, c);
  const clean = cleanRequest(body, config.types, ctx.today);
  if (typeof clean === "string") throw invalid(clean);
  const clash = await clashOf(db, c, { date: clean.date, startTime: clean.startTime, endTime: clean.endTime, hodUid: actor.uid }, actor.uid);
  if (clash) throw conflict(clash, "CLASH");
  const ref = meetingsCol(db, c).doc();
  const role = actor.role === "VICE_PRINCIPAL" ? "VICE_PRINCIPAL" : "PRINCIPAL";
  const doc = {
    ...clean, kind: "LEADERSHIP", departmentId: "", departmentName: "All Departments", hodUid: actor.uid, hodName: actor.name,
    requestedTo: [], leader: { uid: actor.uid, name: actor.name, role }, status: "ACCEPTED", rev: 1, participants: [], participantUids: [actor.uid],
    coordinatorHistory: [], actionTotal: 0, actionDone: 0, actionAwaiting: 0, createdAt: ctx.now, updatedAt: ctx.now,
  };
  await ref.set(doc);
  return {
    data: toMeeting(ref.id, doc), notices: [],
    audits: [{ action: "MEETING_REQUESTED", targetId: ref.id, details: { title: clean.title, date: clean.date, calledBy: actor.name } }],
  };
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
  const clash = await clashOf(db, c, { date: clean.date, startTime: clean.startTime, endTime: clean.endTime, hodUid: actor.uid });
  if (clash) throw conflict(clash, "CLASH");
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
      message: `${actor.name} (${dept.name}) requested a meeting on ${dmy(clean.date)} at ${clean.startTime}: ${clean.title}.`, link: linkFor("LEADERSHIP", ref.id),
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
    if (d.decision === "ACCEPT" && cur.date < ctx.today) {
      throw conflict(`The meeting date (${dmy(cur.date)}) has passed. Propose another time instead.`, "PAST_DATE");
    }
    const at = ctx.now.toISOString();
    if (d.decision === "ACCEPT" || d.decision === "PROPOSE") {
      const slot = d.decision === "ACCEPT"
        ? { id, date: cur.date, startTime: cur.startTime, endTime: cur.endTime, hodUid: cur.hodUid }
        : { id, date: d.date!, startTime: d.startTime!, endTime: shiftedEnd(cur, d.startTime!), hodUid: cur.hodUid };
      const clash = await clashOf(db, c, slot, actor.uid, (q) => tx.get(q));
      if (clash) throw conflict(clash, "CLASH");
    }
    // Accepted again after the HOD moved the time: a meeting already planned goes straight back to Planned.
    const status = d.decision === "ACCEPT" && cur.coordinator ? "PLANNED" : next;
    const patch: Record<string, unknown> = { status, rev: cur.rev + 1, updatedAt: ctx.now };
    const byRole = actor.role === "VICE_PRINCIPAL" ? "VICE_PRINCIPAL" : "PRINCIPAL";
    if (d.decision === "PROPOSE") patch.proposal = { date: d.date, startTime: d.startTime, byUid: actor.uid, byName: actor.name, byRole, at, remark: d.remark };
    else patch.decision = { decision: d.decision, byUid: actor.uid, byName: actor.name, byRole, at, remark: d.remark };
    if (d.decision === "ACCEPT") Object.assign(patch, withLeader(cur, { uid: actor.uid, name: actor.name, role: byRole }));
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  const verb = d.decision === "ACCEPT" ? "accepted" : d.decision === "DECLINE" ? "declined" : "proposed another time for";
  return {
    data: meeting, route: meeting,
    notices: [{
      toUids: [meeting.hodUid], type: "MEETING_DECIDED",
      title: `Meeting Request ${d.decision === "ACCEPT" ? "Accepted" : d.decision === "DECLINE" ? "Declined" : "Needs a New Time"}`,
      message: `${actor.name} ${verb} "${meeting.title}"${d.decision === "PROPOSE" ? `: ${dmy(d.date)} at ${d.startTime}` : ""}${d.remark ? `. ${d.remark}` : "."}`, link: linkFor("HOD", id),
    }],
    audits: [{ action: "MEETING_DECIDED", targetId: id, details: { decision: d.decision, remark: d.remark } }],
  };
}

/**
 * The HOD answers a proposed new time: accept it (the meeting moves), suggest another time (`counter` { date, startTime }:
 * the request goes back to the Principal / VP), or withdraw the request.
 */
export async function answerProposal(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  const counterIn = (body.counter && typeof body.counter === "object" ? body.counter : null) as { date?: unknown; startTime?: unknown } | null;
  if (counterIn) return counterProposal(db, c, actor, id, counterIn, clip(body.reason, LIMITS.reason), ctx);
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
      if (proposal.date < ctx.today) throw conflict("The proposed date has passed. Suggest another time instead.", "PAST_DATE");
      const endTime = shiftedEnd(cur, proposal.startTime);
      const clash = await clashOf(db, c, { id, date: proposal.date, startTime: proposal.startTime, endTime, hodUid: cur.hodUid }, proposal.byUid, (q) => tx.get(q));
      if (clash) throw conflict(clash, "CLASH");
      patch.date = proposal.date;
      patch.startTime = proposal.startTime;
      patch.endTime = endTime;
      // The Principal / VP who proposed the time attends it.
      Object.assign(patch, withLeader(cur, { uid: proposal.byUid, name: proposal.byName, ...(proposal.byRole ? { role: proposal.byRole } : {}) }));
      if (cur.coordinator) patch.status = "PLANNED";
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
      message: accept ? `${actor.name} accepted the new time for "${meeting.title}": ${dmy(meeting.date)} at ${meeting.startTime}.` : `${actor.name} withdrew "${meeting.title}": ${reason}`,
      link: linkFor("LEADERSHIP", id),
    }],
    audits: [{ action: accept ? "MEETING_DECIDED" : "MEETING_CANCELLED", targetId: id, details: { proposalAnswer: accept ? "ACCEPT" : "WITHDRAW", reason } }],
  };
}

/** The HOD suggests another time instead of the one proposed: the request goes back to the Principal / VP. */
async function counterProposal(
  db: Firestore, c: string, actor: Actor, id: string, counter: { date?: unknown; startTime?: unknown }, remark: string, ctx: Ctx,
): Promise<Outcome<Meeting>> {
  if (!isDateKey(counter.date) || counter.date < ctx.today) throw invalid("Select a date from today on.");
  if (!isTimeKey(counter.startTime)) throw invalid("Enter the start time.");
  const date = counter.date;
  const startTime = counter.startTime;
  const ref = meetingsCol(db, c).doc(id);
  const meeting = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor)) throw forbidden("Only the HOD of this department can answer a proposed time.");
    if (cur.status !== "RESCHEDULE_PROPOSED") throw conflict("There is no proposed time to answer.", "NO_PROPOSAL");
    const next = nextMeetingStatus("CHANGE_TIME", cur.status)!;
    const endTime = shiftedEnd(cur, startTime);
    const clash = await clashOf(db, c, { id, date, startTime, endTime, hodUid: cur.hodUid }, undefined, (q) => tx.get(q));
    if (clash) throw conflict(clash, "CLASH");
    const patch = { status: next, date, startTime, endTime, proposal: null, counterRemark: remark, rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  return {
    data: meeting,
    notices: [{
      toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"], type: "MEETING_REQUESTED", title: "Another Time Suggested",
      message: `${actor.name} suggested ${dmy(date)} at ${startTime} for "${meeting.title}"${remark ? `: ${remark}` : "."}`, link: linkFor("LEADERSHIP", id),
    }],
    audits: [{ action: "MEETING_DECIDED", targetId: id, details: { proposalAnswer: "COUNTER", date, startTime, remark } }],
  };
}

/**
 * The HOD changes the request until the minutes are submitted: title, purpose, agenda, venue / link, extra fields, and
 * the date / time. A new date or time goes back to the Principal / VP for a decision (status Requested); a meeting
 * already planned keeps its coordinator and faculty and returns to Planned when accepted again.
 */
export async function editMeeting(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<Meeting>> {
  const config = await loadConfig(db, c);
  const ref = meetingsCol(db, c).doc(id);
  const { meeting, before, timeChanged } = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor)) throw forbidden("Only the HOD of this department can change the meeting.");
    if (!EDITABLE_STATUSES.includes(cur.status)) throw conflict("This meeting can no longer be changed.", "BAD_STATE");
    if (body.rev !== undefined && body.rev !== cur.rev) throw conflict("The meeting was changed elsewhere. Reload the page and try again.", "STALE");
    // The meeting keeps its type, even one switched off since.
    const own = config.types.find((t) => t.id === cur.typeId) ?? { id: cur.typeId, name: cur.typeName, fields: [], agendaTemplate: [], active: true };
    const types = [{ ...own, active: true }];
    const timeChanged = body.date !== cur.date || body.startTime !== cur.startTime || (body.endTime ?? "") !== (cur.endTime ?? "");
    // An unchanged date may already be today or past; only a new one must be from today on.
    const clean = cleanRequest({ ...body, typeId: cur.typeId }, types, timeChanged ? ctx.today : (cur.date < ctx.today ? cur.date : ctx.today));
    if (typeof clean === "string") throw invalid(clean);
    const patch: Record<string, unknown> = {
      title: clean.title, purpose: clean.purpose, date: clean.date, startTime: clean.startTime, endTime: clean.endTime, mode: clean.mode,
      venue: clean.venue, link: clean.link, extra: clean.extra, agenda: clean.agenda, rev: cur.rev + 1, updatedAt: ctx.now,
    };
    if (timeChanged) {
      const own = cur.kind === "LEADERSHIP";
      const clash = await clashOf(db, c, { id, date: clean.date, startTime: clean.startTime, endTime: clean.endTime, hodUid: cur.hodUid }, own ? cur.hodUid : undefined, (q) => tx.get(q));
      if (clash) throw conflict(clash, "CLASH");
      // A meeting the Principal / VP called needs nobody's approval for a new time.
      if (!own) {
        patch.status = nextMeetingStatus("CHANGE_TIME", cur.status)!;
        patch.proposal = null;
      }
    }
    tx.update(ref, patch);
    return { meeting: toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData), before: cur, timeChanged };
  });
  const toLeadership = before.kind !== "LEADERSHIP" && (timeChanged || before.status === "REQUESTED" || before.status === "RESCHEDULE_PROPOSED");
  const notices: Notice[] = [toLeadership
    ? {
      toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"], type: "MEETING_REQUESTED", title: timeChanged ? "New Time Requested" : "Meeting Request Updated",
      message: timeChanged
        ? `${actor.name} moved "${meeting.title}" to ${dmy(meeting.date)} at ${meeting.startTime}. It needs your decision again.`
        : `${actor.name} updated the request "${meeting.title}".`,
      link: linkFor("LEADERSHIP", id),
    }
    : { toUids: everyone(meeting, actor.uid), type: "MEETING_PLANNED", title: "Meeting Updated", message: `${actor.name} updated "${meeting.title}" (${dmy(meeting.date)} at ${meeting.startTime}).`, link: linkFor("FACULTY", id) }];
  // Faculty already added hear about a new time too (it waits for a decision again).
  if (timeChanged && before.kind !== "LEADERSHIP" && (before.status === "ACCEPTED" || before.status === "PLANNED")) {
    const others = everyone(meeting, actor.uid).filter((u) => u !== before.leader?.uid);
    if (others.length) notices.push({ toUids: others, type: "MEETING_PLANNED", title: "Meeting Time Changed", message: `${actor.name} moved "${meeting.title}" to ${dmy(meeting.date)} at ${meeting.startTime}. It waits for the Principal / Vice Principal again.`, link: linkFor("FACULTY", id) });
  }
  return { data: meeting, notices, route: meeting, audits: [{ action: "MEETING_EDITED", targetId: id, details: { timeChanged, date: meeting.date, startTime: meeting.startTime } }] };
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
    data: meeting, route: meeting,
    notices: [{
      ...(waitingOnLeadership ? { toRoles: ["PRINCIPAL", "VICE_PRINCIPAL"] } : { toUids: everyone(meeting, actor.uid) }),
      type: "MEETING_CANCELLED", title: "Meeting Cancelled", message: `${actor.name} cancelled "${meeting.title}" (${dmy(meeting.date)}): ${reason}`,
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
  let coordinator: MeetingPerson;
  let participants: MeetingPerson[];
  if (m0.kind === "LEADERSHIP") {
    // Anyone of the college: HODs and faculty of every department.
    const everyoneHere = new Map((await listCollegePeople(db, c)).map((p) => [p.uid, p]));
    const missing = [plan.coordinatorUid, ...facultyUids].filter((u) => !everyoneHere.has(u)).length;
    if (missing) throw invalid(`${missing} selected ${missing === 1 ? "person is" : "people are"} not active faculty or HODs of this college with a login.`);
    coordinator = everyoneHere.get(plan.coordinatorUid)!;
    participants = facultyUids.filter((u) => u !== plan.coordinatorUid).map((uid) => everyoneHere.get(uid)!);
  } else {
    const names = await resolveFaculty(db, c, [plan.coordinatorUid, ...facultyUids], m0.departmentName);
    coordinator = { uid: plan.coordinatorUid, name: names.get(plan.coordinatorUid)! };
    participants = facultyUids.filter((u) => u !== plan.coordinatorUid).map((uid) => ({ uid, name: names.get(uid)! }));
  }

  const { cur, meeting, changed, removed, participantUids } = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    // The Principal / VP who accepted stays on the meeting.
    const participantUids = [...new Set([cur.hodUid, ...(cur.leader ? [cur.leader.uid] : []), coordinator.uid, ...participants.map((p) => p.uid)])];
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
    return { cur, meeting: toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData), changed, removed, participantUids };
  });

  const notices: Notice[] = [];
  if (changed) {
    notices.push({ toUids: [coordinator.uid], type: "MEETING_COORDINATOR_CHANGED", title: "You Are the Meeting Coordinator", message: `${actor.name} made you coordinator of "${meeting.title}" on ${dmy(meeting.date)}.`, link: linkFor("FACULTY", id) });
    const old = cur.coordinator;
    if (old && participantUids.includes(old.uid)) {
      notices.push({ toUids: [old.uid], type: "MEETING_COORDINATOR_CHANGED", title: "No Longer the Coordinator", message: `${actor.name} replaced you as coordinator of "${meeting.title}": ${plan.reason}`, link: linkFor("FACULTY", id) });
    }
  }
  const added = participants.filter((p) => !cur.participantUids.includes(p.uid)).map((p) => p.uid);
  if (added.length) notices.push({ toUids: added, type: "MEETING_PLANNED", title: "Added to a Meeting", message: `${actor.name} added you to "${meeting.title}" on ${dmy(meeting.date)} at ${meeting.startTime}.`, link: linkFor("FACULTY", id) });
  if (removed.length) notices.push({ toUids: removed, type: "MEETING_REMOVED", title: "Removed from a Meeting", message: `${actor.name} removed you from "${meeting.title}" (${dmy(meeting.date)}).`, link: linkFor("FACULTY", id) });
  return {
    data: meeting, notices, route: meeting,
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
  if (body.correctionReason !== undefined) return correctRecord(db, c, actor, id, body, ctx);
  const submit = body.submit === true;
  const config = await loadConfig(db, c);
  const mRef = meetingsCol(db, c).doc(id);
  const rRef = recordRef(db, c, id);
  const out = await db.runTransaction(async (tx) => {
    const [mSnap, rSnap] = await Promise.all([tx.get(mRef), tx.get(rRef)]);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(id, mSnap.data()!);
    if (!isCoordinator(m, actor)) throw forbidden("Only the meeting coordinator can write the minutes.");
    if (!canWriteRecord(m.status, m.date, ctx.today, m.startTime, timeOf(ctx))) {
      throw m.status === "PLANNED" ? conflict(`The minutes open when the meeting starts (${dmy(m.date)} at ${m.startTime}).`, "NOT_YET") : conflict("The minutes are already submitted.", "LOCKED");
    }
    const rev = (rSnap.data()?.rev as number | undefined) ?? 0;
    if (body.rev !== rev) throw conflict("The minutes were changed elsewhere. Reload the page and try again.", "STALE");
    const cleaned = cleanRecord(body, config.sections, peopleOf(m), submit, new Set(m.leader ? [m.leader.uid] : []));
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
      const patch = { status: held, heldAt: ctx.now, rev: m.rev + 1, updatedAt: ctx.now };
      tx.update(mRef, patch);
      meeting = toMeeting(id, { ...m, ...patch } as FirebaseFirestore.DocumentData);
    }
    return { meeting, record: toRecord(doc)! };
  });
  return {
    data: out, route: out.meeting,
    notices: submit ? [{ toUids: await audienceOf(db, c, out.meeting, actor.uid), type: "MEETING_RECORD_SUBMITTED", title: "Meeting Minutes Recorded", message: `${actor.name} submitted the minutes of "${out.meeting.title}" (${dmy(out.meeting.date)}).`, link: linkFor("FACULTY", id) }] : [],
    audits: submit ? [{ action: "MEETING_RECORD_SUBMITTED", targetId: id, details: { title: out.meeting.title } }] : [],
  };
}

/**
 * Corrects submitted minutes (a typo, a missed point, attendance) with a reason, until the meeting is closed. The
 * coordinator or the HOD; the minutes stay submitted and every correction is kept. A point an action item is linked
 * to can't be removed.
 */
async function correctRecord(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<{ meeting: Meeting; record: MeetingRecord }>> {
  const reason = clip(body.correctionReason, LIMITS.reason);
  if (!reason) throw invalid("Enter the reason for the correction.");
  const config = await loadConfig(db, c);
  const mRef = meetingsCol(db, c).doc(id);
  const rRef = recordRef(db, c, id);
  const out = await db.runTransaction(async (tx) => {
    const [mSnap, rSnap, aSnap] = await Promise.all([tx.get(mRef), tx.get(rRef), tx.get(actionsCol(db, c).where("meetingId", "==", id))]);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(id, mSnap.data()!);
    if (!isCoordinator(m, actor) && !isMeetingHod(m, actor)) throw forbidden("Only the coordinator or the HOD can correct the minutes.");
    if (!canCorrectRecord(m.status) || rSnap.data()?.status !== "SUBMITTED") throw conflict(m.status === "CLOSED" ? "This meeting is closed." : "Only submitted minutes can be corrected.", "BAD_STATE");
    const rev = (rSnap.data()?.rev as number | undefined) ?? 0;
    if (body.rev !== rev) throw conflict("The minutes were changed elsewhere. Reload the page and try again.", "STALE");
    const cleaned = cleanRecord(body, config.sections, peopleOf(m), true, new Set(m.leader ? [m.leader.uid] : []));
    if (typeof cleaned === "string") throw invalid(cleaned);
    const kept = itemIds(cleaned.sections);
    const lost = aSnap.docs.filter((d) => ((d.get("linkedItemIds") as string[] | undefined) ?? []).some((x) => !kept.has(x)));
    if (lost.length) throw invalid(`Keep the points that action items are linked to (${lost.map((d) => d.get("title")).join(", ")}).`);
    const corrections = [...((rSnap.data()?.corrections as MeetingRecord["corrections"]) ?? []), { at: ctx.now.toISOString(), byName: actor.name, reason }].slice(-MAX_HISTORY);
    const doc: Record<string, unknown> = {
      ...rSnap.data(), sections: cleaned.sections, attendance: cleaned.attendance, status: "SUBMITTED", rev: rev + 1,
      updatedAt: ctx.now, updatedByName: actor.name, corrections,
    };
    tx.set(rRef, doc);
    return { meeting: m, record: toRecord(doc)! };
  });
  return {
    data: out, route: out.meeting,
    notices: [{ toUids: await audienceOf(db, c, out.meeting, actor.uid), type: "MEETING_RECORD_SUBMITTED", title: "Meeting Minutes Corrected", message: `${actor.name} corrected the minutes of "${out.meeting.title}" (${dmy(out.meeting.date)}): ${reason}`, link: linkFor("FACULTY", id) }],
    audits: [{ action: "MEETING_RECORD_CORRECTED", targetId: id, details: { reason } }],
  };
}

/** Only the HOD closes a meeting: the minutes are in and no action item is waiting (a meeting with none can be closed too). */
export async function closeMeeting(db: Firestore, c: string, actor: Actor, id: string, ctx: Ctx): Promise<Outcome<Meeting>> {
  const ref = meetingsCol(db, c).doc(id);
  const meeting = await db.runTransaction(async (tx) => {
    const cur = await loadMeetingTx(tx, ref);
    if (!isMeetingHod(cur, actor)) throw forbidden("Only the HOD can close the meeting.");
    const next = nextMeetingStatus("CLOSE", cur.status);
    if (!next) throw conflict("Only a meeting whose minutes are submitted can be closed.", "BAD_STATE");
    if (!canCloseMeeting(cur.status, cur.actionTotal, cur.actionDone)) throw conflict("Some action items are not accepted yet.", "OPEN_ACTIONS");
    const patch = { status: next, closedAt: ctx.now, rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(ref, patch);
    return toMeeting(id, { ...cur, ...patch } as FirebaseFirestore.DocumentData);
  });
  return {
    data: meeting, route: meeting,
    notices: [{ toUids: await audienceOf(db, c, meeting, actor.uid), type: "MEETING_CLOSED", title: "Meeting Closed", message: `${actor.name} closed "${meeting.title}".`, link: linkFor("FACULTY", id) }],
    audits: [{ action: "MEETING_CLOSED", targetId: id, details: { title: meeting.title } }],
  };
}

/* ---------- action items ---------- */

export async function addAction(db: Firestore, c: string, actor: Actor, id: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  let meetingOf: Meeting | undefined;
  const mRef = meetingsCol(db, c).doc(id);
  const aRef = actionsCol(db, c).doc();
  const action = await db.runTransaction(async (tx) => {
    const [mSnap, rSnap] = await Promise.all([tx.get(mRef), tx.get(recordRef(db, c, id))]);
    if (!mSnap.exists) throw notFound();
    const m = toMeeting(id, mSnap.data()!);
    if (!isCoordinator(m, actor)) throw forbidden("Only the meeting coordinator can add action items.");
    if (!canAddActions(m.status, m.date, ctx.today, m.startTime, timeOf(ctx))) throw conflict(m.status === "CLOSED" ? "This meeting is closed." : `Action items open when the meeting starts (${dmy(m.date)} at ${m.startTime}).`, "BAD_STATE");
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
    return { action: toAction(aRef.id, doc), m };
  }).then(({ action, m }) => { meetingOf = m; return action; });
  return {
    data: action, route: meetingOf,
    notices: [{ toUids: [action.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: "New Action Item", message: `${actor.name} assigned you "${action.title}" from "${action.meetingTitle}". Deadline ${dmy(action.deadline)}.`, link: linkFor("FACULTY", id) }],
    audits: [],
  };
}

export async function editAction(db: Firestore, c: string, actor: Actor, actionId: string, body: Record<string, unknown>, ctx: Ctx): Promise<Outcome<MeetingAction>> {
  let meetingOf: Meeting | undefined;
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
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), reassigned: clean.assigneeUid !== cur.assigneeUid, m };
  }).then((r) => { meetingOf = r.m; return r; });
  return {
    data: action, route: meetingOf,
    notices: [{ toUids: [action.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: reassigned ? "New Action Item" : "Action Item Updated", message: `${actor.name} ${reassigned ? "assigned you" : "updated"} "${action.title}". Deadline ${dmy(action.deadline)}.`, link: linkFor("FACULTY", action.meetingId) }],
    audits: [],
  };
}

export async function removeAction(db: Firestore, c: string, actor: Actor, actionId: string, ctx: Ctx): Promise<Outcome<{ id: string }>> {
  let meetingOf: Meeting | undefined;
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
    tx.delete(aRef);
    tx.update(mRef, { actionTotal: total, updatedAt: ctx.now });
    meetingOf = m;
    return cur;
  });
  return {
    data: { id: actionId }, route: meetingOf,
    notices: [{ toUids: [gone.assigneeUid], type: "MEETING_ACTION_ASSIGNED", title: "Action Item Removed", message: `${actor.name} removed "${gone.title}".`, link: linkFor("FACULTY", gone.meetingId) }],
    audits: [{ action: "MEETING_ACTION_REMOVED", targetId: actionId, details: { title: gone.title, meetingId: gone.meetingId } }],
  };
}

/** Reads what storage holds at a path (size, content type), or null when nothing is there. */
export type FileInfo = (path: string) => Promise<{ size: number; type: string } | null>;

/**
 * The assignee's work: a summary, files (PDF, Word, Excel, ...: uploaded first through the files route), or both.
 * Allowed any time after assignment; after the deadline it is stamped late, not refused. Every file must be one of
 * this action item's own uploads (its folder) and exist in storage (`fileInfo`).
 */
export async function submitAction(
  db: Firestore, c: string, actor: Actor, actionId: string, body: Record<string, unknown>, ctx: Ctx, opts: { fileInfo?: FileInfo } = {},
): Promise<Outcome<MeetingAction>> {
  const summary = clip(body.summary, LIMITS.summary);
  const rawFiles = Array.isArray(body.files) ? body.files : [];
  if (rawFiles.length > ACTION_FILES_MAX) throw invalid(`Attach at most ${ACTION_FILES_MAX} files.`);
  const folder = actionFileFolder(c, actionId);
  const files: ActionFile[] = [];
  for (const raw of rawFiles) {
    const o = (raw ?? {}) as { path?: unknown; name?: unknown };
    const path = typeof o.path === "string" ? o.path : "";
    if (!path.startsWith(folder) || path.includes("..") || files.some((f) => f.path === path)) throw invalid("One of the files does not belong to this action item. Upload it again.");
    const info = opts.fileInfo ? await opts.fileInfo(path) : null;
    if (!info) throw invalid("One of the files was not uploaded. Upload it again.");
    files.push({ path, name: clip(o.name, 120) || path.slice(folder.length), size: info.size, type: info.type });
  }
  if (!summary && files.length === 0) throw invalid("Enter the summary of the work done, or attach a file.");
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
    const round: ActionRound = {
      no: cur.rounds.length + 1, kind: "SUBMITTED", byUid: actor.uid, byName: actor.name, at: ctx.now.toISOString(), text: summary,
      ...(isLate(cur.deadline, ctx.today) ? { late: true } : {}), ...(files.length ? { files } : {}),
    };
    const patch = { status: next, rounds: [...cur.rounds, round].slice(-MAX_ROUNDS), rev: cur.rev + 1, updatedAt: ctx.now };
    tx.update(aRef, patch);
    tx.update(mRef, { actionAwaiting: m.actionAwaiting + 1, updatedAt: ctx.now });
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), meeting: m };
  });
  const reviewers = [...new Set([meeting.coordinator?.uid, meeting.hodUid].filter((u): u is string => !!u && u !== actor.uid))];
  return {
    data: action, route: meeting,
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
  const reviewed = await db.runTransaction(async (tx) => {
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
    tx.update(mRef, { actionAwaiting: Math.max(0, m.actionAwaiting - 1), actionDone: done, updatedAt: ctx.now });
    return { action: toAction(actionId, { ...aSnap.data()!, ...patch }), m };
  });
  const meetingOf = reviewed.m;
  const action = reviewed.action;
  const notices: Notice[] = [{
    toUids: [action.assigneeUid], type: decision === "ACCEPT" ? "MEETING_ACTION_ACCEPTED" : "MEETING_ACTION_RETURNED",
    title: decision === "ACCEPT" ? "Action Item Accepted" : "Action Item Returned",
    message: decision === "ACCEPT" ? `${actor.name} accepted "${action.title}".` : `${actor.name} returned "${action.title}": ${text}`, link: linkFor("FACULTY", action.meetingId),
  }];
  return { data: action, notices, audits: [], route: meetingOf };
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
  // No minutes can exist before the meeting starts (or for a request / a declined one), and the action-item counter
  // on the meeting says when there are none: those reads are skipped.
  const noMinutesYet = ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "DECLINED"].includes(meeting.status)
    || (meeting.status === "PLANNED" && !hasStarted(meeting.date, ctx.today, meeting.startTime, timeOf(ctx)));
  const [rSnap, aDocs, config] = await Promise.all([
    noMinutesYet ? Promise.resolve(null) : recordRef(db, c, id).get(),
    meeting.actionTotal > 0 ? actionsCol(db, c).where("meetingId", "==", id).limit(MAX_ACTIONS_PER_MEETING).get().then((s) => s.docs) : Promise.resolve([]),
    loadConfig(db, c),
  ]);
  const actions = aDocs.map((d) => toAction(d.id, d.data())).sort((a, b) => a.deadline.localeCompare(b.deadline) || a.title.localeCompare(b.title));
  return {
    meeting, record: toRecord(rSnap?.data()), config: { sections: config.sections },
    actions: actions.map((a) => ({ ...a, can: actionCapabilities(meeting, a, actor) })),
    can: capabilitiesFor(meeting, actor, ctx.today, timeOf(ctx)),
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

/* ---------- dashboards: what is waiting on this person ---------- */

export interface MeetingAttention {
  /** Principal / VP: requests waiting for a decision. */
  requests: number;
  /** HOD: proposed times to answer. */
  proposals: number;
  /** HOD / coordinator: submitted action items to accept or return. */
  toReview: number;
  /** Coordinator: meetings that have started with no minutes submitted. */
  minutesDue: number;
  /** Assignee: action items still to submit, and how many of them are past the deadline. */
  myActions: number;
  myActionsLate: number;
}

/**
 * The counts behind the "Needs Your Attention" tiles, read as cheaply as the role allows: a count() for the Principal /
 * VP's requests and the HOD's proposals, the person's own HELD / PLANNED meetings for review and minutes, and their open
 * action items. Every query is one of the indexed list queries.
 */
export async function meetingAttention(db: Firestore, c: string, actor: Actor, ctx: Ctx): Promise<MeetingAttention> {
  const out: MeetingAttention = { requests: 0, proposals: 0, toReview: 0, minutesDue: 0, myActions: 0, myActionsLate: 0 };
  const col = meetingsCol(db, c);
  const jobs: Promise<void>[] = [];
  if (isLeadership(actor)) {
    jobs.push(col.where("status", "==", "REQUESTED").count().get().then((s) => { out.requests = s.data().count; }));
    // Meetings the Principal / VP called: any of them reviews the action items.
    jobs.push(col.where("kind", "==", "LEADERSHIP").where("status", "==", "HELD").get().then((s) => {
      for (const d of s.docs) out.toReview += Number(d.get("actionAwaiting") ?? 0);
    }));
  }
  if (actor.role === "HOD") {
    // By department, so a new HOD also answers / reviews the department's earlier meetings.
    const mine = (q: FirebaseFirestore.Query) => (actor.departmentIds.length
      ? q.where("departmentId", "in", actor.departmentIds.slice(0, 30)) : q.where("hodUid", "==", actor.uid));
    jobs.push(mine(col).where("status", "==", "RESCHEDULE_PROPOSED").count().get().then((s) => { out.proposals = s.data().count; }));
    jobs.push(mine(col).where("status", "==", "HELD").get().then((s) => {
      for (const d of s.docs) out.toReview += Number(d.get("actionAwaiting") ?? 0);
    }));
  }
  if (actor.role !== "MANAGEMENT") {
    jobs.push(col.where("coordinatorUid", "==", actor.uid).where("status", "in", ["PLANNED", "HELD"]).get().then((s) => {
      for (const d of s.docs) {
        const m = toMeeting(d.id, d.data());
        if (m.status === "PLANNED" && canWriteRecord(m.status, m.date, ctx.today, m.startTime, timeOf(ctx))) out.minutesDue += 1;
        out.toReview += m.actionAwaiting;
      }
    }));
    jobs.push(actionsCol(db, c).where("assigneeUid", "==", actor.uid).where("status", "in", ["ASSIGNED", "RETURNED"]).get().then((s) => {
      out.myActions = s.size;
      out.myActionsLate = s.docs.filter((d) => isLate(String(d.get("deadline") ?? ""), ctx.today)).length;
    }));
  }
  await Promise.all(jobs);
  return out;
}

/* ---------- reminders (daily, cron/meeting-reminders) ---------- */

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * One college's meeting reminders for the day, each sent once (a flag on the meeting / action item stops a repeat):
 *   - tomorrow's and today's accepted / planned meetings -> everyone on them;
 *   - a planned meeting whose date has passed with no minutes -> the coordinator and the HOD (once);
 *   - an open action item past its deadline -> the assignee and the reviewers (once).
 * Single-field queries only (date / deadline `in` a few days), so no index is needed. Runs as the system.
 */
export async function meetingReminders(db: Firestore, c: string, ctx: Ctx): Promise<{ notices: Notice[]; marked: number }> {
  const notices: Notice[] = [];
  const marks: { ref: FirebaseFirestore.DocumentReference; patch: Record<string, unknown> }[] = [];
  const tomorrow = addDays(ctx.today, 1);
  const recent = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(ctx.today, -n));

  // Requests nobody decided (or a proposed time nobody answered) before the day: Expired, and the HOD is told.
  const waiting = await meetingsCol(db, c).where("status", "in", ["REQUESTED", "RESCHEDULE_PROPOSED"]).get();
  for (const d of waiting.docs) {
    const m = toMeeting(d.id, d.data());
    if (!requestExpired(m, ctx.today)) continue;
    notices.push(...routeNotices(m, [{
      toUids: [m.hodUid], type: "MEETING_CANCELLED", title: "Meeting Request Expired",
      message: `"${m.title}" (${dmy(m.date)}) was not decided before its date, so it expired. Request a new time if it is still needed.`, link: linkFor("HOD", m.id),
    }]));
    marks.push({ ref: d.ref, patch: { status: nextMeetingStatus("EXPIRE", m.status), expiredAt: ctx.now, rev: m.rev + 1, updatedAt: ctx.now } });
  }

  const coming = await meetingsCol(db, c).where("date", "in", [ctx.today, tomorrow]).get();
  for (const d of coming.docs) {
    const m = toMeeting(d.id, d.data());
    // Accepted but nobody chosen to run it yet: the owner is asked to plan it (once).
    if (m.status === "ACCEPTED" && !d.get("remindedPlan")) {
      notices.push(...routeNotices(m, [{
        toUids: [m.hodUid], type: "MEETING_REMINDER", title: "Plan the Meeting",
        message: `"${m.title}" is ${m.date === tomorrow ? "tomorrow" : "today"} (${dmy(m.date)} at ${m.startTime}) and has no coordinator yet. Choose the coordinator and who attends.`,
        link: linkFor(m.kind === "LEADERSHIP" ? "LEADERSHIP" : "HOD", m.id),
      }]));
      marks.push({ ref: d.ref, patch: { remindedPlan: ctx.now } });
    }
    if (m.status !== "ACCEPTED" && m.status !== "PLANNED") continue;
    // One reminder per meeting: "Tomorrow" when it is planned a day ahead, else "Today".
    const flag = m.date === tomorrow ? "remindedDayBefore" : "remindedOnDay";
    if (d.get("remindedDayBefore") || d.get(flag)) continue;
    notices.push(...routeNotices(m, [{
      // (the owner of a meeting still to plan got "Plan the Meeting" above)
      toUids: m.status === "ACCEPTED" ? m.participantUids.filter((u) => u !== m.hodUid) : m.participantUids, type: "MEETING_REMINDER", title: m.date === tomorrow ? "Meeting Tomorrow" : "Meeting Today",
      message: `"${m.title}" (${m.departmentName}) ${m.date === tomorrow ? "is tomorrow" : "is today"}, ${dmy(m.date)} at ${m.startTime}${m.mode === "ONLINE" ? " (online)" : m.venue ? `, ${m.venue}` : ""}.`,
      link: linkFor("FACULTY", m.id),
    }]));
    marks.push({ ref: d.ref, patch: { [flag]: ctx.now } });
  }

  const past = await meetingsCol(db, c).where("date", "in", recent).get();
  for (const d of past.docs) {
    const m = toMeeting(d.id, d.data());
    if (m.status !== "PLANNED" || d.get("remindedMinutesDue")) continue;
    notices.push(...routeNotices(m, [{
      toUids: [...new Set([m.coordinator?.uid, m.hodUid].filter((u): u is string => !!u))], type: "MEETING_REMINDER", title: "Meeting Minutes Due",
      message: `The minutes of "${m.title}" (${dmy(m.date)}) are not submitted yet.`, link: linkFor("FACULTY", m.id),
    }]));
    marks.push({ ref: d.ref, patch: { remindedMinutesDue: ctx.now } });
  }

  const late = await actionsCol(db, c).where("deadline", "in", recent).get();
  const meetingCache = new Map<string, Meeting | null>();
  for (const d of late.docs) {
    const a = toAction(d.id, d.data());
    if ((a.status !== "ASSIGNED" && a.status !== "RETURNED") || d.get("remindedLate")) continue;
    if (!meetingCache.has(a.meetingId)) {
      const ms = await meetingsCol(db, c).doc(a.meetingId).get();
      meetingCache.set(a.meetingId, ms.exists ? toMeeting(ms.id, ms.data()!) : null);
    }
    const m = meetingCache.get(a.meetingId);
    if (!m || m.status === "CLOSED" || m.status === "CANCELLED") continue;
    notices.push(...routeNotices(m, [{ toUids: [a.assigneeUid], type: "MEETING_REMINDER", title: "Action Item Overdue", message: `"${a.title}" from "${a.meetingTitle}" was due on ${dmy(a.deadline)}.`, link: linkFor("FACULTY", a.meetingId) }]));
    const reviewers = [...new Set([m.coordinator?.uid, m.hodUid].filter((u): u is string => !!u && u !== a.assigneeUid))];
    if (reviewers.length) notices.push(...routeNotices(m, [{ toUids: reviewers, type: "MEETING_REMINDER", title: "Action Item Overdue", message: `${a.assigneeName} has not submitted "${a.title}" (due ${dmy(a.deadline)}).`, link: linkFor("FACULTY", a.meetingId) }]));
    marks.push({ ref: d.ref, patch: { remindedLate: ctx.now } });
  }

  // One update per document (a meeting can get a plan reminder and a meeting reminder in the same run).
  const merged = new Map<string, { ref: FirebaseFirestore.DocumentReference; patch: Record<string, unknown> }>();
  for (const m of marks) {
    const cur = merged.get(m.ref.path);
    merged.set(m.ref.path, { ref: m.ref, patch: { ...(cur?.patch ?? {}), ...m.patch } });
  }
  const updates = [...merged.values()];
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    for (const m of updates.slice(i, i + 400)) batch.update(m.ref, m.patch);
    await batch.commit();
  }
  return { notices: await withoutInactive(db, c, notices.filter((n) => (n.toUids?.length ?? 0) > 0)), marked: marks.length };
}
