import { describe, expect, it } from "vitest";
import { classLineOf, monthRange, tallyMissing } from "./missingNumbers";

describe("classLineOf", () => {
  it("writes year, degree, semester and section", () => {
    expect(classLineOf(1, "B.Tech", 1, "CSE-A")).toBe("I B.Tech I Sem · CSE-A");
    expect(classLineOf(3, "B.Tech", 2, "ECE-B")).toBe("III B.Tech II Sem · ECE-B");
  });
  it("leaves out what is not known", () => {
    expect(classLineOf(2, "MBA", null, "")).toBe("II MBA");
    expect(classLineOf(0, "", null, "CSE-A")).toBe("CSE-A");
  });
});

describe("tallyMissing", () => {
  it("lists each student once with every alert missed", () => {
    const out = tallyMissing([
      { kind: "ABSENT_TODAY", label: "Period-wise Absence Alert", date: "2026-12-02", ids: ["a", "b"] },
      { kind: "ABSENT_TODAY", label: "Period-wise Absence Alert", date: "2026-12-01", ids: ["a", "a"] },
    ]);
    const a = out.find((x) => x.studentId === "a")!;
    expect(a.alerts).toBe(2);
    expect(a.dates).toEqual(["2026-12-01", "2026-12-02"]);
    expect(out.find((x) => x.studentId === "b")!.alerts).toBe(1);
    expect(out).toHaveLength(2);
  });
});

describe("monthRange", () => {
  it("gives the month's first and last day", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("refuses anything else", () => {
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("december")).toBeNull();
  });
});
