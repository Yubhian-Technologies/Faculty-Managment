import { describe, expect, it } from "vitest";
import { dayForDepartment } from "./hodDayReport";
import type { ClassCell } from "./hodDashboard";

const cell = (status: ClassCell["status"]): ClassCell => ({ status, covered: false, subject: "S", faculty: "F", start: "09:00", end: "09:50" });
const day = {
  date: "2026-12-01",
  classes: {
    periods: [1, 2],
    sections: [{ id: "a", label: "I-CSE-A", department: "CSE" }, { id: "b", label: "I-ECE-A", department: "ECE" }],
    cells: { "a|1": cell("POSTED"), "a|2": cell("OVERDUE"), "b|1": cell("POSTED") },
    due: 3, posted: 2, running: 0, total: 3,
    overdue: [{ section: "I-CSE-A", sectionDepartment: "CSE" }],
  },
  students: {
    pct: 80, absentAllDay: 3,
    sections: [{ label: "I-CSE-A", department: "CSE", counted: 100, present: 90, absentAllDay: 1 }, { label: "I-ECE-A", department: "ECE", counted: 100, present: 70, absentAllDay: 2 }],
    absentees: [{ section: "I-CSE-A", department: "CSE" }, { section: "I-ECE-A", department: "ECE" }, { section: "I-ECE-A", department: "ECE" }],
    onDuty: [{ section: "I-ECE-A" }],
  },
  onLeave: [{ department: "CSE", name: "X" }, { department: "BASIC SCIENCE", name: "Y" }],
  adjustments: [{ departments: ["CSE"] }, { departments: ["ECE"] }],
  permissions: [{ department: "ECE" }],
};

describe("dayForDepartment", () => {
  it("keeps the whole day when no department is picked", () => {
    expect(dayForDepartment(day, "")).toBe(day);
  });

  it("narrows sections, cells, students and faculty to one department and re-adds the counts", () => {
    const d = dayForDepartment(day, "CSE");
    expect(d.classes.sections.map((s) => s.id)).toEqual(["a"]);
    expect(Object.keys(d.classes.cells).sort()).toEqual(["a|1", "a|2"]);
    expect([d.classes.due, d.classes.posted, d.classes.total]).toEqual([2, 1, 2]);
    expect(d.classes.overdue).toHaveLength(1);
    expect(d.students.pct).toBe(90);
    expect(d.students.absentAllDay).toBe(1);
    expect(d.students.absentees).toHaveLength(1);
    expect(d.students.onDuty).toHaveLength(0);
    expect(d.onLeave.map((l) => l.name)).toEqual(["X"]);
    expect(d.adjustments).toHaveLength(1);
    expect(d.permissions).toHaveLength(0);
  });
});
