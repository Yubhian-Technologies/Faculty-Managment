import { describe, expect, it } from "vitest";
import { missedDaysOf, reasonsFor, recordDay } from "./checkInReasons";
import { LEGACY_MISSED_CHECKOUT_REMARK } from "./pendingDay";

const rec = (date: string, over: Record<string, unknown> = {}) => ({ id: `u1_${date}`, status: "PRESENT", checkIn: "09:05", ...over });

describe("the days a check-in asks a reason for", () => {
  it("are the correction window's days before today with a check-in and no check-out", () => {
    const days = missedDaysOf([
      rec("2026-10-06"),
      rec("2026-10-05", { status: "NOT_CHECKED_OUT" }),
      rec("2026-10-03", { status: "ABSENT", remarks: LEGACY_MISSED_CHECKOUT_REMARK }),
      rec("2026-10-07"), // today
      rec("2026-09-30"), // last month
      rec("2026-10-02", { checkOut: "17:00" }),
      rec("2026-10-01", { status: "ON_LEAVE" }),
    ], "2026-10-07");
    expect(days.map((d) => d.date)).toEqual(["2026-10-03", "2026-10-05", "2026-10-06"]);
  });
  it("skip a day already decided or sent through the older Forgot Check-Out step", () => {
    expect(missedDaysOf([
      rec("2026-10-05", { status: "NOT_CHECKED_OUT", regularization: { outcome: "PRESENT" } }),
      rec("2026-10-06", { status: "ABSENT", forgotCheckOut: { status: "PENDING" } }),
    ], "2026-10-07")).toEqual([]);
  });
  it("ask nothing after the 25th (corrections closed)", () => {
    expect(missedDaysOf([rec("2026-10-20")], "2026-10-27")).toEqual([]);
  });
  it("read the day from the record id", () => {
    expect(recordDay({ id: "abc_2026-10-05" })).toBe("2026-10-05");
    expect(recordDay({ id: "odd", dateKey: "2026-10-04" })).toBe("2026-10-04");
  });
});

describe("reasons", () => {
  const days = [{ date: "2026-10-05", checkIn: "09:05", recordId: "u1_2026-10-05" }, { date: "2026-10-06", checkIn: "09:05", recordId: "u1_2026-10-06" }];
  it("need one of at least 5 characters for every day", () => {
    const r = reasonsFor(days, { "2026-10-05": "University meeting", "2026-10-06": "ok" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing.map((d) => d.date)).toEqual(["2026-10-06"]);
    expect(reasonsFor(days, { "2026-10-05": " Meeting ", "2026-10-06": "Phone died", extra: "x" })).toEqual({
      ok: true, reasons: { "2026-10-05": "Meeting", "2026-10-06": "Phone died" },
    });
    expect(reasonsFor(days, "nope").ok).toBe(false);
  });
});

describe("holiday work", () => {
  it("a holiday-work day with no check-out is never asked for a reason", () => {
    const today = "2026-12-24";
    const rec = { id: "u_2026-12-20", dateKey: "2026-12-20", status: "PRESENT", checkIn: "10:00", checkOut: null };
    expect(missedDaysOf([rec], today)).toHaveLength(1);
    expect(missedDaysOf([{ ...rec, holidayWork: { reason: "Lab", kind: "SUNDAY", name: "Sunday" } }], today)).toHaveLength(0);
  });
});
