import { describe, expect, it } from "vitest";
import { classesAtCheckOut, markRefusal, presenceOf, type DayClass } from "./checkInRule";

const cls = (n: number, start: string, end: string, over: Partial<DayClass> = {}): DayClass => ({
  slotId: `s${n}`, assignmentId: `a${n}`, periodNumber: n, startTime: start, endTime: end, closeTime: "16:30",
  subjectName: `Subject ${n}`, sectionId: "sec", sectionName: "A", department: "CSE", done: false, ...over,
});
const base = { now: "15:00", checkIn: "09:00", leavePart: null, permissions: [], earlySlotIds: new Set<string>(), lateMarkDays: 3 };

describe("presenceOf", () => {
  it("counts a check-in, or Present / Half Day marked by the HOD", () => {
    expect(presenceOf({ checkIn: "09:02" }).present).toBe(true);
    expect(presenceOf({ status: "PRESENT" }).present).toBe(true);
    expect(presenceOf({ status: "HALF_DAY" }).present).toBe(true);
    // A missed check-out closed as Absent still counts - they were on campus.
    expect(presenceOf({ status: "ABSENT", checkIn: "09:00" }).present).toBe(true);
    expect(presenceOf({ status: "ON_LEAVE" }).present).toBe(false);
    expect(presenceOf({ status: "ABSENT" }).present).toBe(false);
    expect(presenceOf(null).present).toBe(false);
  });
});

describe("markRefusal", () => {
  const present = presenceOf({ checkIn: "09:00" });
  const absent = presenceOf(null);
  const ctx = { mode: "LIVE" as const, isToday: true, presence: present, checkInNotNeeded: false, fullLeave: false };

  it("allows a present faculty member", () => {
    expect(markRefusal(ctx)).toBeNull();
  });
  it("asks for check-in first today, also for a class of today marked late", () => {
    expect(markRefusal({ ...ctx, presence: absent })?.code).toBe("CHECK_IN_REQUIRED");
    expect(markRefusal({ ...ctx, presence: absent, mode: "LATE" })?.code).toBe("CHECK_IN_REQUIRED");
    expect(markRefusal({ ...ctx, presence: absent, mode: "OFFLINE" })?.code).toBe("CHECK_IN_REQUIRED");
  });
  it("lets an earlier day be marked late without a check-in, but not live or offline", () => {
    const past = { ...ctx, presence: absent, isToday: false };
    expect(markRefusal({ ...past, mode: "LATE" })).toBeNull();
    expect(markRefusal({ ...past, mode: "OFFLINE" })?.message).toMatch(/had not checked in that day/);
    expect(markRefusal(past)?.message).toMatch(/had not checked in that day/);
  });
  it("still refuses late marking on a whole-day leave", () => {
    expect(markRefusal({ ...ctx, presence: absent, mode: "LATE", isToday: false, fullLeave: true })?.code).toBe("ON_LEAVE");
  });
  it("says leave on a whole-day leave", () => {
    expect(markRefusal({ ...ctx, presence: absent, fullLeave: true })?.code).toBe("ON_LEAVE");
  });
  it("asks nothing on a day the person can't check in (their department's holiday)", () => {
    expect(markRefusal({ ...ctx, presence: absent, checkInNotNeeded: true })).toBeNull();
  });
  it("after check-out: refuses a class that started after it, allows earlier ones", () => {
    const out = presenceOf({ checkIn: "09:00", checkOut: "13:00" });
    expect(markRefusal({ ...ctx, presence: out, period: { startTime: "14:00" } })?.code).toBe("CHECKED_OUT");
    expect(markRefusal({ ...ctx, presence: out, period: { startTime: "13:00" } })?.code).toBe("CHECKED_OUT");
    expect(markRefusal({ ...ctx, presence: out, period: { startTime: "11:00" } })).toBeNull();
    // Offline / late marks are judged on presence alone.
    expect(markRefusal({ ...ctx, presence: out, mode: "OFFLINE", period: { startTime: "14:00" } })).toBeNull();
    expect(markRefusal({ ...ctx, presence: out, mode: "LATE", period: { startTime: "14:00" } })).toBeNull();
  });
});

describe("classesAtCheckOut", () => {
  it("asks for every started, unmarked class; not for submitted or not-started ones", () => {
    const r = classesAtCheckOut([
      cls(1, "09:00", "09:50", { done: true }),
      cls(2, "10:00", "10:50"),
      cls(3, "14:30", "15:20"),
      cls(4, "15:30", "16:20"),
    ], base);
    expect(r.toMark.map((c) => c.periodNumber)).toEqual([2, 3]);
    expect(r.toMark.every((c) => c.via === "LIVE")).toBe(true);
    expect(r.notAsked).toEqual([]);
  });

  it("a class whose posting closed goes to Late Marking, or is not asked when it is off", () => {
    const c = [cls(2, "10:00", "10:50", { closeTime: "12:00" })];
    expect(classesAtCheckOut(c, base).toMark[0].via).toBe("LATE");
    const off = classesAtCheckOut(c, { ...base, lateMarkDays: 0 });
    expect(off.toMark).toEqual([]);
    expect(off.notAsked[0].why).toBe("CLOSED");
  });

  it("keeps a draft in the list", () => {
    expect(classesAtCheckOut([cls(2, "10:00", "10:50", { draft: true })], base).toMark[0].draft).toBe(true);
  });

  it("does not ask for a class that ended before check-in; does ask for one running at check-in", () => {
    const r = classesAtCheckOut([cls(1, "09:00", "09:50"), cls(2, "10:00", "10:50")], { ...base, checkIn: "10:10" });
    expect(r.notAsked.map((c) => [c.periodNumber, c.why])).toEqual([[1, "BEFORE_CHECK_IN"]]);
    expect(r.toMark.map((c) => c.periodNumber)).toEqual([2]);
  });

  it("leaves out half-day leave, a whole-class permission, a closed semester and the early rule's classes", () => {
    const r = classesAtCheckOut([
      cls(1, "09:00", "09:50"),
      cls(5, "13:30", "14:20"),
      cls(6, "14:30", "15:20", { closedReason: "Semester ended" }),
      cls(7, "14:40", "15:30"),
    ], {
      ...base, checkIn: "08:55", leavePart: "FN", permissions: [{ fromTime: "13:30", toTime: "14:30" }], earlySlotIds: new Set(["s7"]),
    });
    expect(r.toMark).toEqual([]);
    expect(r.notAsked.map((c) => c.why)).toEqual(["LEAVE", "PERMISSION", "CLOSED"]);
  });

  it("a permission for part of a class does not excuse it", () => {
    const r = classesAtCheckOut([cls(5, "13:30", "14:20")], { ...base, permissions: [{ fromTime: "14:00", toTime: "15:00" }] });
    expect(r.toMark.map((c) => c.periodNumber)).toEqual([5]);
  });

  it("an allocated lab is open all day", () => {
    const r = classesAtCheckOut([cls(3, "09:00", "11:00", { allocated: true, closeTime: "12:00" })], { ...base, lateMarkDays: 0 });
    expect(r.toMark[0].via).toBe("LIVE");
  });
});
