import type { Meeting, MeetingAction } from "@/types/meeting";
import { canAddActions, canCloseMeeting, canReplan, canWriteRecord } from "./rules";

// Who may see / do what on a meeting. Pure: no Firestore. Every API route re-checks through these,
// and the UI only reads `capabilitiesFor` (it never decides anything itself).

export type ActorRole = "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "PANEL_MEMBER" | "MANAGEMENT";

export interface Actor {
  uid: string;
  name: string;
  role: ActorRole;
  /** Departments this person heads (HOD only). */
  departmentIds: string[];
}

export const isLeadership = (a: Pick<Actor, "role">) => a.role === "PRINCIPAL" || a.role === "VICE_PRINCIPAL";

/** The HOD who raised it, or any HOD of its department. */
export const isMeetingHod = (m: Pick<Meeting, "hodUid" | "departmentId">, a: Actor) =>
  a.role === "HOD" && (m.hodUid === a.uid || a.departmentIds.includes(m.departmentId));

export const isCoordinator = (m: Pick<Meeting, "coordinator">, a: Pick<Actor, "uid">) => !!m.coordinator && m.coordinator.uid === a.uid;

/** Anyone named on the meeting (HOD, coordinator, faculty). */
export const isParticipant = (m: { participantUids?: string[] }, a: Pick<Actor, "uid">) => !!m.participantUids?.includes(a.uid);

/** Participants + the HOD side, Principal / VP / College Admin (the whole college), Management (read only). */
export function canViewMeeting(m: Meeting & { participantUids?: string[] }, a: Actor): boolean {
  if (isLeadership(a) || a.role === "MANAGEMENT") return true;
  return isMeetingHod(m, a) || isParticipant(m, a);
}

/** Principal / VP may take a decision only while it is waiting for one. */
export const canDecide = (m: Pick<Meeting, "status">, a: Actor) => isLeadership(a) && m.status === "REQUESTED";

export const canReviewAction = (m: Pick<Meeting, "hodUid" | "departmentId" | "coordinator">, a: Actor) =>
  isMeetingHod(m, a) || isCoordinator(m, a);

export interface Capabilities {
  decide: boolean;
  respondToProposal: boolean;
  cancel: boolean;
  plan: boolean;
  writeRecord: boolean;
  addAction: boolean;
  reviewActions: boolean;
  close: boolean;
}

/** What the viewer can do right now, for the UI to show / hide buttons. The routes enforce the same rules. */
export function capabilitiesFor(m: Meeting, a: Actor, today: string): Capabilities {
  const hod = isMeetingHod(m, a);
  const coordinator = isCoordinator(m, a);
  return {
    decide: canDecide(m, a),
    respondToProposal: hod && m.status === "RESCHEDULE_PROPOSED",
    cancel: hod && ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED"].includes(m.status) && m.actionTotal === 0,
    plan: hod && canReplan(m.status),
    writeRecord: coordinator && canWriteRecord(m.status, m.date, today),
    addAction: coordinator && canAddActions(m.status, m.date, today),
    reviewActions: (hod || coordinator) && m.status !== "CLOSED",
    close: (hod || coordinator) && canCloseMeeting(m.status, m.actionTotal, m.actionDone),
  };
}

/** Per-action buttons: the assignee submits / revises, the coordinator or HOD reviews. */
export function actionCapabilities(m: Meeting, act: MeetingAction, a: Actor): { submit: boolean; review: boolean; edit: boolean; remove: boolean } {
  const reviewer = canReviewAction(m, a);
  return {
    submit: act.assigneeUid === a.uid && (act.status === "ASSIGNED" || act.status === "RETURNED") && m.status !== "CLOSED",
    review: reviewer && act.status === "SUBMITTED",
    edit: reviewer && (act.status === "ASSIGNED" || act.status === "RETURNED"),
    remove: reviewer && act.status === "ASSIGNED",
  };
}

/* ---------- list scoping ---------- */

export type ListScope = "inbox" | "mine" | "participating" | "coordinating" | "college";

export interface ListFilter { field: string; op: "==" | "in" | "array-contains"; value: unknown }
export interface ListPlan { filters: ListFilter[]; direction: "asc" | "desc" }

export interface ListParams { scope: string; status?: string; departmentId?: string }

const ALL_STATUSES = ["REQUESTED", "RESCHEDULE_PROPOSED", "ACCEPTED", "PLANNED", "HELD", "CLOSED", "DECLINED", "CANCELLED"];

/**
 * The Firestore filters for one list screen, ordered by meeting date. The scope decides who may ask
 * ("NOT_ALLOWED" otherwise) and ALWAYS adds the viewer's own key, so a client can never widen a list by
 * editing parameters. Each plan maps to one composite index (firestore.indexes.json).
 */
export function planList(a: Actor, p: ListParams): ListPlan | "NOT_ALLOWED" | "BAD_STATUS" | "BAD_SCOPE" {
  const status = p.status && ALL_STATUSES.includes(p.status) ? p.status : undefined;
  if (p.status && !status) return "BAD_STATUS";
  const f: ListFilter[] = [];
  switch (p.scope) {
    case "inbox": // waiting for a Principal / VP decision
      if (!isLeadership(a)) return "NOT_ALLOWED";
      return { filters: [{ field: "status", op: "==", value: "REQUESTED" }], direction: "asc" };
    case "mine": // the HOD's own requests
      if (a.role !== "HOD") return "NOT_ALLOWED";
      f.push({ field: "hodUid", op: "==", value: a.uid });
      if (status) f.push({ field: "status", op: "==", value: status });
      return { filters: f, direction: "desc" };
    case "participating": // any role that can be named on a meeting
      if (a.role === "MANAGEMENT") return "NOT_ALLOWED";
      f.push({ field: "participantUids", op: "array-contains", value: a.uid });
      if (status) f.push({ field: "status", op: "==", value: status });
      return { filters: f, direction: "desc" };
    case "coordinating": // the coordinator's dashboard
      if (a.role === "MANAGEMENT") return "NOT_ALLOWED";
      f.push({ field: "coordinatorUid", op: "==", value: a.uid });
      f.push({ field: "status", op: "in", value: status ? [status] : ["PLANNED", "HELD"] });
      return { filters: f, direction: "asc" };
    case "college": // history across the college
      if (!isLeadership(a) && a.role !== "MANAGEMENT") return "NOT_ALLOWED";
      if (p.departmentId) f.push({ field: "departmentId", op: "==", value: p.departmentId });
      if (status) f.push({ field: "status", op: "==", value: status });
      return { filters: f, direction: "desc" };
    default:
      return "BAD_SCOPE";
  }
}
