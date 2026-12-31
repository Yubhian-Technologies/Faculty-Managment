import { describe, it, expect } from "vitest";
import { labGrid, labPdfHtml, labWorkbook } from "./labExport";
import { labsStaffedBy } from "@/lib/labs/labRules";
import type { LabScheduleRow } from "./labsApi";

const entry = (slotId: string, sectionId: string, sectionName: string) => ({
  slotId, sectionId, sectionName, day: "MON", periodNumber: 1, time: "09:00-10:00", startMinutes: 540, endMinutes: 600,
  courseId: "c", year: 2, department: "IT", subjectName: "DBMS <Lab>", facultyName: "A Kumar",
});
const row: LabScheduleRow = {
  lab: { id: "l1", name: "Data Lab", roomCode: "C-307", department: "IT", sharedWith: [], isActive: true,
    staff: [{ roleKey: "incharge", roleLabel: "Lab In-charge", personType: "SUPPORTING_STAFF", personId: "s1", personName: "Ravi" }] },
  entries: [entry("1", "a", "IT-A")],
  clashes: [],
  free: [],
};
const bands = [{ start: 540, end: 600, label: "09:00-10:00" }, { start: 600, end: 660, label: "10:00-11:00" }];

describe("lab timetable download", () => {
  it("lays out days against period times, with free periods", () => {
    const grid = labGrid(row, bands, ["MON"]);
    expect(grid.title).toBe("C-307 Data Lab");
    expect(grid.staff).toBe("Lab In-charge: Ravi");
    expect(grid.headers).toEqual(["Day", "09:00-10:00", "10:00-11:00"]);
    expect(grid.rows[0].cells).toEqual([["IT-A - DBMS <Lab> - A Kumar"], ["Free"]]);
    expect(labWorkbook([grid]).sections[0].rows[0]).toHaveLength(3);
  });

  it("marks a clash and escapes text in the PDF", () => {
    const grid = labGrid({ ...row, entries: [entry("1", "a", "IT-A"), entry("2", "b", "IT-B")] }, bands, ["MON"]);
    expect(grid.rows[0].cells[0]).toContain("(Clash)");
    const html = labPdfHtml(grid);
    expect(html).toContain("DBMS &lt;Lab&gt;");
    expect(html).not.toContain("<Lab>");
  });

  it("finds only the labs that name the person", () => {
    expect(labsStaffedBy([row.lab], "SUPPORTING_STAFF", "s1")).toHaveLength(1);
    expect(labsStaffedBy([row.lab], "FACULTY", "s1")).toHaveLength(0);
    expect(labsStaffedBy([row.lab], "SUPPORTING_STAFF", "s2")).toHaveLength(0);
  });
});
