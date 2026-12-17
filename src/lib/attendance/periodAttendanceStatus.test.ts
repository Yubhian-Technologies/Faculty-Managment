import { describe, it, expect } from "vitest";
import { blockEffectiveEndTimes, resolvePeriodCompletionStatus } from "./periodAttendanceStatus";

describe("periodAttendanceStatus", () => {
  it("marks a submitted session on-or-before the scheduled end as ON_TIME", () => {
    const submittedAt = new Date(Date.UTC(2026, 8, 25, 0, 10 * 60, 0)); // 10:00 IST
    const session = {
      status: "SUBMITTED" as const,
      submittedAt: { toDate: () => submittedAt },
      entries: [],
      totalStudents: 0,
      presentCount: 0,
    };
    expect(resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime: "17:00", session })).toBe("ON_TIME");
  });

  it("marks a submitted session after the scheduled end as LATE", () => {
    const submittedAt = new Date(Date.UTC(2026, 8, 25, 0, 18 * 60, 0)); // 18:00 IST
    const session = {
      status: "SUBMITTED" as const,
      submittedAt: { toDate: () => submittedAt },
      entries: [],
      totalStudents: 0,
      presentCount: 0,
    };
    expect(resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime: "17:00", session })).toBe("LATE");
  });

  it("marks a DRAFT with partial marks as IN_PROGRESS", () => {
    const session = {
      status: "DRAFT" as const,
      entries: [
        { studentId: "s1", rollNumber: "1", name: "A", status: "PRESENT" as const },
        { studentId: "s2", rollNumber: "2", name: "B", status: null },
      ],
      totalStudents: 2,
      presentCount: 1,
    };
    expect(resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime: "17:00", session })).toBe("IN_PROGRESS");
  });

  it("marks a DRAFT with no marks as NOT_MARKED on a past date", () => {
    const session = {
      status: "DRAFT" as const,
      entries: [],
      totalStudents: 0,
      presentCount: 0,
    };
    expect(resolvePeriodCompletionStatus({ dateISO: "2025-01-02", endTime: "17:00", session })).toBe("NOT_MARKED");
  });

  it("marks a non-submitted session before the period ends as PENDING", () => {
    // Fixed `now` (10:00 IST, same date) rather than the real wall clock -
    // relying on `new Date()` here made this test start failing the moment
    // real time passed 17:00 IST on 2026-09-25, same as every other case in
    // this file already avoids by injecting its own timestamp.
    const now = new Date(Date.UTC(2026, 8, 25, 0, 10 * 60, 0));
    expect(resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime: "17:00", session: null, now })).toBe("PENDING");
  });

  it("treats a 3-period consecutive lab (periods 5,6,7) as ON_TIME when marked in the last period, and LATE only if marked after period 7 ends", () => {
    const labSlots = [
      { assignmentId: "lab1", sectionId: "sec1", periodNumber: 5, endTime: "14:20" },
      { assignmentId: "lab1", sectionId: "sec1", periodNumber: 6, endTime: "15:10" },
      { assignmentId: "lab1", sectionId: "sec1", periodNumber: 7, endTime: "16:00" },
    ];
    const effectiveEnds = blockEffectiveEndTimes(labSlots);
    expect(effectiveEnds).toEqual(["16:00", "16:00", "16:00"]);

    // Marked during period 7 at 15:40 IST (= 10:10 UTC) -> ALL 3 periods are ON_TIME
    const submittedInP7 = new Date(Date.UTC(2026, 8, 25, 10, 10, 0));
    const sessionP7 = { status: "SUBMITTED" as const, submittedAt: { toDate: () => submittedInP7 }, entries: [] };
    expect(
      effectiveEnds.map((endTime) => resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime, session: sessionP7 }))
    ).toEqual(["ON_TIME", "ON_TIME", "ON_TIME"]);

    // Marked after period 7 ended at 16:15 IST (= 10:45 UTC) -> ALL 3 periods are LATE
    const submittedAfterLab = new Date(Date.UTC(2026, 8, 25, 10, 45, 0));
    const sessionLate = { status: "SUBMITTED" as const, submittedAt: { toDate: () => submittedAfterLab }, entries: [] };
    expect(
      effectiveEnds.map((endTime) => resolvePeriodCompletionStatus({ dateISO: "2026-09-25", endTime, session: sessionLate }))
    ).toEqual(["LATE", "LATE", "LATE"]);
  });
});
