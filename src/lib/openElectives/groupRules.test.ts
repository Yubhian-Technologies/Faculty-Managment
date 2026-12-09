import { describe, expect, it } from "vitest";
import { cleanGroupName, groupSubjectsError } from "./groupRules";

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
