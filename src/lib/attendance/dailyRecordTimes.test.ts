import { describe, expect, it } from "vitest";
import { dailyTimes } from "./dailyRecordTimes";

describe("daily record times", () => {
  it("holiday / weekend: no times", () => {
    expect(dailyTimes({ status: "HOLIDAY", checkIn: "09:00" }, true)).toEqual({ checkIn: "-", checkOut: "-", missedCheckOut: false });
    expect(dailyTimes({ status: "WEEKEND" }, true).missedCheckOut).toBe(false);
  });

  it("checked in, never out: flagged on a past day only", () => {
    expect(dailyTimes({ status: "PRESENT", checkIn: "09:02" }, true)).toEqual({ checkIn: "09:02", checkOut: "-", missedCheckOut: true });
    expect(dailyTimes({ status: "PRESENT", checkIn: "09:02" }, false).missedCheckOut).toBe(false);
    expect(dailyTimes({ status: "PRESENT", checkIn: "09:02", checkOut: "16:30" }, true).missedCheckOut).toBe(false);
    expect(dailyTimes({ status: "ABSENT" }, true).missedCheckOut).toBe(false);
  });
});
