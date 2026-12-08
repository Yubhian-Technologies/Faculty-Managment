import { describe, expect, it } from "vitest";
import { cleanPeriodChoices, sideBySideLabPeriods } from "./labPeriodBatches";
import { effectiveLabBatch, type LabBatchMode, type LabBatchModes } from "./labBatchMode";

const labs: { subjectId: string; subjectName: string; subjectCode: string; batchByPeriod?: Record<string, string> }[] = [
  { subjectId: "phy", subjectName: "Physics Lab", subjectCode: "PL", batchByPeriod: { MON_5: "Batch 1", THU_5: "Batch 2" } },
  { subjectId: "che", subjectName: "Chemistry Lab", subjectCode: "CL", batchByPeriod: { MON_5: "Batch 2" } },
];
const slots = [
  { day: "MON" as const, periodNumber: 5, subjectId: "phy" }, { day: "MON" as const, periodNumber: 5, subjectId: "che" },
  { day: "THU" as const, periodNumber: 5, subjectId: "phy" }, { day: "THU" as const, periodNumber: 5, subjectId: "che" },
  { day: "TUE" as const, periodNumber: 2, subjectId: "phy" }, // one lab alone - not side by side
  { day: "MON" as const, periodNumber: 1, subjectId: "maths" }, // not a lab
];

describe("sideBySideLabPeriods", () => {
  it("lists only periods with two labs, week order, with each lab's chosen batch", () => {
    const p = sideBySideLabPeriods(slots, labs);
    expect(p.map((x) => x.key)).toEqual(["MON_5", "THU_5"]);
    expect(p[0].labs.map((l) => [l.subjectId, l.batch])).toEqual([["che", "Batch 2"], ["phy", "Batch 1"]]);
    expect(p[1].labs.find((l) => l.subjectId === "che")?.batch).toBeNull();
  });
});

describe("cleanPeriodChoices", () => {
  const periods = sideBySideLabPeriods(slots, labs);
  const batches = ["Batch 1", "Batch 2"];
  it("accepts a choice and uses the saved label", () => {
    const r = cleanPeriodChoices({ THU_5: { phy: "batch 2", che: "Batch 1" } }, periods, batches);
    expect(r).toEqual({ ok: true, choices: { THU_5: { phy: "Batch 2", che: "Batch 1" } } });
  });
  it("refuses one batch for two labs in a period", () => {
    const r = cleanPeriodChoices({ MON_5: { phy: "Batch 1", che: "Batch 1" } }, periods, batches);
    expect(r.ok).toBe(false);
  });
  it("refuses an unknown batch, period or lab", () => {
    expect(cleanPeriodChoices({ MON_5: { phy: "Batch 9" } }, periods, batches).ok).toBe(false);
    expect(cleanPeriodChoices({ TUE_2: { phy: "Batch 1" } }, periods, batches).ok).toBe(false);
    expect(cleanPeriodChoices({ MON_5: { maths: "Batch 1" } }, periods, batches).ok).toBe(false);
  });
  it("blank clears", () => {
    expect(cleanPeriodChoices({ MON_5: { phy: "" } }, periods, batches)).toEqual({ ok: true, choices: { MON_5: { phy: null } } });
  });
});

describe("one lab shared by two faculty in a period", () => {
  const shared = [{
    subjectId: "phy", subjectName: "Physics Lab", subjectCode: "PL", batchWise: true as boolean | null,
    faculty: [{ facultyId: "fA", facultyName: "Asha" }, { facultyId: "fB", facultyName: "Bhanu" }],
    batchByPeriodFaculty: { MON_5: { fA: "Batch 1", fB: "Batch 2" }, TUE_5: { fA: "Batch 2" } },
  }];
  const sSlots = [
    { day: "MON" as const, periodNumber: 5, subjectId: "phy", facultyId: "fA" }, { day: "MON" as const, periodNumber: 5, subjectId: "phy", facultyId: "fB" },
    { day: "TUE" as const, periodNumber: 5, subjectId: "phy", facultyId: "fA" }, { day: "TUE" as const, periodNumber: 5, subjectId: "phy", facultyId: "fB" },
    { day: "WED" as const, periodNumber: 5, subjectId: "phy", facultyId: "fA" }, // one faculty alone - not listed
  ];
  const periods = sideBySideLabPeriods(sSlots, shared);
  it("lists a period where two faculty take the same lab, one unit per faculty", () => {
    expect(periods.map((p) => p.key)).toEqual(["MON_5", "TUE_5"]);
    expect(periods[0].labs.map((l) => [l.unit, l.facultyName, l.batch])).toEqual([["phy~fA", "Asha", "Batch 1"], ["phy~fB", "Bhanu", "Batch 2"]]);
    expect(periods[1].labs.find((l) => l.unit === "phy~fB")?.batch).toBeNull();
  });
  it("accepts a swap on another day and refuses one batch for both faculty", () => {
    const batches = ["Batch 1", "Batch 2"];
    expect(cleanPeriodChoices({ TUE_5: { "phy~fA": "Batch 2", "phy~fB": "Batch 1" } }, periods, batches))
      .toEqual({ ok: true, choices: { TUE_5: { "phy~fA": "Batch 2", "phy~fB": "Batch 1" } } });
    expect(cleanPeriodChoices({ MON_5: { "phy~fA": "Batch 1", "phy~fB": "Batch 1" } }, periods, batches).ok).toBe(false);
    expect(cleanPeriodChoices({ MON_5: { phy: "Batch 1" } }, periods, batches).ok).toBe(false);
  });
  it("a lab that is not set to batch wise is not offered, and a saved split stops applying", () => {
    for (const batchWise of [false, null]) {
      expect(sideBySideLabPeriods(sSlots, [{ ...shared[0], batchWise }])).toEqual([]);
    }
    const off: LabBatchModes = new Map<string, LabBatchMode>([
      ["s1_phy", { batchWise: false, batchByFaculty: {}, batchByPeriodFaculty: { MON_5: { fA: "Batch 1" } } }],
    ]);
    expect(effectiveLabBatch(undefined, off, "s1", "phy", "fA", false, { day: "MON", periodNumber: 5 })).toBeUndefined();
  });
  it("splitting is optional: all blank is fine, one faculty alone is refused", () => {
    const batches = ["Batch 1", "Batch 2"];
    expect(periods[0].labs.every((l) => l.optional)).toBe(true);
    expect(cleanPeriodChoices({ TUE_5: { "phy~fA": "", "phy~fB": "" } }, periods, batches).ok).toBe(true);
    expect(cleanPeriodChoices({ TUE_5: { "phy~fA": "Batch 1", "phy~fB": "" } }, periods, batches).ok).toBe(false);
  });
  it("each faculty gets their own batch for that day and period", () => {
    const modes: LabBatchModes = new Map<string, LabBatchMode>([
      ["s1_phy", { batchWise: true, batchByFaculty: {}, batchByPeriodFaculty: { MON_5: { fA: "Batch 1", fB: "Batch 2" }, TUE_5: { fA: "Batch 2", fB: "Batch 1" } } }],
    ]);
    const at = (day: string) => ({ day, periodNumber: 5 });
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fA", false, at("MON"))).toBe("Batch 1");
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fB", false, at("MON"))).toBe("Batch 2");
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fA", false, at("TUE"))).toBe("Batch 2");
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fB", false, at("TUE"))).toBe("Batch 1");
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fA", false, at("WED"))).toBeUndefined();
  });
});

describe("effectiveLabBatch with a period choice", () => {
  const modes: LabBatchModes = new Map<string, LabBatchMode>([
    ["s1_phy", { batchWise: true, batchByFaculty: { fA: "Batch 1" }, batchByPeriod: { THU_5: "Batch 2" } }],
    ["s1_che", { batchWise: false, batchByFaculty: {}, batchByPeriod: { MON_5: "Batch 2" } }],
  ]);
  it("the period's choice wins over the faculty batch, a pinned label and 'no batch'", () => {
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fA", false, { day: "THU", periodNumber: 5 })).toBe("Batch 2");
    expect(effectiveLabBatch("Batch 1", modes, "s1", "phy", "fA", true, { day: "THU", periodNumber: 5 })).toBe("Batch 2");
    expect(effectiveLabBatch(undefined, modes, "s1", "che", "fB", false, { day: "MON", periodNumber: 5 })).toBe("Batch 2");
  });
  it("other periods behave as before", () => {
    expect(effectiveLabBatch(undefined, modes, "s1", "phy", "fA", false, { day: "MON", periodNumber: 5 })).toBe("Batch 1");
    expect(effectiveLabBatch(undefined, modes, "s1", "che", "fB", false, { day: "THU", periodNumber: 5 })).toBeUndefined();
  });
});

describe("two semesters in one section", () => {
  const info = [
    { subjectId: "phy", subjectName: "Physics Lab", subjectCode: "PL" },
    { subjectId: "che", subjectName: "Chemistry Lab", subjectCode: "CL" },
    { subjectId: "cad", subjectName: "CAD Lab", subjectCode: "CD" },
  ];
  it("labs of different semesters in the same day and period are not side by side", () => {
    const p = sideBySideLabPeriods([
      { day: "MON", periodNumber: 5, subjectId: "phy", semester: 1 }, { day: "MON", periodNumber: 5, subjectId: "che", semester: 2 },
    ], info);
    expect(p).toEqual([]);
  });
  it("keeps each semester's periods apart, even on the same day and period", () => {
    const p = sideBySideLabPeriods([
      { day: "MON", periodNumber: 5, subjectId: "phy", semester: 1 }, { day: "MON", periodNumber: 5, subjectId: "che", semester: 1 },
      { day: "MON", periodNumber: 5, subjectId: "cad", semester: 2 }, { day: "MON", periodNumber: 5, subjectId: "phy", semester: 2 },
    ], info);
    expect(p.map((x) => [x.id, x.key, x.semester])).toEqual([["S1|MON_5", "MON_5", 1], ["S2|MON_5", "MON_5", 2]]);
    expect(p[1].labs.map((l) => l.subjectId)).toEqual(["cad", "phy"]);
  });
});

describe("a lab shared by two faculty next to another lab", () => {
  const info = [
    { subjectId: "phy", subjectName: "Physics Lab", subjectCode: "PL", batchWise: true as boolean | null, faculty: [{ facultyId: "fA", facultyName: "Asha" }, { facultyId: "fB", facultyName: "Bhanu" }] },
    { subjectId: "che", subjectName: "Chemistry Lab", subjectCode: "CL" },
  ];
  const slots = [
    { day: "MON" as const, periodNumber: 5, subjectId: "phy", facultyId: "fA" }, { day: "MON" as const, periodNumber: 5, subjectId: "phy", facultyId: "fB" },
    { day: "MON" as const, periodNumber: 5, subjectId: "che", facultyId: "fC" },
  ];
  const periods = sideBySideLabPeriods(slots, info);
  const batches = ["Batch 1", "Batch 2", "Batch 3"];
  it("the faculty of the shared lab need a batch (not optional) and can both take the same one", () => {
    expect(periods[0].labs.filter((l) => l.facultyId).every((l) => !l.optional)).toBe(true);
    const r = cleanPeriodChoices({ MON_5: { "phy~fA": "Batch 1", "phy~fB": "Batch 1", che: "Batch 2" } }, periods, batches);
    expect(r).toEqual({ ok: true, choices: { MON_5: { "phy~fA": "Batch 1", "phy~fB": "Batch 1", che: "Batch 2" } } });
  });
  it("they may also take different batches, but never the other lab's batch", () => {
    expect(cleanPeriodChoices({ MON_5: { "phy~fA": "Batch 1", "phy~fB": "Batch 3", che: "Batch 2" } }, periods, batches).ok).toBe(true);
    expect(cleanPeriodChoices({ MON_5: { "phy~fA": "Batch 1", "phy~fB": "Batch 1", che: "Batch 1" } }, periods, batches).ok).toBe(false);
    expect(cleanPeriodChoices({ MON_5: { "phy~fA": "Batch 1", "phy~fB": "", che: "Batch 2" } }, periods, batches).ok).toBe(false);
  });
});
