import { describe, expect, it } from "vitest";
import { formatNameWithTitle, isStandardName, normalizeNameAndTitle, normalizePersonName, normalizeTitle, splitTitle, withoutRepeatedTitle } from "./personName";

describe("person name standard", () => {
  it("titles map onto MR. / MRS. / MS. / DR.", () => {
    for (const [raw, want] of [["Dr", "DR."], ["dr.", "DR."], ["Mr", "MR."], ["MRS", "MRS."], ["Ms.", "MS."], ["Miss", "MS."], ["", ""], [undefined, ""]] as const) {
      expect(normalizeTitle(raw)).toBe(want);
    }
  });
  it("names are upper case and single spaced", () => {
    expect(normalizePersonName("  Jonnalagadda   Venkatesh ")).toBe("JONNALAGADDA VENKATESH");
    expect(normalizePersonName(undefined)).toBe("");
  });
  it("a leading dotted title is split out; SRI / SHRI / SMT / PROF and undotted MS are given names or initials", () => {
    expect(splitTitle("Dr. Ravi Teja Rao")).toEqual({ title: "DR.", name: "RAVI TEJA RAO" });
    expect(splitTitle("MR.M.GOWTHAM")).toEqual({ title: "MR.", name: "M.GOWTHAM" });
    expect(splitTitle("SRI PARASARA PATTI")).toEqual({ title: "", name: "SRI PARASARA PATTI" });
    expect(splitTitle("MS Kumar")).toEqual({ title: "", name: "MS KUMAR" });
    expect(splitTitle("Dr Vyomakesisri T.")).toEqual({ title: "", name: "DR VYOMAKESISRI T." });
  });
  it("a title typed twice is shown once", () => {
    expect(splitTitle("DR.DR.VENKATA NAGA RANI B")).toEqual({ title: "DR.", name: "VENKATA NAGA RANI B" });
    expect(splitTitle("Dr. Dr. Rani")).toEqual({ title: "DR.", name: "RANI" });
    expect(formatNameWithTitle("DR.VENKATA NAGA RANI B", "DR.")).toBe("DR.VENKATA NAGA RANI B");
    expect(formatNameWithTitle("DR.DR.VENKATA NAGA RANI B", "Dr")).toBe("DR.VENKATA NAGA RANI B");
    expect(splitTitle("DR.D.UDAY KUMAR")).toEqual({ title: "DR.", name: "D.UDAY KUMAR" });
    expect(splitTitle("MRS.DR.ASHA")).toEqual({ title: "MRS.", name: "DR.ASHA" });
    expect(withoutRepeatedTitle("DR.DR.VENKATA NAGA RANI B")).toBe("DR.VENKATA NAGA RANI B");
    expect(withoutRepeatedTitle("Dr. Dr. Rani")).toBe("Dr. Rani");
    expect(withoutRepeatedTitle("Sub Teacher")).toBe("Sub Teacher");
    expect(withoutRepeatedTitle("Dr.GANGA RAJU")).toBe("Dr.GANGA RAJU");
  });
  it("the title field wins over an embedded title", () => {
    expect(normalizeNameAndTitle("Dr. Asha", "Mrs")).toEqual({ name: "ASHA", title: "MRS." });
    expect(normalizeNameAndTitle("Dr. Asha")).toEqual({ name: "ASHA", title: "DR." });
  });
  it("displays as MR.NAME with no space", () => {
    expect(formatNameWithTitle("ravi teja", "Mr")).toBe("MR.RAVI TEJA");
    expect(formatNameWithTitle("Dr. Ravi", "")).toBe("DR.RAVI");
    expect(formatNameWithTitle("", "Dr")).toBe("");
    expect(formatNameWithTitle("Ravi")).toBe("RAVI");
  });
  it("is idempotent", () => {
    const once = formatNameWithTitle("Dr. Ravi  Teja", "");
    expect(formatNameWithTitle(once)).toBe(once);
    expect(isStandardName("RAVI TEJA")).toBe(true);
    expect(isStandardName("Ravi Teja")).toBe(false);
  });
});
