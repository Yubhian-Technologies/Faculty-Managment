import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATRIX_COLUMNS,
  buildSubjectMatrixReport,
  type SubjectMatrixRow,
} from "./subjectMatrixReport";

const sampleRows: SubjectMatrixRow[] = [
  {
    id: "1",
    subjectId: "s1",
    code: "CS201",
    name: "Data Structures",
    departmentId: "d_cse",
    departmentName: "CSE",
    year: 2,
    semester: 3,
    regulation: "R23",
    courseName: "B.Tech",
    category: "PCC",
    type: "THEORY",
    lectureHours: 3,
    tutorialHours: 0,
    practicalHours: 0,
    hoursPerWeek: 3,
    credits: 3,
    serialNumber: 1,
  },
  {
    id: "2",
    subjectId: "s2",
    code: "EC201",
    name: "Digital Logic",
    departmentId: "d_ece",
    departmentName: "ECE",
    year: 2,
    semester: 3,
    regulation: "R23",
    courseName: "B.Tech",
    category: "PCC",
    type: "THEORY",
    lectureHours: 3,
    tutorialHours: 1,
    practicalHours: 0,
    hoursPerWeek: 4,
    credits: 4,
    serialNumber: 1,
  },
  {
    id: "3",
    subjectId: "s3",
    code: "CS101",
    name: "Programming in C",
    departmentId: "d_cse",
    departmentName: "CSE",
    year: 1,
    semester: 1,
    regulation: "R23",
    courseName: "B.Tech",
    category: "ESC",
    type: "THEORY",
    lectureHours: 3,
    tutorialHours: 0,
    practicalHours: 2,
    hoursPerWeek: 5,
    credits: 4,
    serialNumber: 1,
  },
];

describe("buildSubjectMatrixReport", () => {
  it("groups by department -> year -> semester in dept-wise mode", () => {
    const report = buildSubjectMatrixReport({
      collegeName: "Vishnu Institute",
      courseName: "B.Tech",
      regulation: "R23",
      viewMode: "dept-wise",
      layoutMode: "grouped",
      selectedColumns: DEFAULT_MATRIX_COLUMNS,
      includeTotals: true,
      rows: sampleRows,
      generatedAt: "18 Dec 2026",
    });

    expect(report.groups.map((g) => g.title)).toEqual([
      "CSE — I Year · Sem I",
      "CSE — II Year · Sem III",
      "ECE — II Year · Sem III",
    ]);
    expect(report.grandTotals).toEqual({
      count: 3,
      lectureHours: 9,
      tutorialHours: 1,
      practicalHours: 2,
      hoursPerWeek: 12,
      credits: 11,
    });
  });

  it("groups by year -> semester -> department in year-wise mode", () => {
    const report = buildSubjectMatrixReport({
      collegeName: "Vishnu Institute",
      courseName: "B.Tech",
      regulation: "R23",
      viewMode: "year-wise",
      layoutMode: "grouped",
      selectedColumns: DEFAULT_MATRIX_COLUMNS,
      includeTotals: true,
      rows: sampleRows,
      generatedAt: "18 Dec 2026",
    });

    expect(report.groups.map((g) => g.title)).toEqual([
      "I Year · Sem I — CSE",
      "II Year · Sem III — CSE",
      "II Year · Sem III — ECE",
    ]);
  });

  it("produces a single consolidated group when layoutMode is consolidated", () => {
    const report = buildSubjectMatrixReport({
      collegeName: "Vishnu Institute",
      courseName: "B.Tech",
      viewMode: "year-wise",
      layoutMode: "consolidated",
      selectedColumns: ["sno", "code", "name", "department", "yearSem", "credits"],
      includeTotals: true,
      rows: sampleRows,
      generatedAt: "18 Dec 2026",
    });

    expect(report.groups).toHaveLength(1);
    expect(report.groups[0].rows).toHaveLength(3);
    expect(report.groups[0].totals.credits).toBe(11);
  });
});
