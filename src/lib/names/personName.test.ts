import { describe, expect, it } from "vitest";
import { formatNameWithTitle, isStandardName, normalizeNameAndTitle, normalizePersonName, normalizeTitle, splitTitle } from "./personName";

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
