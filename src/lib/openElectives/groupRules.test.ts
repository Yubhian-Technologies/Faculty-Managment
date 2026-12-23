import { describe, expect, it } from "vitest";
import { cleanGroupName, cleanGroupTerm, electiveKindOf, groupMatchesTerm, groupSubjectsError, groupTermLabel } from "./groupRules";

const scope = { catalogId: "c1", regulation: "R23" };
const oec = (id: string, extra = {}) => ({ id, catalogId: "c1", regulation: "R23", category: "OEC", ...extra });

describe("groupSubjectsError", () => {
  it("accepts OEC subjects of the same course + regulation", () => {
    expect(groupSubjectsError([oec("a"), oec("b")], ["a", "b"], scope)).toBeNull();
  });
  it("refuses empty, unknown, non-OEC, other regulation, and already-grouped", () => {
    expect(groupSubjectsError([], [], scope)).toMatch(/at least one/);
    expect(groupSubjectsError([oec("a")], ["x"], scope)).toMatch(/not found/);
    expect(groupSubjectsError([oec("a", { category: "PC" })], ["a"], scope)).toMatch(/OEC/);
    expect(groupSubjectsError([oec("a", { regulation: "R20" })], ["a"], scope)).toMatch(/regulation/);
    expect(groupSubjectsError([oec("a", { openElectiveGroupId: "g2" })], ["a"], scope, "g1")).toMatch(/another/);
  });
  it("a PEC group takes only PEC subjects; a group without category is OEC", () => {
    const pec = { ...scope, category: "PEC" as const };
    expect(groupSubjectsError([oec("a", { category: "PEC" })], ["a"], pec)).toBeNull();
    expect(groupSubjectsError([oec("a")], ["a"], pec)).toMatch(/Professional Elective/);
    expect(groupSubjectsError([oec("a", { category: "PEC" })], ["a"], scope)).toMatch(/Open Elective/);
  });
  it("matches the Subjects list: a subject filed through the course's Course doc, with no catalogId or regulation of its own", () => {
    const legacy = { id: "a", courseId: "crs1", category: "OEC" };
    expect(groupSubjectsError([legacy], ["a"], { ...scope, courseIds: ["crs1", "crs2"] })).toBeNull();
    expect(groupSubjectsError([legacy], ["a"], { ...scope, courseIds: ["other"] })).toMatch(/course and regulation/);
    expect(groupSubjectsError([legacy], ["a"], scope)).toMatch(/course and regulation/);
  });
  it("allows a subject already in this same group", () => {
    expect(groupSubjectsError([oec("a", { openElectiveGroupId: "g1" })], ["a"], scope, "g1")).toBeNull();
  });
});

describe("cleanGroupName", () => {
  it("trims and rejects blank / too long", () => {
    expect(cleanGroupName("  OE   I ")).toEqual({ ok: true, name: "OE I" });
    expect(cleanGroupName("  ").ok).toBe(false);
    expect(cleanGroupName("x".repeat(61)).ok).toBe(false);
  });
});


describe("group year + semester", () => {
  it("cleanGroupTerm needs a whole year and semester", () => {
    expect(cleanGroupTerm(2, "3")).toEqual({ ok: true, year: 2, semester: 3 });
    expect(cleanGroupTerm("", 3).ok).toBe(false);
    expect(cleanGroupTerm(2, undefined).ok).toBe(false);
    expect(cleanGroupTerm(0, 1).ok).toBe(false);
    expect(cleanGroupTerm(2, 1.5).ok).toBe(false);
  });
  it("a group serves only its own year and semester; an older group with none serves every one", () => {
    expect(groupMatchesTerm({ year: 2, semester: 3 }, 2, 3)).toBe(true);
    expect(groupMatchesTerm({ year: 2, semester: 3 }, 3, 3)).toBe(false);
    expect(groupMatchesTerm({ year: 2, semester: 3 }, 2, 4)).toBe(false);
    expect(groupMatchesTerm({}, 4, 8)).toBe(true);
  });
  it("labels the term, or All Years for an older group", () => {
    expect(groupTermLabel({ year: 2, semester: 3 })).toBe("Year 2 · Semester II-I");
    expect(groupTermLabel({})).toBe("All years");
  });
});

describe("elective kind of a category", () => {
  it("reads OEC / OE as Open and PEC / PE as Professional", () => {
    expect(electiveKindOf("OEC")).toBe("OEC");
    expect(electiveKindOf("oe")).toBe("OEC");
    expect(electiveKindOf("PEC")).toBe("PEC");
    expect(electiveKindOf(" PE ")).toBe("PEC");
  });
  it("is null for anything else", () => {
    expect(electiveKindOf("PCC")).toBeNull();
    expect(electiveKindOf(undefined)).toBeNull();
  });
  it("lets a PE subject into a Professional group", () => {
    const subjects = [{ id: "a", catalogId: "c", regulation: "R23", category: "PE" }];
    expect(groupSubjectsError(subjects, ["a"], { catalogId: "c", regulation: "R23", category: "PEC" })).toBeNull();
  });
});

describe("numbered and spelled-out elective categories", () => {
  it("ignores a trailing number or roman numeral", () => {
    expect(electiveKindOf("PE-I")).toBe("PEC");
    expect(electiveKindOf("OE II")).toBe("OEC");
    expect(electiveKindOf("PEC-3")).toBe("PEC");
    expect(electiveKindOf("PE2")).toBe("PEC");
  });
  it("reads the full form", () => {
    expect(electiveKindOf("Professional Elective")).toBe("PEC");
    expect(electiveKindOf("Open Elective - III")).toBe("OEC");
  });
  it("does not take a core category for an elective", () => {
    expect(electiveKindOf("PCC")).toBeNull();
    expect(electiveKindOf("PROJ")).toBeNull();
  });
});
