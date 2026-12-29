import type {
  ActionMapping, ActionStatus, AgendaItem, AttendanceMark, MeetingConfig, MeetingMode, MeetingPhase,
  MeetingStatus, MeetingType, RecordItem, RecordSectionDef, SectionValue,
} from "@/types/meeting";

// Pure rules for HOD meetings (no Firestore, no clock: callers pass today as YYYY-MM-DD in IST).
// Every state change goes through the two transition tables below; routes never compare statuses inline.

/* ---------- defaults (used until a college saves its own meetingConfig) ---------- */

export const DEFAULT_SECTIONS: RecordSectionDef[] = [
  { key: "mom", label: "Minutes of the Meeting", kind: "TEXT", required: true, active: true },
  { key: "targets", label: "Targets", kind: "ITEMS", required: false, active: true },
  { key: "responsibilities", label: "Responsibilities", kind: "ITEMS", required: false, active: true },
  { key: "deadlines", label: "Deadlines", kind: "ITEMS", required: false, active: true },
  { key: "remarks", label: "Remarks", kind: "TEXT", required: false, active: true },
];

export const DEFAULT_TYPES: MeetingType[] = [
  { id: "general", name: "Department Meeting", fields: [], agendaTemplate: [], active: true },
];

export const DEFAULT_CONFIG: MeetingConfig = { types: DEFAULT_TYPES, sections: DEFAULT_SECTIONS, rev: 0 };

export const LIMITS = {
  title: 150, purpose: 1000, venue: 150, link: 300, agendaItems: 30, agendaTitle: 200, agendaNotes: 500,
  participants: 60, reason: 500, remark: 500, sectionText: 20000, listPoints: 100, pointText: 500,
  actionTitle: 200, actionDetails: 1000, responsibility: 500, mappings: 20, mappingText: 200, linked: 20, summary: 3000,
  extraValue: 200,
} as const;

/* ---------- small checks ---------- */

export const isDateKey = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export const isTimeKey = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const newId = (prefix: string, i: number) => `${prefix}${i + 1}`;

export function phaseOf(date: string, today: string): MeetingPhase {
  return date > today ? "UPCOMING" : date === today ? "TODAY" : "PAST_DATE";
}

/* ---------- meeting transitions ---------- */

export type MeetingEvent =
  | "ACCEPT" | "DECLINE" | "PROPOSE" | "CONFIRM_PROPOSAL" | "PLAN" | "SUBMIT_RECORD" | "CLOSE" | "CANCEL" | "CHANGE_TIME" | "EXPIRE";

const MEETING_TRANSITIONS: Record<MeetingEvent, { from: MeetingStatus[]; to: MeetingStatus }> = {
  ACCEPT: { from: ["REQUESTED"], to: "ACCEPTED" },
  DECLINE: { from: ["REQUESTED"], to: "DECLINED" },
  PROPOSE: { from: ["REQUESTED"], to: "RESCHEDULE_PROPOSED" },
  CONFIRM_PROPOSAL: { from: ["RESCHEDULE_PROPOSED"], to: "ACCEPTED" },
  PLAN: { from: ["ACCEPTED", "PLANNED"], to: "PLANNED" },
  SUBMIT_RECORD: { from: ["PLANNED"], to: "HELD" },
  CLOSE: { from: ["HELD"], to: "CLOSED" },
  CANCEL: { from: ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED"], to: "CANCELLED" },
  // The HOD moves the date / time (an edit, or a counter-proposal): it goes back to the Principal / VP for a decision.
  CHANGE_TIME: { from: ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED"], to: "REQUESTED" },
  // Still waiting for a decision (or for the HOD's answer to a proposed time) once the day has passed.
  EXPIRE: { from: ["REQUESTED", "RESCHEDULE_PROPOSED"], to: "EXPIRED" },
};

/** A request is out of date once its day has passed (with a proposed time: once that day has passed too). */
export const requestExpired = (m: { status: MeetingStatus; date: string; proposal?: { date: string } }, today: string) =>
  (m.status === "REQUESTED" && m.date < today) || (m.status === "RESCHEDULE_PROPOSED" && m.date < today && (!m.proposal || m.proposal.date < today));

/** Accepted but no coordinator chosen, and the day has passed: shown "Overdue: Not Planned". */
export const overdueUnplanned = (m: { status: MeetingStatus; date: string }, today: string) => m.status === "ACCEPTED" && m.date < today;

/** Statuses in which the HOD may still edit the request (title, agenda, venue, date / time ...). */
export const EDITABLE_STATUSES: MeetingStatus[] = ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED"];

/** Minutes of a meeting with no end time are taken as one hour long (for clash checks). */
export const DEFAULT_MEETING_MINUTES = 60;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Two meetings on the same day whose times overlap (an open end counts as one hour). */
export function meetingsOverlap(
  a: { date: string; startTime: string; endTime?: string }, b: { date: string; startTime: string; endTime?: string },
): boolean {
  if (a.date !== b.date || !isTimeKey(a.startTime) || !isTimeKey(b.startTime)) return false;
  const span = (m: { startTime: string; endTime?: string }) => {
    const s = toMin(m.startTime);
    return [s, m.endTime && isTimeKey(m.endTime) && toMin(m.endTime) > s ? toMin(m.endTime) : s + DEFAULT_MEETING_MINUTES] as const;
  };
  const [as, ae] = span(a);
  const [bs, be] = span(b);
  return as < be && bs < ae;
}

/** The status an event leads to, or null when the meeting is not in a state that allows it. */
export function nextMeetingStatus(event: MeetingEvent, from: MeetingStatus): MeetingStatus | null {
  const t = MEETING_TRANSITIONS[event];
  return t.from.includes(from) ? t.to : null;
}

/**
 * Has the meeting started: a later day, or today at / after its start time. `nowTime` (HH:MM, IST) left out = judged by
 * the date alone.
 */
export const hasStarted = (date: string, today: string, startTime?: string, nowTime?: string) =>
  date < today || (date === today && (!nowTime || !startTime || nowTime >= startTime));
/** Minutes can be written once the meeting has started (not before) and until they are submitted. */
export const canWriteRecord = (status: MeetingStatus, date: string, today: string, startTime?: string, nowTime?: string) =>
  status === "PLANNED" && hasStarted(date, today, startTime, nowTime);
/** Action items can be added while the minutes are open (once started) and after submit until the meeting closes. */
export const canAddActions = (status: MeetingStatus, date: string, today: string, startTime?: string, nowTime?: string) =>
  (status === "PLANNED" && hasStarted(date, today, startTime, nowTime)) || status === "HELD";
/** Submitted minutes can be corrected (with a reason) until the meeting is closed. */
export const canCorrectRecord = (status: MeetingStatus) => status === "HELD";
/** Coordinator / participants can be changed any time up to and including HELD (not once closed). */
export const canReplan = (status: MeetingStatus) => status === "ACCEPTED" || status === "PLANNED" || status === "HELD";

/** Closing (HOD only): held, and nothing left to review (zero action items is fine). Nothing closes by itself. */
export const canCloseMeeting = (status: MeetingStatus, actionTotal: number, actionDone: number) =>
  status === "HELD" && actionDone >= actionTotal;

/* ---------- action transitions ---------- */

export type ActionEvent = "SUBMIT" | "RETURN" | "ACCEPT";

const ACTION_TRANSITIONS: Record<ActionEvent, { from: ActionStatus[]; to: ActionStatus }> = {
  SUBMIT: { from: ["ASSIGNED", "RETURNED"], to: "SUBMITTED" },
  RETURN: { from: ["SUBMITTED"], to: "RETURNED" },
  ACCEPT: { from: ["SUBMITTED"], to: "ACCEPTED" },
};

export function nextActionStatus(event: ActionEvent, from: ActionStatus): ActionStatus | null {
  const t = ACTION_TRANSITIONS[event];
  return t.from.includes(from) ? t.to : null;
}

export const isLate = (deadline: string, today: string) => today > deadline;

/* ---------- cleaning request bodies (return the clean value, or an error message) ---------- */

export interface CleanRequest {
  typeId: string; typeName: string; title: string; purpose: string; date: string; startTime: string; endTime: string;
  mode: MeetingMode; venue: string; link: string; extra: Record<string, string>; agenda: AgendaItem[];
}

export function cleanRequest(body: Record<string, unknown>, types: MeetingType[], today: string): CleanRequest | string {
  const type = types.find((t) => t.id === body.typeId && t.active);
  if (!type) return "Select a meeting type.";
  const title = clip(body.title, LIMITS.title);
  if (!title) return "Enter the meeting title.";
  if (!isDateKey(body.date)) return "Select the meeting date.";
  if (body.date < today) return "The meeting date can't be in the past.";
  if (!isTimeKey(body.startTime)) return "Enter the start time.";
  const endTime = body.endTime === "" || body.endTime == null ? "" : body.endTime;
  if (endTime !== "" && (!isTimeKey(endTime) || endTime <= body.startTime)) return "The end time must be after the start time.";
  const mode: MeetingMode = body.mode === "ONLINE" ? "ONLINE" : "IN_PERSON";
  const venue = clip(body.venue, LIMITS.venue);
  const link = clip(body.link, LIMITS.link);
  if (mode === "IN_PERSON" && !venue) return "Enter the venue.";
  if (mode === "ONLINE" && !/^https?:\/\//i.test(link)) return "Enter the meeting link, starting with http:// or https://.";

  const extraIn = (body.extra && typeof body.extra === "object" ? body.extra : {}) as Record<string, unknown>;
  const extra: Record<string, string> = {};
  for (const f of type.fields) {
    const v = clip(extraIn[f.key], LIMITS.extraValue);
    if (f.required && !v) return `Enter ${f.label}.`;
    if (v) extra[f.key] = v;
  }

  const agenda: AgendaItem[] = [];
  for (const a of (Array.isArray(body.agenda) ? body.agenda : []).slice(0, LIMITS.agendaItems)) {
    const o = (a ?? {}) as Record<string, unknown>;
    const t = clip(o.title, LIMITS.agendaTitle);
    if (!t) continue;
    const notes = clip(o.notes, LIMITS.agendaNotes);
    agenda.push({ id: newId("a", agenda.length), title: t, ...(notes ? { notes } : {}) });
  }
  if (agenda.length === 0) return "Add at least one agenda point.";
  return {
    typeId: type.id, typeName: type.name, title, purpose: clip(body.purpose, LIMITS.purpose), date: body.date,
    startTime: body.startTime, endTime, mode, venue: mode === "IN_PERSON" ? venue : "", link: mode === "ONLINE" ? link : "",
    extra, agenda,
  };
}

export interface CleanPlan { coordinatorUid: string; participantUids: string[]; reason: string }

/** The HOD's plan: one coordinator + the faculty who attend. The coordinator is listed apart from the others. */
export function cleanPlan(body: Record<string, unknown>): CleanPlan | string {
  const coordinatorUid = clip(body.coordinatorUid, 128);
  if (!coordinatorUid) return "Select the faculty coordinator.";
  const list = Array.isArray(body.participantUids) ? body.participantUids : [];
  const uids = [...new Set(list.filter((u): u is string => typeof u === "string" && u.trim() !== "").map((u) => u.trim()))];
  if (uids.length > LIMITS.participants) return `A meeting can have at most ${LIMITS.participants} faculty.`;
  return { coordinatorUid, participantUids: uids.filter((u) => u !== coordinatorUid), reason: clip(body.reason, LIMITS.reason) };
}

/** Replacing an existing coordinator needs a reason (it is kept in the history). */
export function coordinatorChangeError(currentUid: string | undefined, nextUid: string, reason: string): string | null {
  if (currentUid && currentUid !== nextUid && !reason) return "Enter the reason for changing the coordinator.";
  return null;
}

export interface Decision { decision: "ACCEPT" | "DECLINE" | "PROPOSE"; remark: string; date?: string; startTime?: string }

export function cleanDecision(body: Record<string, unknown>, today: string): Decision | string {
  const decision = body.decision;
  if (decision !== "ACCEPT" && decision !== "DECLINE" && decision !== "PROPOSE") return "Select a decision.";
  const remark = clip(body.remark, LIMITS.remark);
  if (decision !== "ACCEPT" && !remark) return decision === "DECLINE" ? "Enter the reason for declining." : "Enter a note for the HOD.";
  if (decision === "PROPOSE") {
    if (!isDateKey(body.date) || body.date < today) return "Select the proposed date.";
    if (!isTimeKey(body.startTime)) return "Enter the proposed start time.";
    return { decision, remark, date: body.date, startTime: body.startTime };
  }
  return { decision, remark };
}

/**
 * Minutes. Unknown sections are ignored; required ones must be filled only when the record is submitted.
 * `people` = uid -> name of everyone in the meeting (HOD, coordinator, faculty): owners and attendance may name only them.
 */
export function cleanRecord(
  body: Record<string, unknown>, sections: RecordSectionDef[], people: Map<string, string>, submit: boolean,
  /** People who may be marked but need not be (the Principal / VP attending). */
  optional: ReadonlySet<string> = new Set(),
): { sections: Record<string, SectionValue>; attendance: Record<string, AttendanceMark> } | string {
  const input = (body.sections && typeof body.sections === "object" ? body.sections : {}) as Record<string, unknown>;
  const out: Record<string, SectionValue> = {};
  for (const s of sections.filter((x) => x.active)) {
    const v = input[s.key];
    if (s.kind === "TEXT") {
      const t = clip(v, LIMITS.sectionText);
      out[s.key] = t;
      if (submit && s.required && !t) return `Fill in ${s.label}.`;
    } else if (s.kind === "LIST") {
      const lines = (Array.isArray(v) ? v : []).map((x) => clip(x, LIMITS.pointText)).filter(Boolean).slice(0, LIMITS.listPoints);
      out[s.key] = lines;
      if (submit && s.required && lines.length === 0) return `Add at least one point to ${s.label}.`;
    } else {
      const items: RecordItem[] = [];
      const seen = new Set<string>();
      for (const raw of (Array.isArray(v) ? v : []).slice(0, LIMITS.listPoints)) {
        const o = (raw ?? {}) as Record<string, unknown>;
        const text = clip(o.text, LIMITS.pointText);
        if (!text) continue;
        let id = clip(o.id, 40) || newId("i", items.length);
        while (seen.has(id)) id = `${id}_`;
        seen.add(id);
        const item: RecordItem = { id, text };
        const ownerUid = clip(o.ownerUid, 128);
        if (ownerUid) {
          const name = people.get(ownerUid);
          if (!name) return `${s.label}: the owner must be someone in the meeting.`;
          item.ownerUid = ownerUid; item.ownerName = name;
        }
        if (o.date !== undefined && o.date !== "" && o.date !== null) {
          if (!isDateKey(o.date)) return `${s.label}: enter a valid date.`;
          item.date = o.date;
        }
        items.push(item);
      }
      out[s.key] = items;
      if (submit && s.required && items.length === 0) return `Add at least one point to ${s.label}.`;
    }
  }
  const attIn = (body.attendance && typeof body.attendance === "object" ? body.attendance : {}) as Record<string, unknown>;
  const attendance: Record<string, AttendanceMark> = {};
  for (const [uid, mark] of Object.entries(attIn)) {
    if (people.has(uid) && (mark === "PRESENT" || mark === "ABSENT" || mark === "EXCUSED")) attendance[uid] = mark;
  }
  if (submit && [...people.keys()].some((u) => !attendance[u] && !optional.has(u))) return "Mark attendance for everyone before submitting.";
  return { sections: out, attendance };
}

export interface CleanAction {
  title: string; details: string; responsibility: string; deadline: string; assigneeUid: string;
  mappings: ActionMapping[]; linkedItemIds: string[];
}

export function cleanAction(body: Record<string, unknown>, assignable: Set<string>, meetingDate: string): CleanAction | string {
  const title = clip(body.title, LIMITS.actionTitle);
  if (!title) return "Enter the action item.";
  const assigneeUid = clip(body.assigneeUid, 128);
  if (!assigneeUid || !assignable.has(assigneeUid)) return "Select a faculty member from the meeting.";
  if (!isDateKey(body.deadline)) return "Select the deadline.";
  if (body.deadline < meetingDate) return "The deadline can't be before the meeting date.";
  const responsibility = clip(body.responsibility, LIMITS.responsibility);
  if (!responsibility) return "Enter the responsibility.";
  const mappings: ActionMapping[] = [];
  for (const m of (Array.isArray(body.mappings) ? body.mappings : []).slice(0, LIMITS.mappings)) {
    const o = (m ?? {}) as Record<string, unknown>;
    const label = clip(o.label, LIMITS.mappingText);
    const value = clip(o.value, LIMITS.mappingText);
    if (label && value) mappings.push({ label, value });
  }
  const linkedItemIds = [...new Set((Array.isArray(body.linkedItemIds) ? body.linkedItemIds : []).filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 40)))].slice(0, LIMITS.linked);
  return { title, details: clip(body.details, LIMITS.actionDetails), responsibility, deadline: body.deadline, assigneeUid, mappings, linkedItemIds };
}

/** The college's meeting setup: types with their own fields + record sections. Always keeps one active type and the MoM. */
export function cleanConfig(body: Record<string, unknown>): { types: MeetingType[]; sections: RecordSectionDef[] } | string {
  const types: MeetingType[] = [];
  const typeIds = new Set<string>();
  for (const raw of (Array.isArray(body.types) ? body.types : []).slice(0, 30)) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const name = clip(o.name, 80);
    if (!name) continue;
    const id = clip(o.id, 40) || `t${types.length + 1}${Date.now().toString(36)}`;
    if (typeIds.has(id)) return "Meeting types can't repeat.";
    typeIds.add(id);
    const fields = (Array.isArray(o.fields) ? o.fields : []).slice(0, 15).flatMap((f, i) => {
      const fo = (f ?? {}) as Record<string, unknown>;
      const label = clip(fo.label, 60);
      return label ? [{ key: clip(fo.key, 40) || `f${i + 1}`, label, required: fo.required === true }] : [];
    });
    const agendaTemplate = (Array.isArray(o.agendaTemplate) ? o.agendaTemplate : []).map((a) => clip(a, LIMITS.agendaTitle)).filter(Boolean).slice(0, LIMITS.agendaItems);
    types.push({ id, name, fields, agendaTemplate, active: o.active !== false });
  }
  if (!types.some((t) => t.active)) return "Keep at least one active meeting type.";
  const sections: RecordSectionDef[] = [];
  const keys = new Set<string>();
  for (const raw of (Array.isArray(body.sections) ? body.sections : []).slice(0, 20)) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const label = clip(o.label, 80);
    if (!label) continue;
    const key = clip(o.key, 40) || `s${sections.length + 1}${Date.now().toString(36)}`;
    if (keys.has(key)) return "Section keys can't repeat.";
    keys.add(key);
    sections.push({ key, label, kind: o.kind === "LIST" || o.kind === "ITEMS" ? o.kind : "TEXT", required: o.required === true, active: o.active !== false });
  }
  if (!sections.some((s) => s.key === "mom" && s.active)) return "The Minutes of the Meeting section must stay.";
  return { types, sections };
}
