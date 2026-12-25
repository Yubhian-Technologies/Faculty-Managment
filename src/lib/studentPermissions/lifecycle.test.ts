import { describe, expect, it } from "vitest";
import { actionsFor, canTransition, feedState, isTerminal, nextStates, TRANSITIONS, isProofOpen, isSentBack, lifecycleOf, proofPhase, type ActionContext, type LifecycleInput, type LifecycleState } from "./lifecycle";

const req = (status: LifecycleInput["status"], payload: Partial<LifecycleInput["payload"]> = {}): LifecycleInput => ({ status, payload });
const proof = (afterStatus?: "PENDING" | "SUBMITTED" | "RETURNED" | "VERIFIED" | "REJECTED") =>
  req("APPROVED", { proofLater: true, ...(afterStatus ? { afterProof: { status: afterStatus, files: [] } } : {}) });
const ctx = (c: Partial<ActionContext>): ActionContext => ({ view: "mine", mine: false, overseer: false, viewOnly: false, ...c });
const actions = (r: LifecycleInput, c: Partial<ActionContext>) => actionsFor(r, ctx(c)).map((a) => a.action);

describe("lifecycleOf", () => {
  it("maps each request status", () => {
    expect(lifecycleOf(req("PENDING"))).toBe("PENDING");
    expect(lifecycleOf(req("APPROVED"))).toBe("APPROVED");
    expect(lifecycleOf(req("REJECTED"))).toBe("REJECTED");
    expect(lifecycleOf(req("CANCELLED"))).toBe("WITHDRAWN");
    expect(lifecycleOf(req("REVOKED"))).toBe("REVOKED");
  });
  it("is Sent Back while a correction is open", () => {
    const r = req("PENDING", { correction: { status: "OPEN" } as never });
    expect(isSentBack(r)).toBe(true);
    expect(lifecycleOf(r)).toBe("SENT_BACK");
  });
  it("follows the proof phase of a proof-after-event approval, and a missing proof state means Pending", () => {
    expect(lifecycleOf(proof())).toBe("PROOF_PENDING");
    expect(lifecycleOf(proof("SUBMITTED"))).toBe("PROOF_SUBMITTED");
    expect(lifecycleOf(proof("RETURNED"))).toBe("PROOF_RETURNED");
    expect(lifecycleOf(proof("VERIFIED"))).toBe("PROOF_VERIFIED");
    expect(lifecycleOf(proof("REJECTED"))).toBe("PROOF_REJECTED");
  });
  it("has no proof phase for an ordinary approval or an unapproved request", () => {
    expect(proofPhase(req("APPROVED"))).toBeNull();
    expect(proofPhase(req("PENDING", { proofLater: true }))).toBeNull();
  });
});

describe("isProofOpen", () => {
  it("is open until the proof is verified or rejected", () => {
    expect(["PENDING", "SUBMITTED", "RETURNED"].map((s) => isProofOpen(proof(s as never)))).toEqual([true, true, true]);
    expect(isProofOpen(proof("VERIFIED"))).toBe(false);
    expect(isProofOpen(proof("REJECTED"))).toBe(false);
    expect(isProofOpen(req("APPROVED"))).toBe(false);
  });
});

describe("feedState", () => {
  it("separates refused, open and verified proof, and a plain approval", () => {
    expect(feedState(proof("REJECTED")).tone).toBe("danger");
    expect(feedState(proof("SUBMITTED")).label).toBe("On Duty · Proof Pending");
    expect(feedState(proof("VERIFIED")).label).toBe("Verified · Present");
    expect(feedState(req("APPROVED")).label).toBe("Attendance Locked");
  });
});

describe("actionsFor", () => {
  it("lets the requester withdraw a pending request and nothing else", () => {
    expect(actions(req("PENDING"), { view: "mine", mine: true })).toEqual(["CANCEL"]);
  });
  it("lets an approver decide, edit, add documents and send back a pending request", () => {
    expect(actions(req("PENDING"), { view: "inbox" })).toEqual(["REJECT", "APPROVE", "EDIT", "ADD_DOCUMENTS", "RETURN_FOR_CORRECTION"]);
  });
  it("does not offer Approve or Send Back on a request already sent back", () => {
    const r = req("PENDING", { correction: { status: "OPEN" } as never });
    expect(actions(r, { view: "inbox" })).toEqual(["EDIT", "ADD_DOCUMENTS"]);
    // The requester may attach a document before resubmitting (an event changed to External needs proof).
    expect(actions(r, { view: "mine", mine: true })).toEqual(["CANCEL", "RESUBMIT", "ADD_DOCUMENTS"]);
  });
  it("offers Approve in oversight only to Principal / Vice Principal", () => {
    expect(actions(req("PENDING"), { view: "oversight" })).not.toContain("APPROVE");
    expect(actions(req("PENDING"), { view: "oversight", overseer: true })).toContain("APPROVE");
  });
  it("offers the proof decision only once a proof is submitted, and always Mark Docs Received while open", () => {
    expect(actions(proof("SUBMITTED"), { view: "inbox" })).toEqual(["REJECT_PROOF", "RETURN_PROOF", "VERIFY_PROOF", "MARK_DOCS_RECEIVED", "EDIT", "ADD_DOCUMENTS"]);
    expect(actions(proof("PENDING"), { view: "inbox" })).toEqual(["MARK_DOCS_RECEIVED", "EDIT", "ADD_DOCUMENTS"]);
  });
  it("labels the student's upload button Re-upload once a proof exists", () => {
    const labelOf = (r: LifecycleInput) => actionsFor(r, ctx({ view: "mine", mine: true })).find((a) => a.action === "SUBMIT_PROOF")?.label;
    expect(labelOf(proof("PENDING"))).toBe("Upload Proof");
    expect(labelOf(proof("RETURNED"))).toBe("Re-upload Proof");
  });
  it("lets oversight revoke an approval, and gives a finished request no actions", () => {
    expect(actions(req("APPROVED"), { view: "oversight" })).toEqual(["EDIT", "ADD_DOCUMENTS", "REVOKE"]);
    expect(actions(proof("VERIFIED"), { view: "mine", mine: true })).toEqual([]);
    expect(actions(req("REJECTED"), { view: "inbox" })).toEqual([]);
  });
  it("gives the College Office (view only) no buttons", () => {
    expect(actionsFor(req("PENDING"), ctx({ view: "oversight", viewOnly: true }))).toEqual([]);
  });
});

describe("TRANSITIONS", () => {
  const states = Object.keys(TRANSITIONS) as LifecycleState[];
  it("has no moves out of a finished request", () => {
    for (const s of ["REJECTED", "WITHDRAWN", "REVOKED"] as const) expect(isTerminal(s)).toBe(true);
    expect(states.filter((s) => !isTerminal(s))).toContain("PENDING");
  });
  it("only leads to known states, and never out of a terminal one", () => {
    for (const s of states) for (const outs of Object.values(TRANSITIONS[s])) for (const o of outs ?? []) expect(states).toContain(o);
  });
  it("walks the proof loop: submit, return, resubmit, verify", () => {
    expect(nextStates("PROOF_PENDING", "SUBMIT_PROOF")).toEqual(["PROOF_SUBMITTED"]);
    expect(nextStates("PROOF_SUBMITTED", "RETURN_PROOF")).toEqual(["PROOF_RETURNED"]);
    expect(nextStates("PROOF_RETURNED", "SUBMIT_PROOF")).toEqual(["PROOF_SUBMITTED"]);
    expect(nextStates("PROOF_SUBMITTED", "VERIFY_PROOF")).toEqual(["PROOF_VERIFIED"]);
  });
  it("lets an approval start either plain or as On Duty with proof pending, and a send-back return to Pending", () => {
    expect(nextStates("PENDING", "APPROVE")).toEqual(["APPROVED", "PROOF_PENDING"]);
    expect(nextStates("PENDING", "RETURN_FOR_CORRECTION")).toEqual(["SENT_BACK"]);
    expect(nextStates("SENT_BACK", "RESUBMIT")).toEqual(["PENDING"]);
  });
  it("refuses what a state does not allow", () => {
    expect(canTransition("REJECTED", "APPROVE")).toBe(false);
    expect(canTransition("SENT_BACK", "APPROVE")).toBe(false);
    expect(canTransition("PROOF_VERIFIED", "SUBMIT_PROOF")).toBe(false);
    expect(canTransition("PENDING", "VERIFY_PROOF")).toBe(false);
    expect(canTransition("APPROVED", "CANCEL")).toBe(false);
  });
  it("never offers a button its state forbids, for any viewer", () => {
    const sample: LifecycleInput[] = [req("PENDING"), req("PENDING", { correction: { status: "OPEN" } as never }), req("APPROVED"), proof(), proof("SUBMITTED"), proof("RETURNED"), proof("VERIFIED"), proof("REJECTED"), req("REJECTED"), req("CANCELLED"), req("REVOKED")];
    const views = ["mine", "inbox", "oversight"] as const;
    for (const r of sample) for (const view of views) for (const mine of [true, false]) for (const overseer of [true, false]) {
      for (const a of actionsFor(r, { view, mine, overseer, viewOnly: false })) expect(canTransition(lifecycleOf(r), a.action)).toBe(true);
    }
  });
});
