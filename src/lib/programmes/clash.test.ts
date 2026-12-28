import { describe, expect, it } from "vitest";
import { findClashes, type ClashSlot } from "./clash";

const period = { day: "MON", periodNumber: 7, startTime: "15:10", endTime: "16:00" };
const sections = [{ id: "ece", label: "ECE A", studentIds: ["s1"] }];
const run = (slots: ClashSlot[], time: string | null = "15:10-16:00", others = new Map<string, Set<string>>()) =>
  findClashes({ classId: "prog_a", periods: [period], sections, slots, timeOf: () => time, otherClassStudents: others });
const slot = (over: Partial<ClashSlot> = {}): ClashSlot => ({ sectionId: "ece", day: "MON", periodNumber: 7, subjectName: "Signals", ...over });

describe("findClashes", () => {
  it("allows a free period, and the class's own slot", () => {
    expect(run([])).toEqual([]);
    expect(run([slot({ classId: "prog_a" })])).toEqual([]);
  });
  it("blocks a section's regular class", () => {
    expect(run([slot()])[0].reason).toBe("Has Signals.");
  });
  it("blocks another programme class only when a student is in both", () => {
    const other = slot({ classId: "prog_b" });
    expect(run([other], undefined, new Map([["prog_b", new Set(["s9"])]]))).toEqual([]);
    expect(run([other], undefined, new Map([["prog_b", new Set(["s1"])]]))).toHaveLength(1);
  });
  it("blocks different or missing period timings", () => {
    expect(run([], "14:00-14:50")[0].reason).toContain("Period timings differ");
    expect(run([], null)).toHaveLength(1);
  });
});
