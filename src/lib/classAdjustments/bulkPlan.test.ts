import { describe, expect, it } from "vitest";
import { coverOptions, coverWith, periodKey, presets, problems, selectableKeys, suggest, timesOverlap, type PlanDay } from "./bulkPlan";
import type { CandidateOption, PeriodOption } from "./server";

const cand = (facultyId: string, name: string, busy: string | null = null, subjects = ["Physics"]): CandidateOption => ({
  facultyId, name, department: "CSE", busy, swaps: [], assignments: subjects.map((s, i) => ({ id: `${facultyId}_a${i}`, subjectName: s })),
});
const period = (slotId: string, n: number, startTime: string, endTime: string, candidates: CandidateOption[], blocked: string | null = null): PeriodOption => ({
  slotId, periodNumber: n, startTime, endTime, sectionId: "sec1", sectionName: "A", department: "CSE", subjectName: "Maths", assignmentId: "aA", blocked, candidates,
});

const bala = cand("fB", "Bala");
const chitra = cand("fC", "Chitra");
const days: PlanDay[] = [
  { date: "2026-10-07", noClassReason: null, periods: [
    period("s1", 1, "09:00", "10:00", [bala, chitra]),
    period("s2", 2, "10:00", "11:00", [bala, chitra]),
    period("s3", 3, "11:00", "12:00", [cand("fB", "Bala", "Bala is teaching Physics in Period 3."), chitra]),
    period("s4", 4, "12:00", "13:00", [bala], "Attendance is already taken for this period."),
  ] },
  { date: "2026-10-08", noClassReason: null, periods: [period("s1", 1, "09:00", "10:00", [chitra])] },
];
const k = (date: string, slot: string) => periodKey(date, slot);

describe("bulk plan", () => {
  it("only arrangeable periods are selectable", () => {
    expect(selectableKeys(days, "2026-10-07")).toEqual([k("2026-10-07", "s1"), k("2026-10-07", "s2"), k("2026-10-07", "s3")]);
    expect(selectableKeys(days)).toHaveLength(4);
  });

  it("time ranges overlap only when they share a minute", () => {
    expect(timesOverlap({ startTime: "09:00", endTime: "10:00" }, { startTime: "10:00", endTime: "11:00" })).toBe(false);
    expect(timesOverlap({ startTime: "09:00", endTime: "10:30" }, { startTime: "10:00", endTime: "11:00" })).toBe(true);
  });

  it("Cover All gives a colleague every period they teach and are free for, and skips the busy one", () => {
    const keys = selectableKeys(days);
    const picks = coverWith(days, keys, "fB", {});
    expect(Object.keys(picks).sort()).toEqual([k("2026-10-07", "s1"), k("2026-10-07", "s2")]);
    expect(picks[k("2026-10-07", "s1")]).toEqual({ toFacultyId: "fB", toAssignmentId: "fB_a0" });
  });

  it("Cover All keeps a subject already chosen for that colleague", () => {
    const two = [{ ...days[0], periods: [period("s1", 1, "09:00", "10:00", [cand("fB", "Bala", null, ["Physics", "Maths Lab"])])] }];
    const first = coverWith(two, [k("2026-10-07", "s1")], "fB", {});
    first[k("2026-10-07", "s1")] = { toFacultyId: "fB", toAssignmentId: "fB_a1" };
    expect(coverWith(two, [k("2026-10-07", "s1")], "fB", first)[k("2026-10-07", "s1")].toAssignmentId).toBe("fB_a1");
  });

  it("a colleague is not given two periods at the same time on a date", () => {
    const clash: PlanDay[] = [{ date: "2026-10-07", noClassReason: null, periods: [
      period("x1", 1, "09:00", "10:00", [bala]), period("x2", 1, "09:30", "10:30", [bala]),
    ] }];
    const picks = coverWith(clash, [k("2026-10-07", "x1"), k("2026-10-07", "x2")], "fB", {});
    expect(Object.keys(picks)).toHaveLength(1);
  });

  it("Suggest fills only the periods without a colleague and spreads the load", () => {
    const keys = [k("2026-10-07", "s1"), k("2026-10-07", "s2")];
    const picks = suggest(days, keys, { [k("2026-10-07", "s1")]: { toFacultyId: "fB", toAssignmentId: "fB_a0" } });
    expect(picks[k("2026-10-07", "s1")].toFacultyId).toBe("fB");
    expect(picks[k("2026-10-07", "s2")].toFacultyId).toBe("fC"); // Bala already has one
  });

  it("Suggest leaves a period nobody is free for", () => {
    const none: PlanDay[] = [{ date: "2026-10-07", noClassReason: null, periods: [period("z", 1, "09:00", "10:00", [cand("fB", "Bala", "Bala is on approved leave.")])] }];
    expect(suggest(none, [k("2026-10-07", "z")], {})).toEqual({});
  });

  it("problems lists what stops each period, and nothing when ready", () => {
    const keys = [k("2026-10-07", "s1"), k("2026-10-07", "s3")];
    const out = problems(days, keys, { [k("2026-10-07", "s3")]: { toFacultyId: "fB", toAssignmentId: "fB_a0" } });
    expect(out[k("2026-10-07", "s1")]).toBe("Select a colleague.");
    expect(out[k("2026-10-07", "s3")]).toMatch(/teaching Physics/);
    expect(problems(days, [k("2026-10-07", "s1")], { [k("2026-10-07", "s1")]: { toFacultyId: "fC", toAssignmentId: "fC_a0" } })).toEqual({});
  });

  it("problems flags a subject not chosen and a same-time clash", () => {
    const clash: PlanDay[] = [{ date: "2026-10-07", noClassReason: null, periods: [
      period("x1", 1, "09:00", "10:00", [bala]), period("x2", 1, "09:00", "10:00", [bala]),
    ] }];
    const picks = { [k("2026-10-07", "x1")]: { toFacultyId: "fB", toAssignmentId: "fB_a0" }, [k("2026-10-07", "x2")]: { toFacultyId: "fB", toAssignmentId: "" } };
    const out = problems(clash, Object.keys(picks), picks);
    expect(out[k("2026-10-07", "x2")]).toMatch(/subject/);
    expect(problems(clash, Object.keys(picks), { ...picks, [k("2026-10-07", "x2")]: { toFacultyId: "fB", toAssignmentId: "fB_a0" } })[k("2026-10-07", "x1")]).toMatch(/already taking/);
  });

  it("cover options count the periods each colleague could take", () => {
    const opts = coverOptions(days, [k("2026-10-07", "s1"), k("2026-10-07", "s3"), k("2026-10-08", "s1")]);
    expect(opts).toEqual([{ facultyId: "fC", name: "Chitra", can: 3 }, { facultyId: "fB", name: "Bala", can: 1 }]);
  });

  it("quick ranges: this week runs to Saturday, next week is Monday to Saturday", () => {
    const tue = presets("2026-10-06"); // a Tuesday
    expect(tue.find((p) => p.label === "Rest of This Week")).toMatchObject({ from: "2026-10-06", to: "2026-10-10" });
    expect(tue.find((p) => p.label === "Next Week")).toMatchObject({ from: "2026-10-12", to: "2026-10-17" });
    const sun = presets("2026-10-11"); // a Sunday: no "rest of this week"
    expect(sun.some((p) => p.label === "Rest of This Week")).toBe(false);
    expect(sun.find((p) => p.label === "Next Week")).toMatchObject({ from: "2026-10-12" });
  });
});
