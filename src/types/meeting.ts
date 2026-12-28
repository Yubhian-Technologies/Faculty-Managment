// HOD meetings with the Principal / Vice Principal (lib/meetings). Collections under colleges/{c}/:
//   meetings/{id}                 the meeting (what lists read; counters included)
//   meetings/{id}/record/main     the minutes (read only when a meeting is opened)
//   meetingActions/{id}           one action item per document (so "My Actions" is one indexed query)
//   settings/meetingConfig        dynamic meeting types + record sections (defaults in code)

export type MeetingStatus =
  | "REQUESTED"            // HOD asked; waiting for the Principal / VP
  | "RESCHEDULE_PROPOSED"  // Principal / VP proposed another time; waiting for the HOD
  | "ACCEPTED"             // approved; the HOD plans it
  | "PLANNED"              // coordinator + participants set
  | "HELD"                 // minutes submitted; action items running
  | "CLOSED"               // every action item accepted
  | "DECLINED"
  | "CANCELLED"
  | "EXPIRED";             // nobody decided the request before its date (the daily job, lib/meetings/server.ts)

/** IN_PROGRESS is never stored: a PLANNED meeting is "today" / "overdue" by its date (IST). */
export type MeetingPhase = "UPCOMING" | "TODAY" | "PAST_DATE";

export type MeetingMode = "IN_PERSON" | "ONLINE";
export type ApproverRole = "PRINCIPAL" | "VICE_PRINCIPAL";

export interface AgendaItem {
  id: string;
  title: string;
  notes?: string;
}

export interface MeetingPerson {
  uid: string;
  name: string;
  /** Meetings the Principal / VP call: the person's department, and whether they are an HOD (for the tags and the links). */
  department?: string;
  hod?: boolean;
}

/** HOD = an HOD asked the Principal / VP for it (the default); LEADERSHIP = the Principal / VP called it themselves. */
export type MeetingKind = "HOD" | "LEADERSHIP";

export interface CoordinatorChange {
  at: string; // ISO
  byUid: string;
  byName: string;
  fromUid: string | null;
  fromName: string | null;
  toUid: string;
  toName: string;
  reason: string;
}

export interface Meeting {
  id: string;
  /** Left out on HOD meetings saved before Principal / VP meetings existed. */
  kind?: MeetingKind;
  typeId: string;
  typeName: string;
  title: string;
  purpose: string;
  date: string; // YYYY-MM-DD (IST)
  startTime: string; // HH:MM
  endTime: string; // HH:MM or ""
  mode: MeetingMode;
  venue: string;
  link: string;
  extra: Record<string, string>; // the meeting type's own metadata fields
  agenda: AgendaItem[];
  departmentId: string;
  departmentName: string;
  hodUid: string;
  hodName: string;
  requestedTo: ApproverRole[];
  status: MeetingStatus;
  rev: number;
  decision?: { decision: "ACCEPT" | "DECLINE"; byUid: string; byName: string; byRole?: ApproverRole; at: string; remark: string };
  proposal?: { date: string; startTime: string; byUid: string; byName: string; byRole?: ApproverRole; at: string; remark: string };
  /** The Principal / VP who accepted it (or whose proposed time the HOD took): attends, is in the attendance, gets the notices. */
  leader?: MeetingPerson & { role?: ApproverRole };
  coordinator?: MeetingPerson;
  coordinatorUid?: string; // flat copy of coordinator.uid, for the coordinator's dashboard query
  participants: MeetingPerson[]; // faculty added by the HOD (not the HOD / coordinator)
  /** HOD + coordinator + participants: one `array-contains` query gives a person's meeting history. */
  participantUids: string[];
  coordinatorHistory: CoordinatorChange[];
  actionTotal: number;
  actionDone: number;
  /** Action items submitted and waiting for the coordinator / HOD (badge without reading the actions). */
  actionAwaiting: number;
  createdAt?: string;
  updatedAt?: string;
  heldAt?: string;
  closedAt?: string;
}

/* ---------- configuration (dynamic) ---------- */

export interface MeetingField {
  key: string;
  label: string;
  required: boolean;
}

export interface MeetingType {
  id: string;
  name: string;
  fields: MeetingField[];
  agendaTemplate: string[];
  active: boolean;
}

/** TEXT = free text, LIST = one line per point, ITEMS = points that can name an owner and a date. */
export type SectionKind = "TEXT" | "LIST" | "ITEMS";

export interface RecordSectionDef {
  key: string;
  label: string;
  kind: SectionKind;
  required: boolean;
  active: boolean;
}

export interface MeetingConfig {
  types: MeetingType[];
  sections: RecordSectionDef[];
  rev: number;
}

/* ---------- the minutes ---------- */

export interface RecordItem {
  id: string;
  text: string;
  ownerUid?: string;
  ownerName?: string;
  date?: string; // YYYY-MM-DD
}

export type SectionValue = string | string[] | RecordItem[];
export type AttendanceMark = "PRESENT" | "ABSENT" | "EXCUSED";

export interface MeetingRecord {
  sections: Record<string, SectionValue>;
  attendance: Record<string, AttendanceMark>;
  status: "DRAFT" | "SUBMITTED";
  rev: number;
  updatedAt?: string;
  updatedByName?: string;
  submittedAt?: string;
  submittedByName?: string;
  /** Changes made after the minutes were submitted (coordinator or HOD, with a reason). */
  corrections?: { at: string; byName: string; reason: string }[];
}

/* ---------- action items ---------- */

export type ActionStatus = "ASSIGNED" | "SUBMITTED" | "RETURNED" | "ACCEPTED";

export interface ActionMapping {
  label: string;
  value: string;
}

/** A file attached to a submission (lib/meetings/files.ts): stored at `path`, `name` for display only. */
export interface ActionFile {
  path: string;
  name: string;
  size: number;
  type: string;
}

export interface ActionRound {
  no: number;
  kind: "SUBMITTED" | "RETURNED" | "ACCEPTED";
  byUid: string;
  byName: string;
  at: string;
  text: string; // the faculty's summary, or the reviewer's remark
  late?: boolean;
  /** The work itself, attached to a submission. */
  files?: ActionFile[];
}

export interface MeetingAction {
  id: string;
  meetingId: string;
  meetingTitle: string;
  departmentName: string;
  title: string;
  details: string;
  responsibility: string;
  deadline: string; // YYYY-MM-DD
  assigneeUid: string;
  assigneeName: string;
  assignedByUid: string;
  assignedByName: string;
  /** Free mappings the coordinator adds (e.g. "Target" -> "NBA criteria 4", "Course" -> "CSE-A"). */
  mappings: ActionMapping[];
  /** Ids of items in the minutes (targets / responsibilities) this action serves. */
  linkedItemIds: string[];
  status: ActionStatus;
  rounds: ActionRound[];
  rev: number;
  createdAt?: string;
  updatedAt?: string;
}
