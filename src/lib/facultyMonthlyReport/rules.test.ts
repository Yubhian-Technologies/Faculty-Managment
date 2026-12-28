import { describe, expect, it } from "vitest";
import { monthBounds, REPORT_COLUMNS, tallyClasses, tallyPermissions, totalsRow, hoursText, type FacultyMonthlyRow } from "./rules";

describe("tallyClasses", () => {
  it("counts only submitted sessions and splits the kinds", () => {
    const t = tallyClasses([
      { facultyId: "a", status: "SUBMITTED" },
      { facultyId: "a", status: "DRAFT" },
      { facultyId: "a", status: "SUBMITTED", substituteForFacultyId: "b" },
      { facultyId: "a", status: "SUBMITTED", classAdjustment: { adjustmentId: "x" }, lateMark: { reason: "r" } },
      { facultyId: "b", status: "SUBMITTED", markedOffline: {}, postedBy: "OFFICE" },
    ]).get("a")!;
    expect(t).toMatchObject({ conducted: 3, substitute: 1, adjusted: 1, lateMarked: 1, offline: 0, byOffice: 0 });
  });
});

describe("tallyPermissions", () => {
  it("counts approved short permissions dated in the month, and standing ones touching it", () => {
    const { from, to } = monthBounds(2026, 11);
    expect([from, to]).toEqual(["2026-11-01", "2026-11-30"]);
    const m = tallyPermissions(
      [
        { uid: "a", date: "2026-11-05", status: "APPROVED", minutes: 90 },
        { uid: "a", date: "2026-11-06", status: "PENDING_HOD", minutes: 60 },
        { uid: "a", date: "2026-10-31", status: "APPROVED", minutes: 60 },
        { uid: "a", date: "2026-11-30", status: "APPROVED", minutes: 30 },
      ],
      [
        { uid: "a", from: "2026-10-01", to: "2026-11-01", status: "ACTIVE" },
        { uid: "a", from: "2026-12-01", to: "2026-12-31", status: "ACTIVE" },
        { uid: "a", from: "2026-11-10", to: "2026-11-12", status: "REVOKED" },
      ],
      from, to
    ).get("a");
    expect(m).toEqual({ approved: 2, minutes: 120, standing: 1 });
    expect(hoursText(120)).toBe("2");
    expect(hoursText(90)).toBe("1.5");
  });
});

describe("columns and totals", () => {
  const row = (over: Partial<FacultyMonthlyRow>): FacultyMonthlyRow => ({
    uid: "a", name: "A", department: "CSE", role: "Faculty", workingDays: 26, present: 20, absent: 1, pending: 0, halfDay: 0, onLeave: 2, onDuty: 0, lateArrivals: 1,
    leaveByType: { CL: 2 }, otherLeave: 0, lopDays: 0, leaveTotal: 2,
    permissions: { approved: 1, minutes: 60, standing: 0 }, classes: { conducted: 30, substitute: 2, adjusted: 0, lateMarked: 1, offline: 0, byOffice: 0 }, ...over,
  });
  it("every column reads every row, and totals add the numeric ones", () => {
    const rows = [row({}), row({ uid: "b", name: "B", permissions: { approved: 2, minutes: 90, standing: 1 }, classes: { conducted: 10, substitute: 0, adjusted: 1, lateMarked: 0, offline: 0, byOffice: 0 } })];
    const labelled = Object.fromEntries(REPORT_COLUMNS.map((c, i) => [`${c.group}|${c.label}`, totalsRow(rows)[i]]));
    expect(labelled["Classes|Classes Conducted"]).toBe(40);
    expect(labelled["Permissions|Approved"]).toBe(3);
    expect(labelled["Permissions|Hours"]).toBe(2.5);
    expect(labelled["Leave Taken (Days)|CL"]).toBe(4);
    expect(labelled["|Faculty"]).toBe("Total");
    expect(labelled["|Department"]).toBe("");
  });
});
