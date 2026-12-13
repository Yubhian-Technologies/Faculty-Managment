import { describe, expect, it } from "vitest";
import { buildFacultyTimetablePdfHtml } from "./facultyTimetablePdf";
import type { DayOfWeek, TeachingAssignment, TimetableSlot } from "@/types";

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

function makeOptions(over?: { shortCode?: string; subjectName?: string }) {
  const assignment = {
    id: "a1",
    collegeId: "c1",
    facultyId: "f1",
    facultyName: "Dr. K. Pushpa Valli",
    department: "Basic Science - English",
    courseId: "btech",
    courseName: "Bachelor of Technology",
    year: 3,
    semester: 6,
    sectionId: "sec-d",
    sectionName: "CSE-D",
    subjectId: "sub1",
    subjectName: over?.subjectName ?? "Soft Skills / SWAYAM Plus - 21st Century Employability Skills",
    shortCode: over?.shortCode ?? "SSSWAYAMP-2CES",
    subjectCode: "SS101",
    hoursPerWeek: 3,
  } as TeachingAssignment;

  const slot = {
    id: "slot1",
    collegeId: "c1",
    department: "Basic Science - English",
    courseId: "btech",
    year: 3,
    semester: 6,
    academicYear: "2026-27",
    sectionId: "sec-d",
    day: "MON",
    periodNumber: 5,
    subjectId: "sub1",
    subjectName: assignment.subjectName,
    assignmentId: "a1",
    facultyId: "f1",
    facultyName: "Dr. K. Pushpa Valli",
  } as TimetableSlot & { id: string };

  return {
    facultyName: "Dr.K.PUSHPA VALLI",
    departmentName: "Basic Science - English",
    semesterLabel: "6",
    weekStart: new Date("2026-12-07T00:00:00"),
    weekEnd: new Date("2026-12-12T00:00:00"),
    days: DAYS,
    periods: [1, 2, 3, 4, 5, 6, 7, 8],
    slots: [slot],
    assignmentById: new Map([[assignment.id, assignment]]),
    periodTimeFor: (_c: string | undefined, _y: number | undefined, period: number) =>
      period === 5 ? { period: 5, startTime: "13:40", endTime: "14:30" } : undefined,
    breakAfter: () => new Set<number>(),
    courseCodeById: new Map([["btech", "B.Tech"]]),
    departments: [],
    formatDMY: (d: Date) => d.toISOString().slice(0, 10),
  };
}

describe("buildFacultyTimetablePdfHtml", () => {
  it("renders short weekday names (Mon..Sat) instead of full weekday names", () => {
    const html = buildFacultyTimetablePdfHtml(makeOptions());

    for (const short of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
      expect(html).toContain(`<div class="fx">${short}</div>`);
    }
    for (const full of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) {
      expect(html).not.toContain(full);
    }
  });

  it("fits long subject acronyms inside 8-period cells without overflowing", () => {
    const html = buildFacultyTimetablePdfHtml(makeOptions({ shortCode: "SSSWAYAMP-2CES" }));

    // Acronym gets its own fitted font size smaller than the class label so it stays within the cell width.
    const acrMatch = html.match(/<div class="slot-code" style="([^"]+)">SSSWAYAMP-2CES<\/div>/);
    expect(acrMatch).not.toBeNull();
    expect(acrMatch![1]).toContain("white-space:nowrap");
    const acrSize = parseFloat(acrMatch![1].match(/font-size:([\d.]+)pt/)![1]);
    expect(acrSize).toBeLessThan(6.0);
    expect(acrSize).toBeGreaterThanOrEqual(4.8);

    // Cell containers enforce containment so content never bleeds across borders.
    expect(html).toContain("overflow: hidden;");
    expect(html).toContain("min-width: 0;");
  });

  it("wraps extraordinarily long acronyms inside the cell instead of using nowrap overflow", () => {
    const html = buildFacultyTimetablePdfHtml(
      makeOptions({ shortCode: "EXTREMELYLONGSUBJECTACRONYM-2026" })
    );

    const acrMatch = html.match(
      /<div class="slot-code" style="([^"]+)">EXTREMELYLONGSUBJECTACRONYM-2026<\/div>/
    );
    expect(acrMatch).not.toBeNull();
    expect(acrMatch![1]).toContain("white-space:normal");
    expect(acrMatch![1]).toContain("overflow-wrap:anywhere");
    expect(acrMatch![1]).toContain("word-break:break-word");
  });
});
