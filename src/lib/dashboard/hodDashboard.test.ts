import { describe, expect, it } from "vitest";
import { cellFacultyLabel, cellPartLabel, cellPosters, classStatus, dailyTrend, mergeCell, passRate, sectionAttendanceToday, semesterLabel, studentsOnPermissionAllDay, yearRoman, type ClassCell } from "./hodDashboard";

describe("semester label", () => {
  it("parity from the number, dates without the year", () => {
    expect(semesterLabel({ number: 1, from: "2026-06-16", to: "2026-10-30" })).toBe("Odd Sem 16 Jun to 30 Oct");
    expect(semesterLabel({ number: 4, from: "2026-12-01", to: "2027-04-09" })).toBe("Even Sem 1 Dec to 9 Apr");
    expect(semesterLabel(null)).toBeNull();
  });
});

const cell = (status: ClassCell["status"], covered = false): ClassCell => ({ status, covered, subject: "DS", faculty: "X", start: "09:00", end: "09:50" });

describe("class status today", () => {
  it("posted wins; otherwise running, overdue after its end, or later", () => {
    expect(classStatus(true, "09:00", "09:50", "08:00")).toBe("POSTED");
    expect(classStatus(false, "09:00", "09:50", "08:59")).toBe("UPCOMING");
    expect(classStatus(false, "09:00", "09:50", "09:00")).toBe("NOW");
    expect(classStatus(false, "09:00", "09:50", "09:50")).toBe("OVERDUE");
  });

  it("two slots in one section + period: the one further along stands, a cover is kept", () => {
    expect(mergeCell(undefined, cell("NOW")).status).toBe("NOW");
    expect(mergeCell(cell("OVERDUE"), cell("POSTED")).status).toBe("POSTED");
    expect(mergeCell(cell("POSTED"), cell("OVERDUE", true))).toMatchObject({ status: "POSTED", covered: true });
  });
});

describe("student attendance today", () => {
  const s = (sectionId: string, marks: [string, string | null][]) => ({ sectionId, date: "2026-11-19", entries: marks.map(([studentId, status]) => ({ studentId, status })) });

  it("per section: present / counted, on duty counted as present, absent all day", () => {
    const rows = sectionAttendanceToday([
      s("A", [["a", "PRESENT"], ["b", "ABSENT"], ["c", "ON_DUTY"]]),
      s("A", [["a", "PRESENT"], ["b", "ABSENT"], ["c", "PRESENT"]]),
      s("B", [["x", "PRESENT"]]),
    ]);
    const a = rows.find((r) => r.sectionId === "A")!;
    expect(a).toMatchObject({ counted: 6, present: 4, pct: 66.7, absentAllDay: 1, students: 3 });
    expect(rows.find((r) => r.sectionId === "B")!.pct).toBe(100);
  });

  it("trend: last N class days up to today, oldest first", () => {
    const t = dailyTrend([
      { ...s("A", [["a", "PRESENT"], ["b", "ABSENT"]]), date: "2026-11-17" },
      { ...s("A", [["a", "PRESENT"], ["b", "PRESENT"]]), date: "2026-11-18" },
      { ...s("A", [["a", "ABSENT"]]), date: "2026-11-20" },
      { ...s("A", [["a", "ON_DUTY"]]), date: "2026-11-16" },
    ], 14, "2026-11-19");
    expect(t).toEqual([{ date: "2026-11-16", pct: 100 }, { date: "2026-11-17", pct: 50 }, { date: "2026-11-18", pct: 100 }]);
    expect(dailyTrend([{ ...s("A", [["a", "PRESENT"]]), date: "2026-11-01" }, { ...s("A", [["a", "PRESENT"]]), date: "2026-11-02" }], 1, "2026-11-30")).toEqual([{ date: "2026-11-02", pct: 100 }]);
  });
});

describe("students on approved permission all day", () => {
  const e = (studentId: string, status: string) => ({ studentId, name: studentId.toUpperCase(), rollNumber: `R-${studentId}`, status });
  const ses = (periodNumber: number, ...entries: ReturnType<typeof e>[]) => ({ sectionId: "A", periodNumber, entries });
  const label = (id: string) => `Sec ${id}`;

  it("lists only students whose every class that day is On Duty, with their periods", () => {
    const list = studentsOnPermissionAllDay([
      ses(3, e("a", "ON_DUTY"), e("b", "ON_DUTY"), e("c", "PRESENT")),
      ses(1, e("a", "ON_DUTY"), e("b", "ABSENT"), e("c", "PRESENT")),
    ], label);
    expect(list).toEqual([{ name: "A", rollNumber: "R-a", section: "Sec A", periods: [1, 3] }]);
  });

  it("a student on permission for only some classes is judged on the rest, so is not listed", () => {
    expect(studentsOnPermissionAllDay([ses(1, e("b", "ON_DUTY")), ses(2, e("b", "ABSENT"))], label)).toEqual([]);
    expect(studentsOnPermissionAllDay([ses(1, e("b", "ON_DUTY")), ses(2, e("b", "PRESENT"))], label)).toEqual([]);
  });

  it("is never counted absent all day, and nobody on permission means an empty list", () => {
    const sessions = [ses(1, e("a", "ON_DUTY"), e("x", "ABSENT")), ses(2, e("a", "ON_DUTY"), e("x", "ABSENT"))];
    expect(studentsOnPermissionAllDay(sessions, label).map((s) => s.rollNumber)).toEqual(["R-a"]);
    expect(sectionAttendanceToday(sessions.map((x) => ({ sectionId: "A", date: "2026-11-19", entries: x.entries }))).find((r) => r.sectionId === "A")!.absentAllDay).toBe(1);
    expect(studentsOnPermissionAllDay([ses(1, e("x", "PRESENT"))], label)).toEqual([]);
  });
});

describe("results and labels", () => {
  it("pass rate = passed every subject, students without subjects left out", () => {
    expect(passRate([
      { subjects: [{ isPass: true }, { isPass: true }] },
      { subjects: [{ isPass: true }, { isPass: false }] },
      { subjects: [] },
    ])).toEqual({ students: 2, passed: 1, pct: 50 });
    expect(passRate([]).pct).toBeNull();
  });

  it("year in Roman numerals", () => {
    expect(yearRoman(3)).toBe("III");
    expect(yearRoman(9)).toBe("9");
  });
});

describe("a period several faculty teach (shared lab)", () => {
  const cell = (faculty: string, status: "POSTED" | "OVERDUE" = "OVERDUE") => ({ status, covered: false, subject: "IT and Electronics Workshop", faculty, start: "10:00", end: "11:00" });
  it("keeps every teacher and shows them all until it is posted", () => {
    let c = mergeCell(undefined, cell("Reddy"));
    c = mergeCell(c, cell("Rishi"));
    c = mergeCell(c, cell("Prasad"));
    expect(c.faculty).toBe("Reddy");
    expect(c.sharedWith).toEqual(["Rishi", "Prasad"]);
    expect(cellFacultyLabel(c)).toBe("Reddy, Rishi, Prasad");
  });
  it("a posted period shows only who marked it", () => {
    expect(cellFacultyLabel({ ...cell("Rishi", "POSTED"), sharedWith: ["Reddy", "Prasad"] })).toBe("Rishi");
  });
});

describe("split lab batches in one cell", () => {
  const part = (subject: string, faculty: string, batch: string, present: number, total: number) => ({ subject, faculty, batch, present, total, absent: [] });
  const cell = { status: "POSTED" as const, faculty: "B", parts: [part("Physics Lab", "A", "Batch 1", 31, 33), part("English Lab", "B", "Batch 2", 32, 33)] };
  it("names every marker, each with their own lab", () => {
    expect(cellFacultyLabel(cell)).toBe("A, B");
    expect(cellPosters(cell)).toEqual(["A", "B"]);
    expect(cellPartLabel(cell.parts[0])).toBe("Physics Lab (Batch 1) · A - 31/33");
  });
  it("a single list stays the one who marked it", () => {
    expect(cellPosters({ faculty: "A" })).toEqual(["A"]);
    expect(cellFacultyLabel({ status: "POSTED", faculty: "A", sharedWith: ["B"] })).toBe("A");
  });
});
