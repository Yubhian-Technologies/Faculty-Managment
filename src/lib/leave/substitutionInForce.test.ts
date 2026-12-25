import { describe, expect, it } from "vitest";
import { substitutionInForce } from "./periodCoverage";
import { slotsNamedByUndecidedLeave } from "./substitutionInForce";
import type { LeaveRequest } from "@/types/leave";

const p = { date: "2026-12-07", timetableSlotId: "slot6", substituteFacultyId: "f2" };
const req = (status: LeaveRequest["status"], periodStatus: "PENDING" | "ACCEPTED" | "DECLINED" = "ACCEPTED") => ({
  status,
  adjustmentRequests: [{ kind: "SUBSTITUTE" as const, assigneeUid: "u2", assigneeName: "B", assigneeFacultyId: "f2", status: periodStatus, periods: [{ date: "2026-12-07", timetableSlotId: "slot6", status: periodStatus }] }],
});

describe("substitutionInForce", () => {
  it("every period of an approved leave", () => {
    expect(substitutionInForce({ status: "APPROVED", adjustmentRequests: [] }, p)).toBe(true);
  });
  it("a period the substitute accepted, while the leave waits for the HOD / Principal", () => {
    expect(substitutionInForce(req("PENDING_HOD"), p)).toBe(true);
    expect(substitutionInForce(req("PENDING_PRINCIPAL"), p)).toBe(true);
    expect(substitutionInForce(req("PENDING_ACCEPTANCE"), p)).toBe(true);
  });
  it("not one still to be accepted or declined, nor another period / substitute", () => {
    expect(substitutionInForce(req("PENDING_HOD", "PENDING"), p)).toBe(false);
    expect(substitutionInForce(req("PENDING_HOD", "DECLINED"), p)).toBe(false);
    expect(substitutionInForce(req("PENDING_HOD"), { ...p, timetableSlotId: "slot5" })).toBe(false);
    expect(substitutionInForce(req("PENDING_HOD"), { ...p, substituteFacultyId: "f3" })).toBe(false);
  });
  it("an accepted period stays with the substitute when the leave expires undecided", () => {
    expect(substitutionInForce(req("EXPIRED"), p)).toBe(true);
    expect(substitutionInForce(req("EXPIRED", "PENDING"), p)).toBe(false);
    expect(substitutionInForce(req("EXPIRED", "DECLINED"), p)).toBe(false);
  });
  it("never for a rejected or cancelled leave", () => {
    expect(substitutionInForce(req("REJECTED"), p)).toBe(false);
    expect(substitutionInForce(req("CANCELLED"), p)).toBe(false);
  });
});

describe("slotsNamedByUndecidedLeave", () => {
  const sub = { date: "2026-12-07", timetableSlotId: "slot6", substituteFacultyId: "f2" } as never;
  const leave = (status: LeaveRequest["status"], periodStatus: "PENDING" | "ACCEPTED" | "DECLINED" = "PENDING") => ({ ...req(status, periodStatus), periodSubstitutions: [sub] });
  it("names a period the substitute has not answered yet (the case that let two people be named)", () => {
    expect(slotsNamedByUndecidedLeave(leave("PENDING_ACCEPTANCE"), "2026-12-07")).toEqual(["slot6"]);
    expect(slotsNamedByUndecidedLeave(leave("PENDING_HOD"), "2026-12-07")).toEqual(["slot6"]);
  });
  it("also names an accepted one, but not another date", () => {
    expect(slotsNamedByUndecidedLeave(leave("PENDING_HOD", "ACCEPTED"), "2026-12-07")).toEqual(["slot6"]);
    expect(slotsNamedByUndecidedLeave(leave("PENDING_HOD"), "2026-12-08")).toEqual([]);
  });
  it("frees a period its substitute declined", () => {
    expect(slotsNamedByUndecidedLeave(leave("PENDING_HOD", "DECLINED"), "2026-12-07")).toEqual([]);
  });
  it("leaves approved, rejected and cancelled leaves to the other rules", () => {
    for (const st of ["APPROVED", "REJECTED", "CANCELLED", "EXPIRED"] as const) expect(slotsNamedByUndecidedLeave(leave(st), "2026-12-07")).toEqual([]);
  });
});
