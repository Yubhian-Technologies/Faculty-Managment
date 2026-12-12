import { describe, expect, it } from "vitest";
import { dayCodeOf, marksError, splitBySection, type BatchStudent } from "./groupAttendance";

const students: BatchStudent[] = [
  { id: "a", rollNumber: "02", name: "Asha", sectionId: "B" },
  { id: "b", rollNumber: "01", name: "Bala", sectionId: "B" },
  { id: "c", rollNumber: "03", name: "Chitra", sectionId: "C" },
];

describe("group attendance", () => {
  it("finds the weekday", () => {
    expect(dayCodeOf("2026-12-07")).toBe("MON");
  });
  it("requires every batch student to be marked, and nobody else", () => {
    expect(marksError(students, { a: "PRESENT", b: "ABSENT", c: "PRESENT" })).toBeNull();
    expect(marksError(students, { a: "PRESENT", b: "ABSENT" })).toContain("not marked");
    expect(marksError(students, { a: "PRESENT", b: "ABSENT", c: "PRESENT", z: "PRESENT" })).toContain("not in this batch");
    expect(marksError(students, { a: "PRESENT", b: "ABSENT", c: "LATE" })).toContain("not marked");
  });
  it("splits one list into a session per section, in Regd. No order", () => {
    const out = splitBySection(students, { a: "PRESENT", b: "ABSENT", c: "PRESENT" });
    expect([...out.keys()].sort()).toEqual(["B", "C"]);
    expect(out.get("B")!.map((e) => e.studentId)).toEqual(["b", "a"]);
    expect(out.get("B")!.map((e) => e.status)).toEqual(["ABSENT", "PRESENT"]);
    expect(out.get("C")).toHaveLength(1);
  });
});
