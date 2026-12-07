import { describe, expect, it } from "vitest";
import { GatePassError } from "./errors";
import {
  capacityOf, checkEligibility, checkRemark, checkWindow, formatPassNumber, gatePassActionSchema, gatePassInputSchema, holdsDayLock,
  isExpired, isValidNow, nextStatus, parseOrThrow,
} from "./rules";
import type { GatePassAction, GatePassStatus } from "./types";

// 2026-12-07 at the given IST wall-clock time.
const ist = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h, m) - 330 * 60_000);
const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return e instanceof GatePassError ? e.code : "OTHER"; } };

describe("input", () => {
  it("trims the reason and checks its length and the times", () => {
    expect(parseOrThrow(gatePassInputSchema, { reason: "  Family emergency  ", fromTime: "10:30", toTime: "13:00" }).reason).toBe("Family emergency");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "ab", fromTime: "10:30", toTime: "13:00" }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "x".repeat(301), fromTime: "10:30", toTime: "13:00" }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", fromTime: "24:00", toTime: "13:00" }))).toBe("INVALID");
    expect(code(() => parseOrThrow(gatePassInputSchema, { reason: "Valid reason", fromTime: "9:5", toTime: "13:00" }))).toBe("INVALID");
  });
  it("accepts only the four actions", () => {
    expect(parseOrThrow(gatePassActionSchema, { action: "APPROVE" }).action).toBe("APPROVE");
    expect(code(() => parseOrThrow(gatePassActionSchema, { action: "DELETE" }))).toBe("INVALID");
  });
});

describe("eligibility", () => {
  it("is for Regular students who are not hostellers", () => {
    expect(code(() => checkEligibility({ status: "REGULAR" }))).toBeNull();
    expect(code(() => checkEligibility({ status: "REGULAR", hosteller: false }))).toBeNull();
    expect(code(() => checkEligibility({ status: "REGULAR", hosteller: true }))).toBe("NOT_ELIGIBLE");
    for (const status of ["DETAINED", "DISCONTINUED", "GRADUATED"]) expect(code(() => checkEligibility({ status }))).toBe("NOT_ELIGIBLE");
  });
});

describe("window at the boundaries (now = 10:30 IST)", () => {
  const now = ist(10, 30);
  it("allows a start up to 5 minutes ago, not 6", () => {
    expect(code(() => checkWindow("10:25", "12:00", now))).toBeNull();
    expect(code(() => checkWindow("10:24", "12:00", now))).toBe("INVALID");
  });
  it("needs the end after the start and after now", () => {
    expect(code(() => checkWindow("11:00", "11:00", now))).toBe("INVALID");
    expect(code(() => checkWindow("11:00", "10:59", now))).toBe("INVALID");
    expect(code(() => checkWindow("10:28", "10:30", now))).toBe("INVALID"); // ends this very minute: already over
    expect(code(() => checkWindow("10:30", "10:31", now))).toBeNull();
    expect(code(() => checkWindow("23:00", "23:59", now))).toBeNull();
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
