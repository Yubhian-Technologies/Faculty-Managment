import { describe, expect, it } from "vitest";
import { markOf, monthDates, shiftTrends } from "./shiftTrends";
import type { OfficeUnitConfig } from "./config";

const shift = (id: string) => ({ id, name: id, startTime: "09:00", endTime: "17:00", graceMinutes: 5 });
// asha is on "m" every day but Saturday (evening); ravi is never on it. 02/01/2027 is a Saturday.
const config: OfficeUnitConfig = { shifts: [shift("m"), shift("e")], shiftOf: { asha: "m", ravi: "e" }, weekShiftOf: { asha: { "6": "e" } } };
const members = [{ uid: "asha", name: "Asha", designation: "" }, { uid: "ravi", name: "Ravi", designation: "" }];

describe("shiftTrends", () => {
  it("stops at today", () => {
    expect(monthDates("2027-01", "2027-01-03")).toEqual(["2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(monthDates("2027-02", "2027-03-10")).toHaveLength(28);
  });

  it("reads each day's mark", () => {
    expect(markOf({ date: "d", status: "PRESENT" })).toBe("onTime");
    expect(markOf({ date: "d", status: "PRESENT", late: true })).toBe("late");
    expect(markOf({ date: "d", status: "NOT_CHECKED_IN" })).toBe("missed");
    expect(markOf(undefined)).toBe("none");
  });

  it("counts only the days a person is on the shift, and no holidays", () => {
    const records = new Map([["asha", [
      { date: "2027-01-01", status: "PRESENT", late: true, checkIn: "09:20" },
      { date: "2027-01-02", status: "PRESENT" }, // Saturday: on the other shift
      { date: "2027-01-03", status: "HOLIDAY" },
      { date: "2027-01-04", status: "PRESENT" },
    ]]]);
    const out = shiftTrends({ shiftId: "m", config, month: "2027-01", today: "2027-01-05", members, records });
    const asha = out.people[0];
    expect(asha.days.map((d) => [d.date.slice(8), d.mark])).toEqual([["01", "late"], ["03", "holiday"], ["04", "onTime"], ["05", "none"]]);
    expect(asha.counts).toMatchObject({ onTime: 1, late: 1, absent: 0 });
    expect(out.people[1].days).toEqual([]);
    expect(out.onTimeRate).toBe(50);
    expect(out.days.map((d) => d.expected)).toEqual([1, 0, 0, 1, 1]);
  });

  it("has no rate before anyone arrives", () => {
    expect(shiftTrends({ shiftId: "m", config, month: "2027-01", today: "2027-01-01", members, records: new Map() }).onTimeRate).toBeNull();
  });
});
