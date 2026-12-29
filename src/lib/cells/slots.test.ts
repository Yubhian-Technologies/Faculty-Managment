import { describe, expect, it } from "vitest";
import { cleanSlots, slotCounts, slotOf } from "./slots";

const event = { startAt: "2026-12-28T10:00", endAt: "2026-12-28T16:00" };
const ok = { id: "a1", name: " Slot  1 ", startAt: "2026-12-28T10:00", endAt: "2026-12-28T11:00" };

describe("cleanSlots", () => {
  it("keeps valid slots and tidies the name", () => {
    expect(cleanSlots([ok], event)).toEqual([{ ...ok, name: "Slot 1" }]);
  });
  it("refuses a slot outside the event, backwards, nameless or with a repeated id", () => {
    expect(() => cleanSlots([{ ...ok, endAt: "2026-12-28T17:00" }], event)).toThrow("within the event time");
    expect(() => cleanSlots([{ ...ok, endAt: "2026-12-28T10:00" }], event)).toThrow("end after");
    expect(() => cleanSlots([{ ...ok, name: " " }], event)).toThrow("name");
    expect(() => cleanSlots([ok, ok], event)).toThrow("not valid");
    expect(() => cleanSlots("x", event)).toThrow("at least one");
  });
});

describe("slotCounts", () => {
  it("counts per slot and those without one", () => {
    const slots = [{ ...ok }, { ...ok, id: "b2" }];
    expect(slotCounts(slots, [{ slotId: "a1" }, { slotId: "a1" }, { slotId: "b2" }, {}, { slotId: "gone" }])).toEqual({ bySlot: { a1: 2, b2: 1 }, unassigned: 2 });
    expect(slotOf(slots, { slotId: "b2" })?.id).toBe("b2");
    expect(slotOf(slots, {})).toBeNull();
  });
});
