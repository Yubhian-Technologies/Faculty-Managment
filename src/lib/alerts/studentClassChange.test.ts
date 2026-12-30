import { describe, expect, it } from "vitest";
import {
  alertWindowOf, classChangeAlert, classChangeCancelledAlert, clock12, inAlertWindow, shouldTellCancelled, sourcesInForce, timeRange12,
} from "./studentClassChange";
import { buildTimetableColumns } from "@/lib/timetable/gridModel";

// 7 periods: P1 09:00, P2 09:50, short break after P2, P3 10:50, P4 11:40, lunch after P4, P5 13:20, P6 14:10, P7 15:00.
const timing = {
  numberOfPeriods: 7,
  collegeStartTime: "09:00",
  periodDurationMinutes: 50,
  periods: [
    { period: 1, startTime: "09:00", endTime: "09:50" },
    { period: 2, startTime: "09:50", endTime: "10:40" },
    { period: 3, startTime: "10:50", endTime: "11:40" },
    { period: 4, startTime: "11:40", endTime: "12:30" },
    { period: 5, startTime: "13:20", endTime: "14:10" },
    { period: 6, startTime: "14:10", endTime: "15:00" },
    { period: 7, startTime: "15:00", endTime: "15:50" },
  ],
  shortBreaks: [{ afterPeriod: 2, durationMinutes: 10 }],
  lunchBreak: { afterPeriod: 4, durationMinutes: 50 },
} as unknown as Parameters<typeof buildTimetableColumns>[0];
const cols = buildTimetableColumns(timing);
const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

describe("when the students are told", () => {
  it("at the start of the period before, a short break in between or not", () => {
    expect(alertWindowOf(cols, 4)).toEqual({ from: m("10:50"), start: m("11:40"), until: m("11:45") });
    expect(alertWindowOf(cols, 3)).toEqual({ from: m("09:50"), start: m("10:50"), until: m("10:55") });
  });
  it("15 minutes before Period 1 and the first period after lunch", () => {
    expect(alertWindowOf(cols, 1)?.from).toBe(m("08:45"));
    expect(alertWindowOf(cols, 5)?.from).toBe(m("13:05"));
  });
  it("a run inside the window tells; before it or after the class began does not", () => {
    const w = alertWindowOf(cols, 6);
    expect(inAlertWindow(w, m("13:15"))).toBe(false);
    expect(inAlertWindow(w, m("13:20"))).toBe(true);
    expect(inAlertWindow(w, m("14:15"))).toBe(true);
    expect(inAlertWindow(w, m("14:16"))).toBe(false);
    expect(alertWindowOf(cols, 9)).toBeNull();
  });
});

describe("message texts", () => {
  const base = {
    periodNumber: 4,
    originalSubject: "Computational Thinking and Problem Solving with Python",
    originalFaculty: "P ROHIT",
    subject: "Linear Algebra and Calculus",
    faculty: "Dr. MADHURI SUNKAVILLI",
  };

  it("12-hour times", () => {
    expect(clock12("14:10")).toBe("02:10 PM");
    expect(clock12("09:00")).toBe("09:00 AM");
    expect(clock12("12:30")).toBe("12:30 PM");
    expect(timeRange12("14:10", "15:00")).toBe("02:10 PM – 03:00 PM");
  });

  it("Adjust", () => {
    expect(classChangeAlert(base, false)).toEqual({
      title: "Class Change: Period 4",
      message: "Linear Algebra and Calculus (Dr. MADHURI SUNKAVILLI) will be conducted instead of Computational Thinking and Problem Solving with Python (P ROHIT).",
    });
  });

  it("Swap: the earlier period says where the class went; the later one is a plain change", () => {
    expect(classChangeAlert({ ...base, movedTo: { periodNumber: 6, startTime: "14:10", endTime: "15:00" } }, false).message).toBe(
      "Linear Algebra and Calculus (Dr. MADHURI SUNKAVILLI) will be conducted instead of Computational Thinking and Problem Solving with Python (P ROHIT). The latter class is moved to Period 6 (02:10 PM – 03:00 PM).",
    );
    expect(classChangeAlert({
      periodNumber: 6, subject: base.originalSubject, faculty: base.originalFaculty, originalSubject: base.subject, originalFaculty: base.faculty,
    }, false)).toEqual({
      title: "Class Change: Period 6",
      message: "Computational Thinking and Problem Solving with Python (P ROHIT) will be conducted instead of Linear Algebra and Calculus (Dr. MADHURI SUNKAVILLI).",
    });
  });

  it("Substitute with another subject", () => {
    expect(classChangeAlert({ ...base, subject: "English for Technical Communication", faculty: "PULAVARTHI SUSHMA" }, false)).toEqual({
      title: "Class Change: Period 4",
      message: "English for Technical Communication (PULAVARTHI SUSHMA) will be conducted instead of Computational Thinking and Problem Solving with Python (P ROHIT).",
    });
  });

  it("Substitute with the same subject", () => {
    expect(classChangeAlert({ ...base, subject: base.originalSubject, faculty: "PULAVARTHI SUSHMA" }, true)).toEqual({
      title: "Substitute Faculty: Period 4",
      message: "Computational Thinking and Problem Solving with Python will be handled by PULAVARTHI SUSHMA instead of P ROHIT.",
    });
  });

  it("Change cancelled", () => {
    expect(classChangeCancelledAlert(base)).toEqual({
      title: "Class Change Cancelled: Period 4",
      message: "The class change has been cancelled. Computational Thinking and Problem Solving with Python (P ROHIT) will be conducted as per the original timetable.",
    });
  });
});

describe("cancellation", () => {
  it("a change is in force while every source is", () => {
    expect(sourcesInForce({ adjustmentId: "a1" }, { adjustmentIds: new Set(["a1"]) })).toBe(true);
    expect(sourcesInForce({ adjustmentId: "a1" }, { adjustmentIds: new Set() })).toBe(false);
    expect(sourcesInForce({ substituteFacultyId: "f2" }, { adjustmentIds: new Set(), substituteFacultyId: "f2" })).toBe(true);
    expect(sourcesInForce({ substituteFacultyId: "f2" }, { adjustmentIds: new Set(), substituteFacultyId: "f3" })).toBe(false);
    expect(sourcesInForce({ adjustmentId: "a1", substituteFacultyId: "f2" }, { adjustmentIds: new Set(["a1"]), substituteFacultyId: null })).toBe(false);
    expect(sourcesInForce({}, { adjustmentIds: new Set(["a1"]) })).toBe(false);
  });
  it("told only before the class starts, and not when another change takes the period", () => {
    const at = { inForce: false, otherChangeNow: false, start: m("11:40") };
    expect(shouldTellCancelled({ ...at, nowMin: m("11:15") })).toBe(true);
    expect(shouldTellCancelled({ ...at, nowMin: m("11:40") })).toBe(false);
    expect(shouldTellCancelled({ ...at, otherChangeNow: true, nowMin: m("11:15") })).toBe(false);
    expect(shouldTellCancelled({ ...at, inForce: true, nowMin: m("11:15") })).toBe(false);
    expect(shouldTellCancelled({ ...at, cancelled: true, nowMin: m("11:15") })).toBe(false);
  });
});
