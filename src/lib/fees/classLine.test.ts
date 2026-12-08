import { describe, expect, it } from "vitest";
import { receiptClassLine } from "./classLine";

describe("receiptClassLine", () => {
  it("writes the college's short form", () => {
    expect(receiptClassLine(1, "Bachelor of Technology", "ECE", "ELECTRONICS & COMMUNICATION ENGINEERING")).toBe("I B.Tech. ECE");
    expect(receiptClassLine(2, "Master of Business Administration", "", "MBA")).toBe("II MBA");
    expect(receiptClassLine(null, "Bachelor of Technology", undefined, "CSE")).toBe("B.Tech. CSE");
  });
});
