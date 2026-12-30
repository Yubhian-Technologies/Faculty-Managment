import { describe, expect, it } from "vitest";
import {
  approverFor, balanceCovers, canDecide, canSend, inboxApprovers, cleanAsk, cleanDecision, recordFields, sendWindow, type LeaveChoice,
} from "./regularization";

const choices: LeaveChoice[] = [
  { code: "CL", name: "Casual Leave", halfDayAllowed: true, unlimited: false },
  { code: "EL", name: "Earned Leave", halfDayAllowed: false, unlimited: false },
  { code: "OD", name: "On Duty", halfDayAllowed: true, unlimited: true },
];

describe("send window", () => {
  it("runs from the start of the oldest open cycle up to yesterday", () => {
    expect(sendWindow("2026-12-20")).toEqual({ from: "2026-11-26", to: "2026-12-19" });
    expect(sendWindow("2026-12-25")).toEqual({ from: "2026-11-26", to: "2026-12-24" });
    expect(sendWindow("2026-12-26")).toBeNull(); // the first day of a cycle: no earlier day in it yet
    expect(sendWindow("2026-12-27")).toEqual({ from: "2026-12-26", to: "2026-12-26" });
  });
  it("refuses a day outside it, a day that is not pending, and a day already open or decided", () => {
    const base = { today: "2026-12-20", status: "NOT_CHECKED_IN" };
    expect(canSend({ ...base, date: "2026-12-10" })).toEqual({ ok: true, value: "NOT_CHECKED_IN" });
    expect(canSend({ ...base, date: "2026-11-24" }).ok).toBe(false);
    expect(canSend({ ...base, date: "2026-12-20" }).ok).toBe(false);
    expect(canSend({ ...base, date: "2026-12-10", status: "PRESENT" }).ok).toBe(false);
    expect(canSend({ ...base, date: "2026-12-10", existing: { status: "PENDING" } }).ok).toBe(false);
    expect(canSend({ ...base, date: "2026-12-10", existing: { status: "DECIDED" } }).ok).toBe(false);
    expect(canSend({ ...base, date: "2026-12-10", existing: { status: "RETURNED" } }).ok).toBe(true);
  });
});

describe("who decides", () => {
  it("HOD for faculty, Principal for an HOD, the VP or a unit head, College Office for Office-Only, the unit head for staff", () => {
    expect(approverFor({ role: "PANEL_MEMBER" })).toBe("HOD");
    expect(approverFor({ role: "PANEL_MEMBER", seatRoles: ["HOD"] })).toBe("PRINCIPAL");
    expect(approverFor({ role: "HOD" })).toBe("PRINCIPAL");
    expect(approverFor({ role: "VICE_PRINCIPAL" })).toBe("PRINCIPAL");
    expect(approverFor({ role: "LIBRARY" })).toBe("PRINCIPAL");
    expect(approverFor({ role: "PANEL_MEMBER", officeOnly: true })).toBe("COLLEGE_OFFICE");
    expect(approverFor({ role: "COLLEGE_STAFF", department: "Library" })).toBe("LIBRARY");
    expect(approverFor({ role: "COLLEGE_STAFF", department: "Somewhere Else" })).toBe("COLLEGE_OFFICE");
    expect(approverFor({ role: "PRINCIPAL" })).toBeNull();
  });
  it("a Functional Unit member's day goes to the unit head (not the Principal's own)", () => {
    expect(approverFor({ role: "PANEL_MEMBER", unitRouted: true })).toBe("UNIT_HEAD");
    expect(approverFor({ role: "HOD", unitRouted: true })).toBe("UNIT_HEAD");
    expect(approverFor({ role: "PRINCIPAL", unitRouted: true })).toBeNull();
  });
  it("the Principal decides any day, the VP any but a VP's; the College Office also Office-Only faculty", () => {
    expect(canDecide("PRINCIPAL", "PRINCIPAL")).toBe(true);
    expect(canDecide("PRINCIPAL", "HOD")).toBe(true);
    expect(canDecide("PRINCIPAL", "UNIT_HEAD")).toBe(true);
    expect(canDecide("VICE_PRINCIPAL", "COLLEGE_OFFICE", true)).toBe(true);
    expect(canDecide("VICE_PRINCIPAL", "PRINCIPAL", false, "VICE_PRINCIPAL")).toBe(false);
    expect(canDecide("COLLEGE_OFFICE", "HOD", true)).toBe(true);
    expect(canDecide("HOD", "HOD")).toBe(true);
    expect(canDecide("HOD", "PRINCIPAL")).toBe(false);
    expect(canDecide("HOD", "UNIT_HEAD")).toBe(false);
  });
  it("each inbox lists what is sent to it", () => {
    expect(inboxApprovers("PRINCIPAL")).toEqual(["PRINCIPAL", "COLLEGE_OFFICE"]);
    expect(inboxApprovers("HOD")).toEqual(["HOD"]);
    expect(inboxApprovers("COLLEGE_OFFICE")).toEqual(["COLLEGE_OFFICE"]);
    expect(inboxApprovers("LIBRARY")).toEqual(["LIBRARY"]);
    expect(inboxApprovers("PANEL_MEMBER")).toEqual([]);
  });
});

describe("asks", () => {
  it("needs a reason; a leave must allow a half day when one is asked", () => {
    expect(cleanAsk({ type: "REASON", reason: "x" }, "NOT_CHECKED_IN", choices).ok).toBe(false);
    expect(cleanAsk({ type: "REASON", reason: "Phone failed at the gate", claimedCheckIn: "08:55", claimedCheckOut: "16:30" }, "NOT_CHECKED_IN", choices))
      .toEqual({ ok: true, value: { type: "REASON", reason: "Phone failed at the gate", claimedCheckIn: "08:55", claimedCheckOut: "16:30" } });
    expect(cleanAsk({ type: "LEAVE", reason: "Fever, went home", leaveTypeCode: "CL", half: "AN" }, "NOT_CHECKED_OUT", choices).ok).toBe(true);
    expect(cleanAsk({ type: "LEAVE", reason: "Family function", leaveTypeCode: "EL", half: "FN" }, "NOT_CHECKED_IN", choices).ok).toBe(false);
    expect(cleanAsk({ type: "LEAVE", reason: "Family function", leaveTypeCode: "XX" }, "NOT_CHECKED_IN", choices).ok).toBe(false);
  });
  it("a left-at time must be after the recorded check-in", () => {
    expect(cleanAsk({ type: "REASON", reason: "Forgot to check out", claimedCheckOut: "08:30" }, "NOT_CHECKED_OUT", choices, "09:00").ok).toBe(false);
  });
});

describe("decisions", () => {
  it("LOP needs a remark; Half Day needs the half", () => {
    expect(cleanDecision({ outcome: "LOP" }, choices).ok).toBe(false);
    expect(cleanDecision({ outcome: "HALF_DAY", remarks: "" }, choices).ok).toBe(false);
    expect(cleanDecision({ outcome: "PRESENT", checkOut: "16:30" }, choices, "09:00"))
      .toEqual({ ok: true, value: { outcome: "PRESENT", remarks: "", checkIn: "09:00", checkOut: "16:30" } });
  });
  it("writes the matching attendance status", () => {
    expect(recordFields({ outcome: "PRESENT", remarks: "", checkIn: "09:00" }).status).toBe("PRESENT");
    expect(recordFields({ outcome: "LOP", remarks: "No reply" }).status).toBe("ABSENT");
    expect(recordFields({ outcome: "LEAVE", remarks: "", leaveTypeCode: "CL" }, choices[0]).status).toBe("ON_LEAVE");
    expect(recordFields({ outcome: "LEAVE", remarks: "", leaveTypeCode: "CL", half: "AN" }, choices[0]).status).toBe("HALF_DAY");
    expect(recordFields({ outcome: "LEAVE", remarks: "", leaveTypeCode: "OD" }, choices[2]).status).toBe("ON_DUTY");
  });
  it("checks the balance, except for an unlimited type", () => {
    expect(balanceCovers(choices[0], { entitled: 12, used: 11.5 }, 1)).toBe(false);
    expect(balanceCovers(choices[0], { entitled: 12, used: 11 }, 1)).toBe(true);
    expect(balanceCovers(choices[2], undefined, 1)).toBe(true);
  });
});
