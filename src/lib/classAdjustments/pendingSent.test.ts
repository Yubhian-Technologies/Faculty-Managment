import { describe, expect, it } from "vitest";
import type { ClassAdjustment } from "@/types";
import { pendingSentFor, pendingSentFrom } from "./pendingSent";

const DATE = "2027-01-02";
const leg = (over: Record<string, unknown> = {}) => ({
  periodNumber: 4, fromFacultyId: "me", fromAssignmentId: "a1", toFacultyId: "them", toFacultyName: "Dr. Venu", date: DATE, ...over,
});
const adj = (over: Record<string, unknown> = {}) =>
  ({ status: "PENDING", requesterFacultyId: "me", date: DATE, legs: [leg()], ...over }) as unknown as ClassAdjustment;

describe("periods waiting for a colleague to accept", () => {
  it("blocks the sender's own period, not the one before it", () => {
    const pending = pendingSentFrom([adj()], "me", DATE, DATE);
    expect(pendingSentFor(pending, 4, { assignmentIds: ["a1"] })?.colleagueName).toBe("Dr. Venu");
    expect(pendingSentFor(pending, 3, { assignmentIds: ["a1"] })).toBeNull();
  });

  it("blocks nothing once answered or cancelled, or for the colleague asked", () => {
    for (const status of ["ACCEPTED", "DECLINED", "CANCELLED"]) expect(pendingSentFrom([adj({ status })], "me", DATE, DATE)).toEqual([]);
    expect(pendingSentFrom([adj()], "them", DATE, DATE)).toEqual([]);
  });

  it("blocks nothing once the request has lapsed", () => {
    expect(pendingSentFrom([adj()], "me", DATE, "2027-01-03")).toEqual([]);
  });

  it("in a swap blocks only the period the sender gave", () => {
    const back = leg({ periodNumber: 6, fromFacultyId: "them", fromAssignmentId: "b1", toFacultyId: "me" });
    const pending = pendingSentFrom([adj({ legs: [leg(), back] })], "me", DATE, DATE);
    expect(pending.map((p) => p.periodNumber)).toEqual([4]);
  });

  it("matches an elective batch by its group and batch", () => {
    const pending = pendingSentFrom([adj({ legs: [leg({ elective: { groupId: "g", batch: "1" } })] })], "me", DATE, DATE);
    expect(pendingSentFor(pending, 4, { elective: { groupId: "g", batch: "1" } })).not.toBeNull();
    expect(pendingSentFor(pending, 4, { elective: { groupId: "g", batch: "2" } })).toBeNull();
  });
});
