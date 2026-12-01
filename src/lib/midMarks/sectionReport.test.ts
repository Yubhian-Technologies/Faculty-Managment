import { describe, expect, it } from "vitest";
import { buildSectionMidReport, classKeyOf, semesterOf } from "./sectionReport";
import type { MidMarksSheet } from "@/types/midMarks";

const sheet = (subjectId: string, code: string, status: MidMarksSheet["status"], entries: Partial<MidMarksSheet["entries"][number]>[], max = 30) => ({
  id: `${subjectId}__m1`, subjectId, subjectCode: code, subjectName: `${code} name`, status, facultyName: "F", midNumber: 1,
  courseId: "c", year: 1, semester: 1, department: "CSE", sectionName: "A",
  sheet: { paperMax: max }, entries: entries.map((e) => ({ q: {}, ...e })),
}) as unknown as MidMarksSheet;

describe("section Mid marks report", () => {
  it("frozen sheets only, a column per subject, AB for absent, rows by Regd. No", () => {
    const r = buildSectionMidReport([
      sheet("s2", "MATH", "FROZEN", [{ studentId: "b", rollNumber: "26X02", name: "B", total: 21 }, { studentId: "a", rollNumber: "26X01", name: "A", absent: true, total: 0 }]),
      sheet("s1", "CHEM", "FROZEN", [{ studentId: "a", rollNumber: "26X01", name: "A", total: 18 }], 50),
      sheet("s3", "PHY", "SUBMITTED", [{ studentId: "a", rollNumber: "26X01", name: "A", total: 25 }]),
    ]);
    expect(r.subjects.map((s) => [s.code, s.max])).toEqual([["CHEM", 50], ["MATH", 30]]);
    expect(r.students).toEqual([
      { sl: 1, studentId: "a", rollNumber: "26X01", name: "A", marks: { s2: "AB", s1: 18 } },
      { sl: 2, studentId: "b", rollNumber: "26X02", name: "B", marks: { s2: 21 } },
    ]);
    expect(r.pending).toEqual([{ code: "PHY", name: "PHY name", status: "Waiting to freeze" }]);
  });

  it("keys a class by course, year, branch, section and Mid (not the semester, which sheets don't all carry)", () => {
    expect(classKeyOf({ courseId: "c", year: 1, department: "CSE", sectionName: "A", midNumber: 1 })).toBe("c|1|CSE|A|1");
    expect(semesterOf([{ semester: undefined }, { semester: 1 }, { semester: 1 }, { semester: 2 }])).toBe(1);
    expect(semesterOf([{ semester: undefined }])).toBeNull();
  });
});
