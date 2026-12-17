import { describe, expect, it } from "vitest";
import { batchChoices, cleanBatchName, hasBatchName } from "./batchNames";

describe("batch names", () => {
  it("trims, collapses spaces and refuses empty or long names", () => {
    expect(cleanBatchName("  B 1 ")).toBe("B 1");
    expect(cleanBatchName("   ")).toBe("");
    expect(cleanBatchName("x".repeat(21))).toBe("");
    expect(cleanBatchName(5)).toBe("");
  });
  it("treats capitals alike", () => {
    expect(hasBatchName(["B1"], "b1")).toBe(true);
    expect(hasBatchName(["B1"], "B2")).toBe(false);
  });
  it("offers made batches plus names students already carry, in numeric order", () => {
    expect(batchChoices(["B2", "B10"], ["B1", "b2", "", "B10"])).toEqual(["B1", "B2", "B10"]);
  });
});
