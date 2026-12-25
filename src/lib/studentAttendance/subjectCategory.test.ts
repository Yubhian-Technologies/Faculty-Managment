import { describe, expect, it } from "vitest";
import { subjectRank } from "./history";
import { categoryOfRank } from "./subjectCategory";

const cat = (meta: Parameters<typeof subjectRank>[0], name = "X") => categoryOfRank(subjectRank(meta, name));

describe("subject attendance category", () => {
  it("theory, lab and non-teaching subjects", () => {
    expect(cat({ type: "THEORY" })).toBe("THEORY");
    expect(cat({ type: "PRACTICAL" })).toBe("LAB");
    expect(cat({ type: "NON_TEACHING" })).toBe("NON_TEACHING");
    expect(cat({ type: "THEORY", nonTeachingLoad: true })).toBe("NON_TEACHING");
  });
  it("tutorials and projects are read with Theory", () => {
    expect(cat({ type: "TUTORIAL" })).toBe("THEORY");
    expect(cat({ type: "PROJECT" })).toBe("THEORY");
  });
  it("a subject whose record is gone is placed by its name", () => {
    expect(cat(undefined, "Physics Lab")).toBe("LAB");
    expect(cat(undefined, "Mathematics")).toBe("THEORY");
  });
});
