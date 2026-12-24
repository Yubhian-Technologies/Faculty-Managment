import { describe, expect, it } from "vitest";
import { categoryLabel } from "@/lib/subjects/categoryDefinitions";
import { resolveSubjectCategory, resolveSubjectType } from "@/lib/subjects/normalize";
import { SUBJECT_TYPE_LABELS } from "@/types";

const college = { VAC: "Value Added Course", BSC: "Basic Sciences" };

describe("categoryLabel", () => {
  it("shows the college's full form with its code", () => {
    expect(categoryLabel("VAC", undefined, college)).toBe("Value Added Course (VAC)");
    expect(categoryLabel("vac", undefined, college)).toBe("Value Added Course (vac)");
    expect(categoryLabel("OTHER", "VAC", college)).toBe("Value Added Course (VAC)");
  });
  it("prefers the college's wording over the standard name", () => {
    expect(categoryLabel("BSC", undefined, college)).toBe("Basic Sciences (BSC)");
    expect(categoryLabel("BSC")).toBe("Basic Science (BSC)");
  });
  it("leaves an unnamed code as it is, and nothing as nothing", () => {
    expect(categoryLabel("ES", undefined, college)).toBe("ES");
    expect(categoryLabel("OTHER", "")).toBe("Other");
    expect(categoryLabel(undefined)).toBe("");
  });
});

describe("labels read back on import", () => {
  it("takes the code from an exported category", () => {
    expect(resolveSubjectCategory("Value Added Course (VAC)")).toBe("VAC");
    expect(resolveSubjectCategory("Basic Science (BSC)")).toBe("BSC");
  });
  it("accepts Co-Curricular and the older wording", () => {
    expect(SUBJECT_TYPE_LABELS.NON_TEACHING).toBe("Co-Curricular");
    for (const text of ["Co-Curricular", "Non-Teaching / Attendance Only", "Attendance Only"]) {
      expect(resolveSubjectType(text)).toBe("NON_TEACHING");
    }
  });
});
