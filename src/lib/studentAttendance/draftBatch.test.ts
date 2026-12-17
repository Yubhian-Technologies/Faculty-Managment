import { describe, expect, it } from "vitest";
import { draftIsForOtherBatch } from "./draftBatch";

describe("draftIsForOtherBatch", () => {
  it("flags a draft opened under the other batch", () => {
    expect(draftIsForOtherBatch({ status: "DRAFT", labBatch: "Batch 1" }, "Batch 2")).toBe(true);
    expect(draftIsForOtherBatch({ status: "DRAFT", labBatch: "Batch 1" }, null)).toBe(true);
    expect(draftIsForOtherBatch({ status: "DRAFT" }, "Batch 2")).toBe(true);
  });
  it("leaves matching drafts, ordinary periods and submitted sessions alone", () => {
    expect(draftIsForOtherBatch({ status: "DRAFT", labBatch: "Batch 2" }, "Batch 2")).toBe(false);
    expect(draftIsForOtherBatch({ status: "DRAFT" }, null)).toBe(false);
    expect(draftIsForOtherBatch({ status: "SUBMITTED", labBatch: "Batch 1" }, "Batch 2")).toBe(false);
    expect(draftIsForOtherBatch(null, "Batch 2")).toBe(false);
  });
});
