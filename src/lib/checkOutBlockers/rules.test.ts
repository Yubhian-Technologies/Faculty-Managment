import { describe, expect, it } from "vitest";
import {
  BLOCKERS_OFF, OVERRIDE_WINDOW_MS, buildItems, checkOutOverrideNote, cleanOverrideReason, cleanSettings, hrefFor, overrideStillGood, totalOf, withOverrideNote,
} from "./rules";

describe("cleanSettings", () => {
  it("is off when nothing is saved", () => {
    expect(cleanSettings(undefined)).toEqual(BLOCKERS_OFF);
    expect(cleanSettings({})).toEqual(BLOCKERS_OFF);
  });
  it("keeps only known kinds, and is off with none", () => {
    expect(cleanSettings({ enabled: true, types: ["GATE_PASSES", "NOPE", "LEAVE"], allowOverride: false }))
      .toEqual({ enabled: true, types: ["GATE_PASSES", "LEAVE"], allowOverride: false });
    expect(cleanSettings({ enabled: true, types: ["NOPE"] }).enabled).toBe(false);
  });
  it("allows check out anyway unless it is switched off", () => {
    expect(cleanSettings({ enabled: true, types: ["EVENTS"] }).allowOverride).toBe(true);
  });
});

describe("check out anyway", () => {
  it("needs a reason of 3 to 300 characters", () => {
    expect(cleanOverrideReason("  ")).toBeNull();
    expect(cleanOverrideReason("ab")).toBeNull();
    expect(cleanOverrideReason(" Family emergency ")).toBe("Family emergency");
    expect(cleanOverrideReason("x".repeat(301))).toBeNull();
    expect(cleanOverrideReason(5)).toBeNull();
  });
  it("stays good for the window and no longer", () => {
    const now = 1_000_000_000;
    expect(overrideStillGood({ checkOutBlockerOverride: { atMs: now - 1000 } }, now)).toBe(true);
    expect(overrideStillGood({ checkOutBlockerOverride: { atMs: now - OVERRIDE_WINDOW_MS - 1 } }, now)).toBe(false);
    expect(overrideStillGood({ checkOutBlockerOverride: { atMs: now + 5000 } }, now)).toBe(false);
    expect(overrideStillGood({}, now)).toBe(false);
    expect(overrideStillGood(null, now)).toBe(false);
  });
});

describe("items", () => {
  const roles = ["HOD"];
  it("lists only the kinds with something waiting, with the person's own page", () => {
    const items = buildItems([
      { type: "GATE_PASSES", count: 2, capped: false },
      { type: "LEAVE", count: 0, capped: false },
      { type: "EVENTS", count: 50, capped: true },
    ], roles);
    expect(items.map((i) => i.type)).toEqual(["GATE_PASSES", "EVENTS"]);
    expect(items[0].href).toBe("/hod/gate-passes");
    expect(totalOf(items)).toBe(52);
  });
  it("sends the Principal and Vice Principal to the Principal pages", () => {
    expect(hrefFor("LEAVE", ["VICE_PRINCIPAL"])).toBe("/principal/leave-approvals");
    expect(hrefFor("EVENTS", ["PRINCIPAL"])).toBe("/principal/event-requests");
    expect(hrefFor("CERTIFICATES", ["PANEL_MEMBER"])).toBe("/certificates");
  });
});

describe("report note", () => {
  const rec = { checkOutBlockerOverride: { reason: "Bus at 4", items: [{ label: "Gate Passes", count: 2 }, { label: "Event Requests", count: 50, capped: true }] } };
  it("says what was waiting and why they left", () => {
    expect(checkOutOverrideNote(rec)).toBe("Checked out with requests waiting (2 Gate Passes, 50+ Event Requests): Bus at 4");
  });
  it("is empty for a normal day, and joins to an existing remark", () => {
    expect(checkOutOverrideNote({})).toBeNull();
    expect(withOverrideNote(null, {})).toBeNull();
    expect(withOverrideNote("Remark", rec)).toBe("Remark | Checked out with requests waiting (2 Gate Passes, 50+ Event Requests): Bus at 4");
  });
});
