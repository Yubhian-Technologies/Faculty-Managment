import { describe, expect, it } from "vitest";
import { groupCompletionPeriods, type CompletionGroupableRow } from "./completionGrouping";

const row = (overrides: Partial<CompletionGroupableRow>): CompletionGroupableRow => ({
  assignmentId: "a1",
  periodNumber: 1,
  startTime: "09:00",
  endTime: "09:50",
  facultyId: "f1",
  labBatch: null,
  ...overrides,
});

describe("groupCompletionPeriods", () => {
  it("keeps different lab batches separate even when consecutive periods touch", () => {
    const groups = groupCompletionPeriods([
      row({ periodNumber: 1, startTime: "09:00", endTime: "09:50", labBatch: "Batch A" }),
      row({ periodNumber: 2, startTime: "09:50", endTime: "10:40", labBatch: "Batch B" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.map((r) => r.labBatch))).toEqual([["Batch A"], ["Batch B"]]);
  });

  it("merges consecutive periods of the same lab batch when clock times touch", () => {
    const groups = groupCompletionPeriods([
      row({ periodNumber: 1, startTime: "09:00", endTime: "09:50", labBatch: "Batch A" }),
      row({ periodNumber: 2, startTime: "09:50", endTime: "10:40", labBatch: "Batch A" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].map((r) => r.periodNumber)).toEqual([1, 2]);
  });

  it("splits consecutive periods separated by lunch or short break", () => {
    const groups = groupCompletionPeriods([
      row({ periodNumber: 4, startTime: "11:50", endTime: "12:40" }),
      row({ periodNumber: 5, startTime: "13:30", endTime: "14:20" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.map((r) => r.periodNumber))).toEqual([[4], [5]]);
  });
});
