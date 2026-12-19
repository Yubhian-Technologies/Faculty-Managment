import { describe, expect, it } from "vitest";
import type { EventRequest } from "./types";
import { canDecideAsActiveRole } from "./workingAs";
import { canDecideStage, hasApproved, isDeletable, isEditable, isReRequestable } from "./rules";

const ev = (action: "SUBMIT" | "APPROVE", actorUid: string, stage?: string) => ({ action, at: "2026-12-01T00:00:00Z", actorUid, actorName: actorUid, ...(stage ? { stage } : {}) });
const req = (status: EventRequest["status"], stageIndex: number, history: ReturnType<typeof ev>[]) => ({ status, stageIndex, history, payload: {} }) as Pick<EventRequest, "status" | "stageIndex" | "history" | "payload">;

const firstRound = [ev("SUBMIT", "f"), ev("APPROVE", "hod", "HOD"), ev("APPROVE", "pr", "PRINCIPAL"), ev("APPROVE", "ac", "ACCOUNTS")];

describe("re-request after final approval", () => {
  it("only a fully approved request can be re-requested; it cannot be deleted", () => {
    expect(isReRequestable(req("APPROVED", 3, firstRound))).toBe(true);
    expect(isReRequestable(req("PENDING", 1, firstRound))).toBe(false);
    expect(isDeletable(req("APPROVED", 3, firstRound))).toBe(true);
    expect(isDeletable(req("PENDING", 0, [ev("SUBMIT", "f")]))).toBe(true);
    const verified = { payload: { closure: { status: "VERIFIED" } } } as Pick<EventRequest, "payload">;
    expect(isDeletable(verified)).toBe(false);
    expect(isDeletable({ payload: { closure: { status: "PENDING" } } } as Pick<EventRequest, "payload">)).toBe(true);
  });

  it("closure is the final step: a closed event can't be re-requested", () => {
    expect(isReRequestable({ status: "APPROVED", payload: { closure: {} } } as Parameters<typeof isReRequestable>[0])).toBe(false);
  });

  it("a new round starts clean: earlier approvals don't count, so the same HOD can approve again", () => {
    const round2 = [...firstRound, ev("SUBMIT", "f")];
    expect(hasApproved({ history: firstRound }, "hod")).toBe(true);
    expect(hasApproved({ history: round2 }, "hod")).toBe(false);
    expect(canDecideStage({ stage: "HOD", actorUid: "hod", requesterUid: "f", actorRoles: ["HOD"], headsRequestDepartment: true, alreadyApproved: hasApproved({ history: round2 }, "hod") })).toBe(true);
    // ... but within the new round one person still approves only one stage
    expect(hasApproved({ history: [...round2, ev("APPROVE", "hod", "HOD")] }, "hod")).toBe(true);
  });

  it("a re-request still waiting at the HOD can be corrected in place, but not deleted", () => {
    const round2 = req("PENDING", 0, [...firstRound, ev("SUBMIT", "f")]);
    expect(isEditable(round2)).toBe(true);
    expect(isDeletable(round2)).toBe(true);
    expect(isEditable(req("PENDING", 1, [...firstRound, ev("SUBMIT", "f"), ev("APPROVE", "hod", "HOD")]))).toBe(false);
  });

  it("one login with HOD and Principal roles decides each stage in the matching Working As role", () => {
    const keys = ["PRINCIPAL", "HOD:CSE", "ME"];
    expect(canDecideAsActiveRole("HOD", "PRINCIPAL", keys)).toBe(false);
    expect(canDecideAsActiveRole("HOD", "HOD:CSE", keys)).toBe(true);
    expect(canDecideAsActiveRole("PRINCIPAL", "HOD:CSE", keys)).toBe(false);
    expect(canDecideAsActiveRole("PRINCIPAL", "PRINCIPAL", keys)).toBe(true);
    expect(canDecideAsActiveRole("HOD", "ME", ["HOD:CSE", "ME"])).toBe(true); // a single approving role is never held back
    expect(canDecideAsActiveRole("PRINCIPAL", null, keys)).toBe(true);
    // the same login may approve two stages in the same request
    expect(canDecideStage({ stage: "PRINCIPAL", actorUid: "x", requesterUid: "f", actorRoles: ["HOD", "PRINCIPAL"], headsRequestDepartment: true })).toBe(true);
  });
});

import { eventChainFor } from "./rules";
describe("route follows Leave Approval Routing", () => {
  it("starts at the HOD, the Principal or Management when the college routes that role there; Accounts is always last", () => {
    expect(eventChainFor("HOD")).toEqual(["HOD", "PRINCIPAL", "ACCOUNTS"]);
    expect(eventChainFor("PRINCIPAL")).toEqual(["PRINCIPAL", "ACCOUNTS"]);
    expect(eventChainFor("VICE_PRINCIPAL")).toEqual(["PRINCIPAL", "ACCOUNTS"]);
    expect(eventChainFor("MANAGEMENT")).toEqual(["MANAGEMENT", "ACCOUNTS"]); // a Principal's own, as their leave
  });
});

describe("Management stage", () => {
  it("is decided by Management only, never by the requester", () => {
    const f = { stage: "MANAGEMENT", requesterUid: "p", headsRequestDepartment: false };
    expect(canDecideStage({ ...f, actorUid: "m", actorRoles: ["MANAGEMENT"] })).toBe(true);
    expect(canDecideStage({ ...f, actorUid: "x", actorRoles: ["PRINCIPAL", "HOD"] })).toBe(false);
    expect(canDecideStage({ ...f, actorUid: "p", actorRoles: ["MANAGEMENT"] })).toBe(false);
  });
});
