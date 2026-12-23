import { describe, expect, it } from "vitest";
import { renamedRequestPatch } from "./renameDepartment";

// A permission request keeps the department name in four places; a rename must refresh every one, and only where the name
// really is the renamed department's.

const base = () => ({
  scope: "CSE",
  pendingKey: "HOD|CSE",
  payload: { ownerDepartment: "CSE", students: [{ id: "s1", department: "CSE" }, { id: "s2", department: "CSE" }] },
});

describe("renamedRequestPatch", () => {
  it("renames the scope, the year owner, every student's department and the inbox key", () => {
    expect(renamedRequestPatch(base(), "CSE", "COMPUTER SCIENCE")).toEqual({
      scope: "COMPUTER SCIENCE",
      pendingKey: "HOD|COMPUTER SCIENCE",
      "payload.ownerDepartment": "COMPUTER SCIENCE",
      "payload.students": [{ id: "s1", department: "COMPUTER SCIENCE" }, { id: "s2", department: "COMPUTER SCIENCE" }],
    });
  });

  it("leaves another department's name alone, even in the same request", () => {
    // A shared first year: the section is CSE's, the HOD who owns the year is BASIC SCIENCE's.
    const shared = { scope: "CSE", pendingKey: "HOD|CSE", payload: { ownerDepartment: "BASIC SCIENCE", students: [{ id: "s1", department: "CSE" }] } };
    expect(renamedRequestPatch(shared, "BASIC SCIENCE", "FOUNDATION")).toEqual({ "payload.ownerDepartment": "FOUNDATION" });
    expect(renamedRequestPatch(shared, "CSE", "COMPUTER SCIENCE")).toEqual({
      scope: "COMPUTER SCIENCE", pendingKey: "HOD|COMPUTER SCIENCE", "payload.students": [{ id: "s1", department: "COMPUTER SCIENCE" }],
    });
  });

  it("changes only the students whose own department was renamed", () => {
    const mixed = { ...base(), payload: { ownerDepartment: "CSE", students: [{ id: "s1", department: "CSE" }, { id: "s2", department: "ECE" }] } };
    expect(renamedRequestPatch(mixed, "CSE", "CS")!["payload.students"]).toEqual([{ id: "s1", department: "CS" }, { id: "s2", department: "ECE" }]);
  });

  it("renames the inbox key of any stage that is keyed by the department, and no other key", () => {
    expect(renamedRequestPatch({ ...base(), pendingKey: "DELEGATED_FACULTY|CSE" }, "CSE", "CS")!.pendingKey).toBe("DELEGATED_FACULTY|CS");
    expect(renamedRequestPatch({ ...base(), pendingKey: "CLASS_INCHARGE|fac-17" }, "CSE", "CS")!.pendingKey).toBeUndefined();
    expect(renamedRequestPatch({ ...base(), pendingKey: null }, "CSE", "CS")!.pendingKey).toBeUndefined();
    expect(renamedRequestPatch({ ...base(), pendingKey: "VICE_PRINCIPAL|*" }, "CSE", "CS")!.pendingKey).toBeUndefined();
  });

  it("is null when nothing carries the old name (so a second run writes nothing)", () => {
    expect(renamedRequestPatch(base(), "ECE", "ELECTRONICS")).toBeNull();
    const done = { scope: "CS", pendingKey: "HOD|CS", payload: { ownerDepartment: "CS", students: [{ id: "s1", department: "CS" }] } };
    expect(renamedRequestPatch(done, "CSE", "CS")).toBeNull();
  });

  it("copes with an older request that has no index fields or students", () => {
    expect(renamedRequestPatch({ scope: "CSE", pendingKey: null, payload: {} }, "CSE", "CS")).toEqual({ scope: "CS" });
    expect(renamedRequestPatch({ scope: "CSE" } as never, "CSE", "CS")).toEqual({ scope: "CS" });
  });
});
