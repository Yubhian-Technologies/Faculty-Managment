import { describe, expect, it } from "vitest";
import { pastLeaveDateError } from "./backdate";
import { isReminderDay } from "./dailySweep";
import { isExpiredPending, lastDecisionDay } from "./expiry";
import { approvedExit, needsPermission } from "@/lib/attendance/earlyCheckOut";

describe("back-dated Sick Leave", () => {
  it("allows 3 days back for Sick Leave only", () => {
    expect(pastLeaveDateError("SL", "2026-12-25", "2026-12-25", "2026-12-28")).toBeNull();
    expect(pastLeaveDateError("SL", "2026-12-24", "2026-12-24", "2026-12-28")).toContain("3 days back");
    expect(pastLeaveDateError("CL", "2026-12-27", "2026-12-27", "2026-12-28")).toContain("before today");
  });
  it("gives the approver 3 days from applying", () => {
    const r = { status: "PENDING_HOD" as const, fromDate: "2026-12-25", createdAt: "2026-12-28" };
    expect(lastDecisionDay(r)).toBe("2026-12-31");
    expect(isExpiredPending(r as never, "2026-12-31")).toBe(false);
    expect(isExpiredPending(r as never, "2027-01-01")).toBe(true);
  });
});

describe("reminders", () => {
  it("go the day before and on the last day", () => {
    expect(isReminderDay("2026-12-29", "2026-12-28")).toBe(true);
    expect(isReminderDay("2026-12-29", "2026-12-29")).toBe(true);
    expect(isReminderDay("2026-12-29", "2026-12-27")).toBe(false);
  });
});

describe("check-out before the End Time", () => {
  const p = { fromTime: "14:00", toTime: "16:30" };
  it("needs an approved permission running from now to the End Time", () => {
    expect(approvedExit([p], "14:00", "16:30")).toBe(p);
    expect(approvedExit([p], "13:59", "16:30")).toBeNull();
    expect(approvedExit([{ fromTime: "14:00", toTime: "15:00" }], "14:10", "16:30")).toBeNull();
  });
  it("asks for one unless something already allows leaving", () => {
    expect(needsPermission({ early: true })).toBe(true);
    expect(needsPermission({ early: true, holidayWork: true })).toBe(false);
    expect(needsPermission({ early: false })).toBe(false);
  });
});
