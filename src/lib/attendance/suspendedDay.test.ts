import { describe, expect, it } from "vitest";
import { noClassReason } from "@/lib/studentAttendance/classDay";
import { fillMissingDays } from "./fillMissingDays";
import { missedDaysOf } from "./checkInReasons";
import { istDateKey } from "./istTime";
import { personDays, type SuspendedDay } from "./suspendedDay";

// 2026-03-02 is a Monday, 2026-03-08 a Sunday.
const days: SuspendedDay[] = [
  { date: "2026-03-02", reason: "College Day", people: { must: "MUST", may: "MAY" }, version: 1 },
  { date: "2026-03-08", reason: "Inspection", people: { must: "MUST" }, version: 1 },
];
const ist = (d: string) => new Date(`${d}T00:00:00+05:30`);
const fill = (uid: string) => Object.fromEntries(
  fillMissingDays([], ist("2026-03-02"), ist("2026-03-09"), ist("2026-01-01"), { collegeId: "c", facultyId: uid, facultyName: "n", department: "d" }, ist("2026-03-20"), undefined, undefined, personDays(days, uid))
    .map((r) => [istDateKey(r.date as unknown as Date), r.status]),
);

describe("class work suspended day", () => {
  it("cancels classes for everyone on that date only", () => {
    const base = { workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"] as const, holidays: [], summerBreaks: [], suspended: [{ dateKey: "2026-03-02", reason: "College Day" }] };
    const reason = (dateISO: string) => noClassReason({ ...base, workingDays: [...base.workingDays], dateISO });
    expect(reason("2026-03-02")).toBe("Class work suspended: College Day");
    expect(reason("2026-03-03")).toBeNull();
  });

  it("Must Come is required even on a Sunday", () => {
    expect(fill("must")).toMatchObject({ "2026-03-02": "NOT_CHECKED_IN", "2026-03-08": "NOT_CHECKED_IN" });
  });

  it("May Come is never followed up", () => {
    expect(fill("may")["2026-03-02"]).toBe("HOLIDAY");
    const record = { id: "x", dateKey: "2026-03-02", date: ist("2026-03-02"), status: "PRESENT", checkIn: "11:00" };
    expect(missedDaysOf([{ ...record, suspendedDay: "MAY" }], "2026-03-05")).toEqual([]);
    expect(missedDaysOf([{ ...record, suspendedDay: "MUST" }], "2026-03-05")).toHaveLength(1);
  });

  it("someone not listed keeps the normal day", () => {
    expect(fill("other")).toMatchObject({ "2026-03-02": "NOT_CHECKED_IN", "2026-03-08": "HOLIDAY" });
  });
});
