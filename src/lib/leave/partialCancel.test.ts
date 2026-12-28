import { describe, expect, it } from "vitest";
import { lastTakenDate, shortenLeave } from "./partialCancel";

// 02/11/2026 is a Monday; 10 working days run to Thursday 12/11 (Sunday 08/11 off).
const leave = { fromDate: "2026-11-02", toDate: "2026-11-12", totalDays: 10 };

describe("lastTakenDate", () => {
  it("is null before the leave starts, and on the first morning", () => {
    expect(lastTakenDate(leave, "2026-11-01", "18:00")).toBeNull();
    expect(lastTakenDate(leave, "2026-11-02", "09:00")).toBeNull();
  });
  it("counts today from 1 PM", () => {
    expect(lastTakenDate(leave, "2026-11-11", "12:59")).toBe("2026-11-10");
    expect(lastTakenDate(leave, "2026-11-11", "13:00")).toBe("2026-11-11");
  });
});

describe("shortenLeave", () => {
  it("gives back only the days not taken", () => {
    expect(shortenLeave(leave, "2026-11-10", new Set())).toMatchObject({ toISO: "2026-11-10", totalDays: 8, releaseDays: 2, lopDays: 0 });
  });
  it("takes Loss of Pay days back first", () => {
    expect(shortenLeave({ ...leave, lopDays: 4 }, "2026-11-10", new Set())).toMatchObject({ totalDays: 8, lopDays: 2, releaseDays: 0 });
  });
  it("cancels whole when nothing was taken, and gives nothing back when all was", () => {
    expect(shortenLeave(leave, null, new Set())).toBe("NONE");
    expect(shortenLeave(leave, "2026-11-12", new Set())).toBe("ALL");
  });
  it("keeps an afternoon start as a half day", () => {
    expect(shortenLeave({ ...leave, totalDays: 9.5, firstDayHalf: "AN" }, "2026-11-02", new Set()))
      .toMatchObject({ totalDays: 0.5, isHalfDay: true, halfDaySession: "AN" });
  });
});
