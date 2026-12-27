import { describe, expect, it } from "vitest";
import { leaveHalves, registerMarks, registerRemarks, type RegisterLeave } from "./register";

const none = { fn: "", an: "" };

describe("registerMarks", () => {
  it("present, late, and Loss of Pay (never A)", () => {
    expect(registerMarks({ status: "PRESENT", checkIn: "08:55", checkOut: "16:30", late: false }, none)).toEqual({ fn: "P", an: "P" });
    expect(registerMarks({ status: "PRESENT", checkIn: "09:20", checkOut: "16:30", late: true }, none)).toEqual({ fn: "L", an: "P" });
    expect(registerMarks({ status: "ABSENT", late: false }, none)).toEqual({ fn: "LOP", an: "LOP" });
  });

  it("a check-in from 1 PM leaves the forenoon blank, a check-out before 1 PM the afternoon", () => {
    expect(registerMarks({ status: "PRESENT", checkIn: "13:10", checkOut: "16:30", late: true }, none)).toEqual({ fn: "", an: "P" });
    expect(registerMarks({ status: "PRESENT", checkIn: "08:50", checkOut: "12:30", late: false }, none)).toEqual({ fn: "P", an: "" });
  });

  it("holidays, on duty and days with nothing recorded", () => {
    expect(registerMarks({ status: "HOLIDAY", late: false }, none)).toEqual({ fn: "H", an: "H" });
    expect(registerMarks({ status: "WEEKEND", late: false }, { fn: "CL", an: "CL" })).toEqual({ fn: "H", an: "H" });
    expect(registerMarks({ status: "ON_DUTY", late: false }, none)).toEqual({ fn: "OD", an: "OD" });
    expect(registerMarks(undefined, none)).toEqual({ fn: "", an: "" });
    expect(registerMarks({ status: "NOT_MARKED", late: false }, none)).toEqual({ fn: "", an: "" });
    // An approved leave on a day still to come (no record yet) is not printed.
    expect(registerMarks(undefined, { fn: "CL", an: "CL" })).toEqual({ fn: "", an: "" });
  });

  it("leave fills the half it covers; the other half reads from attendance", () => {
    expect(registerMarks({ status: "ON_LEAVE", late: false }, { fn: "CL", an: "CL" })).toEqual({ fn: "CL", an: "CL" });
    expect(registerMarks({ status: "ON_LEAVE", late: false }, none)).toEqual({ fn: "LV", an: "LV" });
    expect(registerMarks({ status: "PRESENT", checkIn: "13:05", checkOut: "16:30", late: false }, { fn: "CL", an: "" })).toEqual({ fn: "CL", an: "P" });
    expect(registerMarks({ status: "PRESENT", checkIn: "08:50", checkOut: "12:55", late: false }, { fn: "", an: "SL" })).toEqual({ fn: "P", an: "SL" });
    expect(registerMarks({ status: "ABSENT", late: false }, { fn: "", an: "CL" })).toEqual({ fn: "LOP", an: "CL" });
  });

  it("half day: the half from the times or the leave, else HD", () => {
    expect(registerMarks({ status: "HALF_DAY", checkIn: "13:30", late: false }, none)).toEqual({ fn: "", an: "P" });
    expect(registerMarks({ status: "HALF_DAY", checkIn: "09:00", checkOut: "12:00", late: false }, none)).toEqual({ fn: "P", an: "" });
    expect(registerMarks({ status: "HALF_DAY", late: false }, { fn: "CL", an: "" })).toEqual({ fn: "CL", an: "P" });
    expect(registerMarks({ status: "HALF_DAY", checkIn: "09:00", late: false }, none)).toEqual({ fn: "HD", an: "HD" });
  });
});

describe("leaveHalves", () => {
  const range: RegisterLeave = { code: "CL", fromDate: "2026-12-03", toDate: "2026-12-05", firstDayHalf: "AN", lastDayHalf: "FN" };
  const half: RegisterLeave = { code: "SL", fromDate: "2026-12-10", toDate: "2026-12-10", isHalfDay: true, halfDaySession: "FN" };
  it("splits half-day ends and single half days", () => {
    expect(leaveHalves([range], "2026-12-03")).toEqual({ fn: "", an: "CL" });
    expect(leaveHalves([range], "2026-12-04")).toEqual({ fn: "CL", an: "CL" });
    expect(leaveHalves([range], "2026-12-05")).toEqual({ fn: "CL", an: "" });
    expect(leaveHalves([range, half], "2026-12-10")).toEqual({ fn: "SL", an: "" });
    expect(leaveHalves([range], "2026-12-06")).toEqual({ fn: "", an: "" });
  });
});

describe("registerRemarks", () => {
  it("days per mark, halves as 0.5, late counted in P and listed", () => {
    expect(registerRemarks(["P", "L", "LOP", "CL", "H", ""], ["P", "P", "LOP", "P", "H", ""])).toBe("P 2.5, CL 0.5, LOP 1, Late 1");
    expect(registerRemarks(["H", ""], ["H", ""])).toBe("");
  });
});

describe("pending days (never Absent by default)", () => {
  it("Not Checked In is blank; Not Checked Out keeps the forenoon from the check-in", () => {
    expect(registerMarks({ status: "NOT_CHECKED_IN", late: false }, none)).toEqual({ fn: "", an: "" });
    expect(registerMarks({ status: "NOT_CHECKED_OUT", checkIn: "08:58", late: false }, none)).toEqual({ fn: "P", an: "" });
    expect(registerMarks({ status: "NOT_CHECKED_OUT", checkIn: "09:30", late: true }, none)).toEqual({ fn: "L", an: "" });
    expect(registerMarks({ status: "NOT_CHECKED_OUT", checkIn: "14:00", late: true }, none)).toEqual({ fn: "", an: "" });
  });
  it("never prints A", () => {
    const statuses = ["PRESENT", "HALF_DAY", "ABSENT", "NOT_CHECKED_IN", "NOT_CHECKED_OUT", "ON_LEAVE"];
    for (const status of statuses) for (const checkIn of ["", "09:00", "13:30"]) for (const checkOut of ["", "12:00", "17:00"]) {
      const m = registerMarks({ status, checkIn, checkOut, late: false }, none);
      expect([m.fn, m.an]).not.toContain("A");
    }
  });
  it("counts the waiting days in Remarks", () => {
    expect(registerRemarks(["P", ""], ["P", ""], 1)).toBe("P 1, Waiting 1");
  });
});
