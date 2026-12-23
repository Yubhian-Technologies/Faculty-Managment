import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
import { UNIT_CONTEXT, withUnitContext } from "./useWorkContext";
import { getWorkContexts, type WorkContextKey } from "@/components/layout/navConfig";

describe("withUnitContext (Working as for a unit head)", () => {
  it("a plain faculty member who heads a sub-unit gets Sub-Unit Head + My Work", () => {
    const own = getWorkContexts("PANEL_MEMBER", [], []);
    const r = withUnitContext(own, [{ id: "u1", name: "Vishnu Tech Hub", sub: true }], "/panel");
    expect(r?.contexts).toEqual([{ key: UNIT_CONTEXT, label: "Sub-Unit Head - Vishnu Tech Hub" }, { key: "ME", label: "My Work" }]);
    expect(r?.onUnitPage).toBe(false);
    expect(r?.headsMain).toBe(false);
  });
  it("a unit page means the unit context; a main head sees Sub-Units", () => {
    const r = withUnitContext([], [{ id: "u1", name: "Admission Hub" }], "/functional-units/members");
    expect(r?.onUnitPage).toBe(true);
    expect(r?.headsMain).toBe(true);
    expect(r?.contexts[0].label).toBe("Main Head - Admission Hub");
  });
  it("keeps seat contexts and puts the unit before My Work", () => {
    const seats = [{ key: "HOD" as WorkContextKey, label: "HOD" }, { key: "ME" as WorkContextKey, label: "My Work" }];
    const r = withUnitContext(seats, [{ id: "a", name: "A" }, { id: "b", name: "B", sub: true }], "/hod");
    expect(r?.contexts.map((c) => c.label)).toEqual(["HOD", "Unit Head", "My Work"]);
  });
  it("no headed unit = no change", () => {
    expect(withUnitContext([], [], "/panel")).toBeNull();
  });
});
