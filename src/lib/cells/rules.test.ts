import { describe, expect, it } from "vitest";
import { canDecideStage, cellEventInputSchema, coordinatorId, eligibleDepartments, eventChainFor, FORMATION_CHAIN, principalSeesOnly } from "./rules";

const facts = { stage: "HEAD", actorUid: "a", requesterUid: "r", actorRoles: ["PANEL_MEMBER"], isCellHead: false, headsRequestDepartment: false, alreadyApproved: false };

describe("cell approval routes", () => {
  it("forming a cell goes HOD then Principal", () => expect(FORMATION_CHAIN).toEqual(["HOD", "PRINCIPAL"]));
  it("a department event goes Faculty Head then HOD; a college event only to the Principal", () => {
    expect(eventChainFor("DEPARTMENT")).toEqual(["HEAD", "HOD"]);
    expect(eventChainFor("COLLEGE")).toEqual(["PRINCIPAL"]);
  });
  it("the Principal only watches a department event", () => {
    expect(principalSeesOnly("DEPARTMENT")).toBe(true);
    expect(principalSeesOnly("COLLEGE")).toBe(false);
    expect(eventChainFor("DEPARTMENT")).not.toContain("PRINCIPAL");
  });
});

describe("canDecideStage", () => {
  it("lets only the cell's Faculty Head decide the Head stage", () => {
    expect(canDecideStage({ ...facts, isCellHead: true })).toBe(true);
    expect(canDecideStage({ ...facts, isCellHead: false })).toBe(false);
  });
  it("lets an HOD decide only for their own department", () => {
    const hod = { ...facts, stage: "HOD", actorRoles: ["HOD"] };
    expect(canDecideStage({ ...hod, headsRequestDepartment: true })).toBe(true);
    expect(canDecideStage({ ...hod, headsRequestDepartment: false })).toBe(false);
    expect(canDecideStage({ ...hod, actorRoles: ["PANEL_MEMBER"], headsRequestDepartment: true })).toBe(false);
  });
  it("lets the Principal or Vice Principal decide the Principal stage", () => {
    expect(canDecideStage({ ...facts, stage: "PRINCIPAL", actorRoles: ["PRINCIPAL"] })).toBe(true);
    expect(canDecideStage({ ...facts, stage: "PRINCIPAL", actorRoles: ["VICE_PRINCIPAL"] })).toBe(true);
    expect(canDecideStage({ ...facts, stage: "PRINCIPAL", actorRoles: ["HOD"] })).toBe(false);
  });
  it("never lets anyone decide their own request", () => {
    expect(canDecideStage({ ...facts, actorUid: "r", isCellHead: true })).toBe(false);
  });
});

describe("event input", () => {
  const ok = {
    audience: "DEPARTMENT", title: "Cloud Workshop", eventType: "WORKSHOP", mode: "OFFLINE", description: "d", startAt: "2026-12-23T09:00", endAt: "2026-12-23T17:00", venue: "Hall",
    tags: [], highlights: [], outcomes: "o", years: [2], departments: [], organiser: "A", resourcePersons: [], faqs: [], rules: [],
  };
  it("takes a complete event", () => expect(cellEventInputSchema.safeParse(ok).success).toBe(true));
  it("needs the end after the start and at least one year", () => {
    expect(cellEventInputSchema.safeParse({ ...ok, endAt: "2026-12-23T09:00" }).success).toBe(false);
    expect(cellEventInputSchema.safeParse({ ...ok, years: [] }).success).toBe(false);
  });
  it("a department event is for the coordinator's department only", () => {
    expect(eligibleDepartments("DEPARTMENT", "CSE", ["IT", "ECE"])).toEqual(["CSE"]);
    expect(eligibleDepartments("COLLEGE", undefined, ["IT"])).toEqual(["IT"]);
    expect(eligibleDepartments("COLLEGE", undefined, [])).toEqual([]);
  });
  it("names a coordinator by cell and faculty", () => expect(coordinatorId("c1", "f9")).toBe("c1__f9"));
});
