import type { ApprovalRequest, RequestStatus } from "@/lib/approvals/types";
import type { AfterProofStatus, PermissionPayload } from "./types";

// The states a student permission moves through, and what each one allows - in ONE place. The screens used to repeat
// these conditions (`status === "APPROVED" && proofLater && afterProof?.status !== "VERIFIED" ...`) in every card, badge
// and feed, so a new state had to be added in several files. They now ask this module and only draw the answer.
//
//   request  PENDING -> APPROVED | REJECTED | CANCELLED (withdrawn);  APPROVED -> REVOKED | CANCELLED (while proof is open)
//   sent back  a PENDING request with an OPEN correction waits for the requester, not for an approver
//   proof    (proof-after-event only, on an APPROVED request)  PENDING -> SUBMITTED -> VERIFIED | REJECTED | RETURNED -> SUBMITTED ...

export type PermissionView = ApprovalRequest<PermissionPayload>;

/** The lifecycle fields the helpers read, so a list row or a test fixture can be passed without the whole request. */
export type LifecycleInput = Pick<PermissionView, "status"> & { payload: Pick<PermissionPayload, "proofLater" | "afterProof" | "correction"> };

export type RequestAction =
  | "APPROVE" | "REJECT" | "CANCEL" | "REVOKE" | "RETRY"
  | "SUBMIT_PROOF" | "VERIFY_PROOF" | "RETURN_PROOF" | "REJECT_PROOF" | "MARK_DOCS_RECEIVED"
  | "EDIT" | "RETURN_FOR_CORRECTION" | "RESUBMIT" | "ADD_DOCUMENTS";

export const REQUEST_ACTIONS = [
  "APPROVE", "REJECT", "CANCEL", "REVOKE", "RETRY", "SUBMIT_PROOF", "VERIFY_PROOF", "RETURN_PROOF", "REJECT_PROOF",
  "MARK_DOCS_RECEIVED", "EDIT", "RETURN_FOR_CORRECTION", "RESUBMIT", "ADD_DOCUMENTS",
] as const satisfies readonly RequestAction[];
export const isRequestAction = (v: unknown): v is RequestAction => typeof v === "string" && (REQUEST_ACTIONS as readonly string[]).includes(v);

/** The proof state of a proof-after-event request; null when the request is not proof-after-event (or not approved yet). */
export function proofPhase(r: LifecycleInput): AfterProofStatus | null {
  if (r.status !== "APPROVED" || !r.payload.proofLater) return null;
  return r.payload.afterProof?.status ?? "PENDING";
}

/** Approved on duty and still waiting for a proof decision: the student may upload, an approver may decide, anyone may withdraw. */
export function isProofOpen(r: LifecycleInput): boolean {
  const phase = proofPhase(r);
  return phase !== null && phase !== "VERIFIED" && phase !== "REJECTED";
}

/** An approver sent the request back and it waits for the requester to correct it. */
export const isSentBack = (r: LifecycleInput): boolean => r.status === "PENDING" && r.payload.correction?.status === "OPEN";

/** Every state a request can be in, as one value. */
export type LifecycleState =
  | "PENDING" | "SENT_BACK" | "APPROVED"
  | "PROOF_PENDING" | "PROOF_SUBMITTED" | "PROOF_RETURNED" | "PROOF_VERIFIED" | "PROOF_REJECTED"
  | "REJECTED" | "WITHDRAWN" | "REVOKED";

const PROOF_STATE: Record<AfterProofStatus, LifecycleState> = {
  PENDING: "PROOF_PENDING", SUBMITTED: "PROOF_SUBMITTED", RETURNED: "PROOF_RETURNED", VERIFIED: "PROOF_VERIFIED", REJECTED: "PROOF_REJECTED",
};
const PLAIN_STATE: Record<Exclude<RequestStatus, "PENDING" | "APPROVED">, LifecycleState> = { REJECTED: "REJECTED", CANCELLED: "WITHDRAWN", REVOKED: "REVOKED" };

export function lifecycleOf(r: LifecycleInput): LifecycleState {
  if (r.status === "PENDING") return isSentBack(r) ? "SENT_BACK" : "PENDING";
  if (r.status === "APPROVED") { const phase = proofPhase(r); return phase ? PROOF_STATE[phase] : "APPROVED"; }
  return PLAIN_STATE[r.status];
}

/** How a state reads: the meaning colour (warning = waiting, success = counts, danger = refused) and its text label. */
export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export const STATE_DISPLAY: Record<LifecycleState, { label: string; tone: Tone }> = {
  PENDING: { label: "Pending", tone: "warning" },
  SENT_BACK: { label: "Sent Back", tone: "warning" },
  APPROVED: { label: "Approved", tone: "success" },
  PROOF_PENDING: { label: "On Duty · Proof Pending", tone: "warning" },
  PROOF_SUBMITTED: { label: "On Duty · Proof Submitted", tone: "info" },
  PROOF_RETURNED: { label: "On Duty · Proof Returned", tone: "warning" },
  PROOF_VERIFIED: { label: "Verified · Present", tone: "success" },
  PROOF_REJECTED: { label: "Proof Rejected · Absent", tone: "danger" },
  REJECTED: { label: "Rejected", tone: "danger" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
  REVOKED: { label: "Revoked", tone: "neutral" },
};

/** The state the Section Feed shows for an APPROVED request: it only separates refused, verified and still-open proof. */
export function feedState(r: LifecycleInput): { label: string; tone: Tone } {
  if (r.payload.proofLater && r.payload.afterProof?.status === "REJECTED") return STATE_DISPLAY.PROOF_REJECTED;
  if (r.payload.proofLater && r.payload.afterProof?.status !== "VERIFIED") return STATE_DISPLAY.PROOF_PENDING;
  return r.payload.proofLater ? STATE_DISPLAY.PROOF_VERIFIED : { label: "Attendance Locked", tone: "success" };
}

// ── transitions: WHEN an action can happen (the state), kept apart from WHO may do it (the viewer) ────────────

type Moves = Partial<Record<RequestAction, readonly LifecycleState[]>>;
// What an approver may still do while a request is open or approved: change its details or add documents. Neither moves it.
const EDITS = (state: LifecycleState): Moves => ({ EDIT: [state], ADD_DOCUMENTS: [state] });
// While proof is open the requester may upload (or replace) it, an approver may close it by marking the documents received,
// and the request may be withdrawn or revoked.
const PROOF_OPEN = (state: LifecycleState): Moves => ({
  ...EDITS(state), SUBMIT_PROOF: ["PROOF_SUBMITTED"], MARK_DOCS_RECEIVED: ["PROOF_VERIFIED"], CANCEL: ["WITHDRAWN"], REVOKE: ["REVOKED"],
});

/**
 * Every state, the actions that may happen in it and the state(s) each leads to. This table is the whole answer to "may this
 * be done now?"; a list of outcomes (not one) where the approver's choice decides - an approval of a proof-after-event
 * request starts as On Duty · Proof Pending. Terminal states have no moves. RETRY is not a move: it re-runs a failed
 * side effect and leaves the state alone.
 */
export const TRANSITIONS: Record<LifecycleState, Moves> = {
  PENDING: { ...EDITS("PENDING"), APPROVE: ["APPROVED", "PROOF_PENDING"], REJECT: ["REJECTED"], CANCEL: ["WITHDRAWN"], RETURN_FOR_CORRECTION: ["SENT_BACK"] },
  SENT_BACK: { ...EDITS("SENT_BACK"), RESUBMIT: ["PENDING"], CANCEL: ["WITHDRAWN"] },
  APPROVED: { ...EDITS("APPROVED"), REVOKE: ["REVOKED"] },
  PROOF_PENDING: PROOF_OPEN("PROOF_PENDING"),
  PROOF_RETURNED: PROOF_OPEN("PROOF_RETURNED"),
  PROOF_SUBMITTED: { ...PROOF_OPEN("PROOF_SUBMITTED"), VERIFY_PROOF: ["PROOF_VERIFIED"], REJECT_PROOF: ["PROOF_REJECTED"], RETURN_PROOF: ["PROOF_RETURNED"] },
  PROOF_VERIFIED: { ...EDITS("PROOF_VERIFIED"), REVOKE: ["REVOKED"] },
  PROOF_REJECTED: { ...EDITS("PROOF_REJECTED"), REVOKE: ["REVOKED"] },
  REJECTED: {}, WITHDRAWN: {}, REVOKED: {},
};

/** The states an action can lead to from a state; empty when the action is not allowed there. */
export const nextStates = (state: LifecycleState, action: RequestAction): readonly LifecycleState[] => TRANSITIONS[state][action] ?? [];
export const canTransition = (state: LifecycleState, action: RequestAction): boolean => nextStates(state, action).length > 0;
export const isTerminal = (state: LifecycleState): boolean => Object.keys(TRANSITIONS[state]).length === 0;

// ── who sees which button ────────────────────────────────────────────────────

export type ListView = "mine" | "inbox" | "oversight";

export interface ActionContext {
  view: ListView;
  /** The viewer raised this request. */
  mine: boolean;
  /** Principal / Vice Principal: decide any department's request from the oversight list. */
  overseer: boolean;
  /** The College Office reads everything and acts on nothing. */
  viewOnly: boolean;
}

export interface ActionButton {
  action: RequestAction;
  label: string;
  /** The dialog asks for a reason. */
  needsRemark: boolean;
  variant: "primary" | "outline" | "destructive";
  /** Takes the whole row on a phone. */
  wide?: boolean;
  icon?: "upload";
}

/** One button the screen may offer: who gets it, and how it looks. The state decides separately, through TRANSITIONS. */
interface ButtonRule extends Omit<ActionButton, "label"> {
  label: string | ((phase: AfterProofStatus | null) => string);
  who: (c: ActionContext, r: LifecycleInput) => boolean;
}

const decides = (c: ActionContext) => c.view === "inbox" || c.view === "oversight";

// In display order. A request is never offered a button its state does not allow, whoever the viewer is.
const BUTTONS: readonly ButtonRule[] = [
  { action: "CANCEL", label: "Withdraw", needsRemark: false, variant: "outline", wide: true, who: (c, r) => c.mine && r.status === "PENDING" },
  { action: "CANCEL", label: "Withdraw", needsRemark: true, variant: "outline", who: (c, r) => c.view === "oversight" && !c.mine && r.status === "PENDING" },
  { action: "REJECT", label: "Reject", needsRemark: true, variant: "destructive", who: (c) => !c.mine && (c.view === "inbox" || (c.view === "oversight" && c.overseer)) },
  { action: "APPROVE", label: "Approve", needsRemark: false, variant: "primary", who: (c) => !c.mine && (c.view === "inbox" || (c.view === "oversight" && c.overseer)) },
  { action: "SUBMIT_PROOF", label: (p) => (p === "SUBMITTED" || p === "RETURNED" ? "Re-upload Proof" : "Upload Proof"), needsRemark: false, variant: "primary", icon: "upload", who: (c) => c.mine },
  { action: "CANCEL", label: "Withdraw", needsRemark: false, variant: "outline", who: (c, r) => c.mine && r.status === "APPROVED" },
  { action: "REJECT_PROOF", label: "Reject Proof", needsRemark: true, variant: "destructive", who: (c) => decides(c) && !c.mine },
  { action: "RETURN_PROOF", label: "Return Proof", needsRemark: true, variant: "outline", who: (c) => decides(c) && !c.mine },
  { action: "VERIFY_PROOF", label: "Verify Proof", needsRemark: false, variant: "primary", who: (c) => decides(c) && !c.mine },
  { action: "MARK_DOCS_RECEIVED", label: "Mark Docs Received", needsRemark: false, variant: "outline", who: (c) => decides(c) && !c.mine },
  { action: "RESUBMIT", label: "Correct and Resubmit", needsRemark: false, variant: "primary", wide: true, who: (c) => c.mine },
  { action: "EDIT", label: "Edit", needsRemark: false, variant: "outline", who: (c) => decides(c) && !c.mine },
  { action: "ADD_DOCUMENTS", label: "Add Document", needsRemark: false, variant: "outline", who: (c, r) => (decides(c) && !c.mine) || (c.mine && isSentBack(r)) },
  { action: "RETURN_FOR_CORRECTION", label: "Send Back", needsRemark: true, variant: "outline", wide: true, who: (c) => decides(c) && !c.mine },
  { action: "REVOKE", label: "Revoke", needsRemark: false, variant: "outline", wide: true, who: (c) => c.view === "oversight" && !c.mine },
];

/** The buttons a viewer gets on one request, in display order: the ones its state allows AND the viewer may use. */
export function actionsFor(r: LifecycleInput, ctx: ActionContext): ActionButton[] {
  if (ctx.viewOnly) return [];
  const state = lifecycleOf(r);
  const phase = proofPhase(r);
  return BUTTONS.filter((b) => canTransition(state, b.action) && b.who(ctx, r)).map((b) => ({ action: b.action, label: typeof b.label === "function" ? b.label(phase) : b.label, needsRemark: b.needsRemark, variant: b.variant, ...(b.wide ? { wide: true } : {}), ...(b.icon ? { icon: b.icon } : {}) }));
}
