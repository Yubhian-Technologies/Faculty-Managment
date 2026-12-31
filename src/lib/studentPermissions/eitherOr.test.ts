import { describe, expect, it } from "vitest";
import { approveAndClose, submit, sanitizeRuleSet } from "@/lib/approvals";
import { canDecideStage } from "./decisionRules";
import { addAlternative, removeAlternative } from "./ruleSetOps";
import { buildChain, resolveStageHours } from "./rules";
import { allowedStages, stageName } from "./types";

const EITHER = "CLASS_INCHARGE+MENTOR";
const scope = (stage: string) => (stage === "CLASS_INCHARGE" ? "f1" : stage === "MENTOR" ? "u2" : "CSE");
const base = { id: "r", kind: "K", collegeId: "c", scope: "CSE", requesterUid: "s", requesterName: "S", requesterType: "STUDENT", payload: {} };
const facts = { actorUid: "a", requesterUid: "s", actorRoles: ["PANEL_MEMBER"], headsRequestDepartment: false, isRecordedIncharge: false };

describe("either / or approval steps", () => {
  it("offers faculty-raised requests the same approvers as a student's own", () => {
    expect(allowedStages("FACULTY")).toEqual(allowedStages("STUDENT"));
  });

  it("puts a waiting request in every named approver's inbox, and clears them once decided", () => {
    const req = submit(base, [EITHER, "HOD"], scope, { uid: "s", name: "S" }, "2026-01-01T00:00:00.000Z");
    expect(req.pendingKey).toBe("CLASS_INCHARGE|f1");
    expect(req.altPendingKeys).toEqual(["MENTOR|u2"]);
    const done = approveAndClose(req, { uid: "u2", name: "M" }, "2026-01-02T00:00:00.000Z");
    expect(done.pendingKey).toBeNull();
    expect(done.altPendingKeys).toBeUndefined();
  });

  it("lets any one of them decide", () => {
    expect(canDecideStage({ ...facts, stage: EITHER, isRecordedMentor: true })).toBe(true);
    expect(canDecideStage({ ...facts, stage: EITHER, isRecordedIncharge: true })).toBe(true);
    expect(canDecideStage({ ...facts, stage: EITHER })).toBe(false);
  });

  it("drops only the requester's own seat from a step, and takes the shortest time limit", () => {
    expect(buildChain(["MENTOR+HOD"], { isHodOfDepartment: true, isVicePrincipal: false, isPrincipal: false })).toEqual(["MENTOR"]);
    expect(resolveStageHours([{ stageHours: { CLASS_INCHARGE: 24, MENTOR: 6 } }], [EITHER, "HOD"])).toEqual([6, null]);
  });

  it("edits and names a step, and refuses the same approver twice", () => {
    expect(addAlternative(["MENTOR", "HOD"], 0, "CLASS_INCHARGE")).toEqual(["MENTOR+CLASS_INCHARGE", "HOD"]);
    expect(removeAlternative(["MENTOR+CLASS_INCHARGE"], 0, "MENTOR")).toEqual(["CLASS_INCHARGE"]);
    expect(removeAlternative(["MENTOR", "HOD"], 0, "MENTOR")).toEqual(["HOD"]);
    expect(stageName(EITHER)).toBe("Class Incharge or Mentor");
    expect(() => sanitizeRuleSet({ routes: { STUDENT: { "*": [EITHER, "MENTOR"] } } }, allowedStages)).toThrow(/twice/);
  });
});
