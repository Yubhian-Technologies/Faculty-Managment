import { describe, expect, it } from "vitest";
import { registerRow, registerTabOf, sortRegister } from "./lifecycleRegister";

describe("Detained & Discontinued register", () => {
  it("files each student under the right tab", () => {
    expect(registerTabOf({ id: "a", status: "DETAINED" })).toBe("TO_PLACE");
    expect(registerTabOf({ id: "a", status: "DISCONTINUED" })).toBe("DISCONTINUED");
    expect(registerTabOf({ id: "a", status: "REGULAR", detainedPlacedAt: new Date() })).toBe("REPEATING");
    expect(registerTabOf({ id: "a", status: "REGULAR", reinstatedAt: new Date(), detainedPlacedAt: new Date() })).toBe("REINSTATED");
    expect(registerTabOf({ id: "a", status: "GRADUATED", detainedPlacedAt: new Date() })).toBeNull();
    expect(registerTabOf({ id: "a", status: "REGULAR" })).toBeNull();
  });
  it("shows where they were, the reason and the dates (IST)", () => {
    const r = registerRow({
      id: "s1", status: "DETAINED", name: "Anil", rollNumber: "24A1", department: "IT", year: 2, section: "A", batch: "2024-28",
      detainedAt: new Date("2026-11-30T20:00:00Z"), detainedReason: "Attendance shortage", detainedFromSection: "A", detainedUntil: "2026-11-21",
    });
    expect(r).toMatchObject({ tab: "TO_PLACE", date: "2026-12-01", reason: "Attendance shortage", fromSection: "A", stillInSection: true, inSectionUntil: "2026-11-21", hasLogin: false });
    const dc = registerRow({ id: "s2", status: "DISCONTINUED", discontinuedReason: "TC taken", discontinuedFrom: { section: "B" }, section: "" });
    expect(dc).toMatchObject({ tab: "DISCONTINUED", fromSection: "B", reason: "TC taken" });
  });
  it("lists to-place first, then by department, year and Regd. No", () => {
    const rows = [
      registerRow({ id: "1", status: "DISCONTINUED", department: "CSE", year: 1, rollNumber: "2" })!,
      registerRow({ id: "2", status: "DETAINED", department: "IT", year: 2, rollNumber: "10" })!,
      registerRow({ id: "3", status: "DETAINED", department: "IT", year: 2, rollNumber: "9" })!,
    ];
    expect(sortRegister(rows).map((r) => r.id)).toEqual(["3", "2", "1"]);
  });
});
