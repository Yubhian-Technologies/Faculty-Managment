import { describe, expect, it } from "vitest";
import type { LabOccupancyEntry } from "@/types";
import type { LabScheduleRow, PeriodBandDto } from "./labsApi";
import { departmentsOf, entriesInBand, freeLabsInBand, freeRightNow, isClashCell, labsForDepartment, nowInIst, tintFor, unplacedEntries, utilisation } from "./labScheduleModel";

const band = (start: number, end: number): PeriodBandDto => ({ start, end, label: `${start}-${end}` });
const BANDS = [band(480, 530), band(530, 580), band(590, 640)]; // 08:00, 08:50, 09:50

const entry = (over: Partial<LabOccupancyEntry>): LabOccupancyEntry => ({
  slotId: "s", day: "MON", periodNumber: 1, time: "", startMinutes: 480, endMinutes: 530, courseId: "c", year: 3, sectionId: "A",
  sectionName: "III CSE-A", department: "AI", subjectName: "DL Lab", facultyName: "F", ...over,
});
const row = (id: string, entries: LabOccupancyEntry[], over: Partial<LabScheduleRow["lab"]> = {}): LabScheduleRow => ({
  lab: { id, name: id, department: "AI", sharedWith: [], staff: [], isActive: true, ...over }, entries, clashes: [], free: [],
});

describe("entriesInBand", () => {
  it("returns the entries overlapping the band on that day, and none on another day", () => {
    const e = entry({ startMinutes: 480, endMinutes: 530 });
    expect(entriesInBand([e], "MON", BANDS[0])).toHaveLength(1);
    expect(entriesInBand([e], "MON", BANDS[1])).toHaveLength(0);
    expect(entriesInBand([e], "TUE", BANDS[0])).toHaveLength(0);
  });

  it("a longer entry from another year's clock still marks every band it overlaps", () => {
    const e = entry({ startMinutes: 500, endMinutes: 600 }); // 08:20-10:00 crosses all three bands
    expect(BANDS.map((b) => entriesInBand([e], "MON", b).length)).toEqual([1, 1, 1]);
  });

  it("an entry with no resolved time is not placed in any band but is reported separately", () => {
    const e = entry({ startMinutes: null, endMinutes: null });
    expect(entriesInBand([e], "MON", BANDS[0])).toHaveLength(0);
    expect(unplacedEntries([e, entry({})])).toHaveLength(1);
  });
});

describe("clash cells and utilisation", () => {
  it("two different sections in one band is a clash; one section with two faculty is not", () => {
    expect(isClashCell([entry({ sectionId: "A" }), entry({ sectionId: "B" })])).toBe(true);
    expect(isClashCell([entry({ sectionId: "A" }), entry({ sectionId: "A", facultyName: "G" })])).toBe(false);
  });

  it("counts booked cells of the week", () => {
    const r = row("l", [entry({}), entry({ day: "TUE" })]);
    expect(utilisation(r, BANDS, ["MON", "TUE"])).toEqual({ booked: 2, total: 6, percent: 33 });
    expect(utilisation(row("e", []), [], ["MON"])).toEqual({ booked: 0, total: 0, percent: 0 });
  });
});

describe("free labs", () => {
  const busy = row("busy", [entry({ startMinutes: 480, endMinutes: 530 })]);
  const free = row("free", []);

  it("lists the labs free in a band", () => {
    expect(freeLabsInBand([busy, free], "MON", BANDS[0]).map((r) => r.lab.id)).toEqual(["free"]);
    expect(freeLabsInBand([busy, free], "MON", BANDS[1]).map((r) => r.lab.id)).toEqual(["busy", "free"]);
  });

  it("free right now excludes a lab in use this minute, and treats the end of a period as free", () => {
    expect(freeRightNow([busy, free], { day: "MON", minutes: 500 }).map((r) => r.lab.id)).toEqual(["free"]);
    expect(freeRightNow([busy, free], { day: "MON", minutes: 530 }).map((r) => r.lab.id)).toEqual(["busy", "free"]);
  });

  it("on Sunday every lab is free", () => {
    expect(freeRightNow([busy, free], { day: null, minutes: 500 })).toHaveLength(2);
  });

  it("reads the day and time in IST whatever the machine's time zone", () => {
    // 2026-12-14 is a Monday. 04:30 UTC = 10:00 IST on Monday; 20:00 UTC Monday = 01:30 IST Tuesday.
    expect(nowInIst(new Date("2026-12-14T04:30:00Z"))).toEqual({ day: "MON", minutes: 600 });
    expect(nowInIst(new Date("2026-12-14T20:00:00Z"))).toEqual({ day: "TUE", minutes: 90 });
    expect(nowInIst(new Date("2026-12-12T20:00:00Z")).day).toBeNull(); // Saturday 20:00 UTC = Sunday 01:30 IST
  });
});

describe("department filter", () => {
  const rows = [row("a", [], { department: "AI" }), row("b", [], { department: "CSE", sharedWith: ["AI"] }), row("c", [], { department: "IT" })];

  it("shows owned and shared-in labs, or everything when no department is chosen", () => {
    expect(labsForDepartment(rows, "AI").map((r) => r.lab.id)).toEqual(["a", "b"]);
    expect(labsForDepartment(rows, "")).toHaveLength(3);
  });

  it("lists every department that appears, once, sorted", () => {
    expect(departmentsOf(rows)).toEqual(["AI", "CSE", "IT"]);
  });

  it("gives a section a stable tint", () => {
    expect(tintFor("sec-1")).toBe(tintFor("sec-1"));
  });
});
