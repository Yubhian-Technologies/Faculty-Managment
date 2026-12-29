import { describe, expect, it } from "vitest";
import { MemoryGatePassStore } from "./memoryStore";
import { checkRange, collegeReport, reportStatus, summarise } from "./report";
import type { ActingUser, GatePassView } from "./types";

let n = 0;
const row = (over: Partial<GatePassView> = {}): GatePassView => ({
  id: `p${n++}`, collegeId: "c", studentId: "s1", studentUid: "u1", studentName: "A", rollNumber: "R1", department: "CSE", year: 2, section: "A", reason: "x",
  passDate: "2026-12-07", fromTime: "10:40", toTime: "12:20", status: "APPROVED", passNumber: "GP-1", history: [], version: 1,
  createdAt: "2026-12-07T04:00:00.000Z", updatedAt: "2026-12-07T04:30:00.000Z", isValidNow: false, isExpired: false, canWithdraw: false, lockedIfEnded: [], serverTime: "", ...over,
});

describe("college report", () => {
  it("accepts 1 to 31 days, in order, and real dates only", () => {
    expect(() => checkRange("2026-12-01", "2026-12-31")).not.toThrow();
    expect(() => checkRange("2026-12-07", "2026-12-07")).not.toThrow();
    expect(() => checkRange("2026-12-01", "2027-01-01")).toThrow(/31 days/);
    expect(() => checkRange("2026-12-08", "2026-12-07")).toThrow(/before/);
    for (const bad of ["", "07/12/2026", "2026-13-45"]) expect(() => checkRange(bad, "2026-12-07"), bad).toThrow(/Select the from/);
  });

  it("calls an undecided request whose time has passed Expired, before the sweep has stored it", () => {
    expect(reportStatus({ status: "PENDING", isExpired: true })).toBe("EXPIRED");
    expect(reportStatus({ status: "PENDING", isExpired: false })).toBe("PENDING");
    expect(reportStatus({ status: "APPROVED", isExpired: true })).toBe("APPROVED");
  });

  it("totals by status and department, and names students from three USED passes", () => {
    const s = summarise([
      row(), row(), row(), // s1: three used
      row({ studentId: "s2", department: "ECE" }), row({ studentId: "s2", department: "ECE" }), row({ studentId: "s2", department: "ECE", status: "REJECTED", passNumber: undefined }),
      row({ studentId: "s3", status: "PENDING", passNumber: undefined, isExpired: true }),
      row({ studentId: "s4", status: "CANCELLED" }), // approved, withdrawn at 10:00 before it started: not used
    ]);
    expect(s.total).toBe(8);
    expect(s.byStatus).toEqual({ PENDING: 0, APPROVED: 5, REJECTED: 1, CANCELLED: 1, REVOKED: 0, EXPIRED: 1 });
    expect(s.departments).toEqual([{ department: "CSE", total: 5, used: 3, notDecided: 1 }, { department: "ECE", total: 3, used: 2, notDecided: 0 }]);
    expect(s.frequent.map((f) => [f.studentId, f.used])).toEqual([["s1", 3]]);
  });

  it("reads only the caller's college, newest first", async () => {
    const store = new MemoryGatePassStore();
    const now = new Date("2026-12-07T04:00:00.000Z");
    const put = (over: Partial<GatePassView>) => { const p = row(over); return store.create(p.collegeId, { ...p, approverUids: [] }, now); };
    await put({ id: "a", studentId: "a" });
    await put({ id: "b", studentId: "b", createdAt: "2026-12-07T04:10:00.000Z" });
    await put({ id: "z", studentId: "z", collegeId: "other" });
    const user: ActingUser = { uid: "pri", name: "P", collegeId: "c", roles: ["PRINCIPAL"] };
    const { passes, truncated } = await collegeReport(store, user, "2026-12-07", "2026-12-07");
    expect(passes.map((p) => p.id)).toEqual(["b", "a"]);
    expect(truncated).toBe(false);
  });
});
