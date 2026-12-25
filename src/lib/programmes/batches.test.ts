import { describe, expect, it } from "vitest";
import { batchPlans, sortedBatches, withBatchPlan } from "./batches";
import { cleanProgrammeBatch, programmeAttendanceId } from "./rules";
import type { ProgrammeClassDoc } from "./server";

const klass: ProgrammeClassDoc = {
  classId: "prog_s1_d1", programme: "MINOR", subjectId: "s1", departmentId: "d1", department: "CSE", year: 2, academicYear: "2026-27", semester: 4,
  facultyId: "f1", facultyName: "A", periods: [{ day: "MON", periodNumber: 101, startTime: "15:00", endTime: "16:00" }],
};

describe("programme batches", () => {
  it("a class never split is just batch 1, read from the fields it always had", () => {
    const plans = batchPlans(klass);
    expect(Object.keys(plans)).toEqual(["1"]);
    expect(plans["1"].facultyId).toBe("f1");
    expect(plans["1"].periods).toHaveLength(1);
    expect(batchPlans(undefined)["1"].facultyId).toBe("");
  });

  it("batch 1 is written back to the top fields, other batches under batches", () => {
    const withTwo = withBatchPlan(klass, "2", { facultyId: "f2", facultyName: "B", periods: [] });
    expect(withTwo.facultyId).toBe("f1");
    expect(withTwo.batches?.["2"]?.facultyId).toBe("f2");
    const changedOne = withBatchPlan(withTwo, "1", { facultyId: "f9", facultyName: "Z", periods: [] });
    expect(changedOne.facultyId).toBe("f9");
    expect(changedOne.batches?.["2"]?.facultyId).toBe("f2");
    expect(Object.keys(batchPlans(changedOne))).toEqual(["1", "2"]);
  });

  it("a stored batch 1 under batches never overrides the top fields", () => {
    const odd = { ...klass, batches: { "1": { facultyId: "x" }, "3": { facultyId: "f3" } } };
    expect(batchPlans(odd)["1"].facultyId).toBe("f1");
    expect(sortedBatches(["10", "2", "1", "2"])).toEqual(["1", "2", "10"]);
  });

  it("attendance ids: batch 1 keeps the id it always had", () => {
    const old = "prog_s1_d1__2026-27__s4_2026-12-24_101";
    expect(programmeAttendanceId("prog_s1_d1", "2026-27", 4, "2026-12-24", 101)).toBe(old);
    expect(programmeAttendanceId("prog_s1_d1", "2026-27", 4, "2026-12-24", 101, "1")).toBe(old);
    expect(programmeAttendanceId("prog_s1_d1", "2026-27", 4, "2026-12-24", 101, "2")).toBe(`${old}_b2`);
  });

  it("cleans a posted batch value", () => {
    expect(cleanProgrammeBatch("3")).toBe("3");
    expect(cleanProgrammeBatch(undefined)).toBe("1");
    expect(cleanProgrammeBatch("0")).toBe("1");
    expect(cleanProgrammeBatch("99")).toBe("1");
    expect(cleanProgrammeBatch("abc")).toBe("1");
  });
});
