import { describe, expect, it } from "vitest";
import { GatePassError } from "./errors";
import {
  canWithdraw, capacityOf, checkEligibility, checkPeriods, checkRemark, formatPassNumber, gatePassActionSchema, gatePassInputSchema, hasStarted, holdsDayLock,
  isExpired, isValidNow, lockedPeriodsAfter, nextStatus, parseOrThrow,
} from "./rules";
import type { GatePassAction, GatePassPeriod, GatePassStatus } from "./types";

// 2026-12-07 at the given IST wall-clock time.
const ist = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h, m) - 330 * 60_000);
const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return e instanceof GatePassError ? e.code : "OTHER"; } };

describe("input", () => {
  it("trims the reason and checks its length and the periods", () => {
    expect(parseOrThrow(gatePassInputSchema, { reason: "  Family emergency  ", periods: [3, 4] }).reason).toBe("Family emergency");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "ab", periods: [3] }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "x".repeat(301), periods: [3] }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", periods: [] }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason" }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", periods: [0] }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", periods: [2.5] }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", fromTime: "10:30", toTime: "13:00" }))).toBe("INVALID"); // the old time form is gone
  });
  it("accepts only the four actions", () => {
    expect(parseOrThrow(gatePassActionSchema, { action: "APPROVE" }).action).toBe("APPROVE");
    expect(code(() => parseOrThrow(gatePassActionSchema, { action: "DELETE" }))).toBe("INVALID");
  });
});

describe("eligibility", () => {
  it("is for Regular students whose record says Hosteller = No; not recorded is not a No", () => {
    expect(code(() => checkEligibility({ status: "REGULAR" }))).toBe("NOT_ELIGIBLE");
    expect(code(() => checkEligibility({ status: "REGULAR", hosteller: false }))).toBeNull();
    expect(code(() => checkEligibility({ status: "REGULAR", hosteller: true }))).toBe("NOT_ELIGIBLE");
    for (const status of ["DETAINED", "DISCONTINUED", "GRADUATED"]) expect(code(() => checkEligibility({ status, hosteller: false }))).toBe("NOT_ELIGIBLE");
  });
});

// Eight periods: 09:00 09:50 10:40 11:30 | break | 13:00 13:50 14:40 15:30 (50 minutes each).
const TIMINGS: GatePassPeriod[] = [
  { period: 1, startTime: "09:00", endTime: "09:50" }, { period: 2, startTime: "09:50", endTime: "10:40" },
  { period: 3, startTime: "10:40", endTime: "11:30" }, { period: 4, startTime: "11:30", endTime: "12:20" },
  { period: 5, startTime: "13:00", endTime: "13:50" }, { period: 6, startTime: "13:50", endTime: "14:40" },
  { period: 7, startTime: "14:40", endTime: "15:30" }, { period: 8, startTime: "15:30", endTime: "16:20" },
];

describe("period pick (now = 10:30 IST, so periods 1-2 have started)", () => {
  const now = ist(10, 30);
  it("returns the picked periods with their clock ranges, in order, whatever order they were sent", () => {
    expect(checkPeriods([4, 3], TIMINGS, now)).toEqual([TIMINGS[2], TIMINGS[3]]);
    expect(checkPeriods([3, 3, 4], TIMINGS, now)).toEqual([TIMINGS[2], TIMINGS[3]]); // a repeat is ignored
  });
  it("accepts the period that starts next, even across the break (numbers are consecutive)", () => {
    expect(checkPeriods([4, 5], TIMINGS, now).map((p) => p.period)).toEqual([4, 5]);
  });
  it("refuses a period with a gap, an unknown period, and nothing", () => {
    expect(code(() => checkPeriods([3, 5], TIMINGS, now))).toBe("INVALID");
    expect(code(() => checkPeriods([3, 9], TIMINGS, now))).toBe("INVALID");
    expect(code(() => checkPeriods([9], TIMINGS, now))).toBe("INVALID");
    expect(code(() => checkPeriods([], TIMINGS, now))).toBe("INVALID");
  });
  it("refuses a first period that has started, to the minute", () => {
    expect(code(() => checkPeriods([2, 3], TIMINGS, now))).toBe("INVALID"); // started 09:50
    expect(code(() => checkPeriods([3], TIMINGS, ist(10, 40)))).toBe("INVALID"); // starts this very minute
    expect(code(() => checkPeriods([3], TIMINGS, ist(10, 39)))).toBeNull();
    expect(code(() => checkPeriods([3], TIMINGS, ist(16, 30)))).toBe("INVALID"); // after everything
  });
  it("lets a later period be picked while an earlier one has already started elsewhere in the day", () => {
    expect(code(() => checkPeriods([5, 6, 7, 8], TIMINGS, now))).toBeNull();
  });
});

describe("started, withdraw and lock", () => {
  const periods = [TIMINGS[2], TIMINGS[3], TIMINGS[4]]; // P3 10:40, P4 11:30, P5 13:00
  const pass = { status: "APPROVED" as GatePassStatus, passDate: "2026-12-07", fromTime: "10:40", toTime: "13:50", periods };
  it("has started from the first period's start minute", () => {
    expect(hasStarted(pass, ist(10, 39))).toBe(false);
    expect(hasStarted(pass, ist(10, 40))).toBe(true);
    expect(hasStarted({ ...pass, passDate: "2026-12-06" }, ist(8, 0))).toBe(true);
    expect(hasStarted({ ...pass, passDate: "2026-12-08" }, ist(23, 0))).toBe(false);
  });
  it("lets a waiting request or an approved pass be withdrawn until it is over (even part-way through)", () => {
    expect(canWithdraw({ ...pass, status: "PENDING" }, ist(10, 39))).toBe(true);
    expect(canWithdraw({ ...pass, status: "PENDING" }, ist(10, 40))).toBe(false); // expired: nothing left to withdraw
    expect(canWithdraw(pass, ist(10, 39))).toBe(true);
    expect(canWithdraw(pass, ist(10, 40))).toBe(true); // the first period has started: still withdrawable
    expect(canWithdraw(pass, ist(13, 50))).toBe(true);
    expect(canWithdraw(pass, ist(13, 51))).toBe(false); // over
    for (const status of ["REJECTED", "CANCELLED", "REVOKED"] as GatePassStatus[]) expect(canWithdraw({ ...pass, status }, ist(9, 0))).toBe(false);
  });
  it("keeps the old rule for a time-only pass (withdrawable until it expires)", () => {
    const old = { status: "APPROVED" as GatePassStatus, passDate: "2026-12-07", fromTime: "10:30", toTime: "12:00" };
    expect(canWithdraw(old, ist(11, 0))).toBe(true);
    expect(canWithdraw(old, ist(12, 1))).toBe(false);
  });
  it("treats a waiting period pass as expired once its first period starts - and an approved one only after its last ends", () => {
    const pending = { ...pass, status: "PENDING" as GatePassStatus };
    expect(isExpired(pending, ist(10, 39))).toBe(false);
    expect(isExpired(pending, ist(10, 40))).toBe(true);
    expect(isExpired(pass, ist(10, 40))).toBe(false);
    expect(isExpired(pass, ist(13, 51))).toBe(true);
    expect(isExpired({ ...pending, periods: undefined, fromTime: "10:40" }, ist(11, 0))).toBe(false); // a time-only pending pass is judged by its end only
  });
  it("locks every period on approve", () => {
    expect(lockedPeriodsAfter({ ...pass, status: "PENDING" }, "APPROVE", ist(10, 0))).toEqual([3, 4, 5]);
  });
  it("releases every period on a withdrawal before the first starts", () => {
    expect(lockedPeriodsAfter(pass, "CANCEL", ist(10, 39))).toEqual([]);
    expect(lockedPeriodsAfter(pass, "REVOKE", ist(10, 39))).toEqual([]);
  });
  it("keeps the periods that have started locked, and releases the rest, when a pass is withdrawn or revoked part-way", () => {
    expect(lockedPeriodsAfter(pass, "CANCEL", ist(11, 45))).toEqual([3, 4]); // the student withdraws, the same
    expect(lockedPeriodsAfter(pass, "REVOKE", ist(11, 45))).toEqual([3, 4]);
    expect(lockedPeriodsAfter(pass, "REVOKE", ist(13, 10))).toEqual([3, 4, 5]);
    expect(lockedPeriodsAfter({ ...pass, passDate: "2026-12-06" }, "REVOKE", ist(8, 0))).toEqual([3, 4, 5]);
  });
  it("works the same for a pass of any length: only periods that have already started stay locked", () => {
    // [pass periods, moment of the withdrawal / revoke, periods that stay locked]
    const cases: [number[], [number, number], number[]][] = [
      [[3, 4, 5], [10, 45], [3]], // 3 periods, withdrawn during period 1 of the pass: only period 1 stays Absent
      [[3, 4, 5], [11, 30], [3, 4]], // the minute the 2nd period starts
      [[3, 4, 5], [12, 30], [3, 4]], // in the break after the 2nd period
      [[3, 4, 5], [13, 0], [3, 4, 5]], // the minute the last period starts: nothing left to release
      [[3, 4], [10, 41], [3]], // 2 periods, during the first
      [[3], [10, 41], [3]], // a single period that has started stays locked
      [[3], [10, 39], []], // a single period not yet started is released
      [[1, 2, 3, 4, 5, 6], [10, 0], [1, 2]], // 6 periods, during period 2
      [[1, 2, 3, 4, 5, 6, 7, 8], [9, 5], [1]], // the whole day, during period 1
    ];
    for (const [nums, [h, m], expected] of cases) {
      const periods = nums.map((n) => TIMINGS[n - 1]);
      for (const action of ["CANCEL", "REVOKE"] as const) {
        expect(lockedPeriodsAfter({ status: "APPROVED", passDate: "2026-12-07", periods }, action, ist(h, m)), `${nums.join(",")} ${action} at ${h}:${m}`).toEqual(expected);
      }
    }
  });
  it("leaves attendance alone for a reject, a pending cancel and a time-only pass", () => {
    expect(lockedPeriodsAfter({ ...pass, status: "PENDING" }, "REJECT", ist(10, 0))).toBeUndefined();
    expect(lockedPeriodsAfter({ ...pass, status: "PENDING" }, "CANCEL", ist(10, 0))).toBeUndefined();
    expect(lockedPeriodsAfter({ status: "APPROVED", passDate: "2026-12-07" }, "APPROVE", ist(10, 0))).toBeUndefined();
    expect(lockedPeriodsAfter({ status: "APPROVED", passDate: "2026-12-07" }, "REVOKE", ist(10, 0))).toBeUndefined();
  });
});

describe("expiry and validity", () => {
  const pass = { status: "APPROVED" as GatePassStatus, passDate: "2026-12-07", fromTime: "10:30", toTime: "12:00" };
  it("is valid from the start minute to the end minute inclusive", () => {
    expect(isValidNow(pass, ist(10, 29))).toBe(false);
    expect(isValidNow(pass, ist(10, 30))).toBe(true);
    expect(isValidNow(pass, ist(12, 0))).toBe(true);
    expect(isValidNow(pass, ist(12, 1))).toBe(false);
  });
  it("is expired the minute after the end, and on any later day", () => {
    expect(isExpired(pass, ist(12, 0))).toBe(false);
    expect(isExpired(pass, ist(12, 1))).toBe(true);
    expect(isExpired({ ...pass, passDate: "2026-12-06" }, ist(8, 0))).toBe(true);
  });
  it("is never valid unless APPROVED, or on another day", () => {
    for (const status of ["PENDING", "REJECTED", "CANCELLED", "REVOKED"] as GatePassStatus[]) expect(isValidNow({ ...pass, status }, ist(11, 0))).toBe(false);
    expect(isValidNow({ ...pass, passDate: "2026-12-08" }, ist(11, 0))).toBe(false);
  });
});

describe("who decides", () => {
  const pass = { studentUid: "stu", inchargeUid: "inc", mentorUid: "men" };
  it("finds each capacity", () => {
    expect(capacityOf(pass, { uid: "h", headsDepartment: true })).toBe("HOD");
    expect(capacityOf(pass, { uid: "inc", headsDepartment: false })).toBe("CLASS_INCHARGE");
    expect(capacityOf(pass, { uid: "men", headsDepartment: false })).toBe("MENTOR");
    expect(capacityOf(pass, { uid: "x", headsDepartment: false })).toBeNull();
  });
  it("records HOD first when one person is HOD and mentor", () => {
    expect(capacityOf(pass, { uid: "men", headsDepartment: true })).toBe("HOD");
  });
  it("never lets the student decide their own request", () => {
    expect(capacityOf(pass, { uid: "stu", headsDepartment: true })).toBeNull();
    expect(capacityOf({ ...pass, mentorUid: "stu" }, { uid: "stu", headsDepartment: false })).toBeNull();
  });
});

describe("state table", () => {
  const allowed: [GatePassStatus, GatePassAction, GatePassStatus][] = [
    ["PENDING", "APPROVE", "APPROVED"], ["PENDING", "REJECT", "REJECTED"], ["PENDING", "CANCEL", "CANCELLED"],
    ["APPROVED", "CANCEL", "CANCELLED"], ["APPROVED", "REVOKE", "REVOKED"],
  ];
  it("allows exactly the listed moves", () => {
    for (const [from, action, to] of allowed) expect(nextStatus(from, action)).toBe(to);
    const statuses: GatePassStatus[] = ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "REVOKED"];
    const actions: GatePassAction[] = ["APPROVE", "REJECT", "CANCEL", "REVOKE"];
    for (const s of statuses) for (const a of actions) {
      if (allowed.some(([f, ac]) => f === s && ac === a)) continue;
      expect(code(() => nextStatus(s, a)), `${s} + ${a}`).toBe("CONFLICT");
    }
  });
  it("frees the day slot once a pass is no longer open", () => {
    expect(holdsDayLock("PENDING")).toBe(true);
    expect(holdsDayLock("APPROVED")).toBe(true);
    for (const s of ["REJECTED", "CANCELLED", "REVOKED"] as GatePassStatus[]) expect(holdsDayLock(s)).toBe(false);
  });
  it("needs a remark to reject or revoke", () => {
    expect(code(() => checkRemark("REJECT", undefined))).toBe("INVALID");
    expect(code(() => checkRemark("REVOKE", "no"))).toBe("INVALID");
    expect(code(() => checkRemark("REJECT", "Exam today"))).toBeNull();
    expect(code(() => checkRemark("APPROVE", undefined))).toBeNull();
  });
});

describe("pass number", () => {
  it("is GP-YYYYMMDD-NNN", () => {
    expect(formatPassNumber("2026-12-07", 14)).toBe("GP-20261207-014");
    expect(formatPassNumber("2026-12-07", 1000)).toBe("GP-20261207-1000");
  });
});
