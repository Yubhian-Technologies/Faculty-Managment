import { describe, expect, it } from "vitest";
import { renamedSectionName } from "@/lib/departments/sectionCodeRename";

describe("renamedSectionName", () => {
  it("swaps the code prefix", () => {
    expect(renamedSectionName("CSD-A", "CSD", "CAD")).toBe("CAD-A");
    expect(renamedSectionName("csd-b", "CSD", "CAD")).toBe("CAD-b");
  });
  it("renames a one-section department's bare code", () => {
    expect(renamedSectionName("CSD", "CSD", "CAD")).toBe("CAD");
  });
  it("leaves names that do not start with the old code", () => {
    expect(renamedSectionName("BS-CSD-A", "CSD", "CAD")).toBeNull();
    expect(renamedSectionName("CSDX-A", "CSD", "CAD")).toBeNull();
    expect(renamedSectionName("CAD-A", "CSD", "CAD")).toBeNull();
    expect(renamedSectionName("", "CSD", "CAD")).toBeNull();
    expect(renamedSectionName("CSD-A", "CSD", "CSD")).toBeNull();
  });
});
