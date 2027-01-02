import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { computeMonthlyLeaveSummary, computeYearlyLeaveSummary, leaveLopDaysInMonth } from "./monthlySummary";
import type { LeaveRequest } from "@/types/leave";

// The Leave Register must agree with the balance the person sees (entitled - used). VWU, 02/01/2027: it took last
// year's leave off this year's balance, and re-counted days from the dates, so an imported 5-day total showed as 1.

const C = "colleges/c1";
const stamp = (y: number, m: number, d: number) => ({ toDate: () => new Date(y, m - 1, d), toMillis: () => new Date(y, m - 1, d).getTime() });

const request = (from: [number, number, number], to: [number, number, number], totalDays: number, extra: Record<string, unknown> = {}) => ({
  uid: "u1", status: "APPROVED", leaveTypeCode: "CL", fromDate: stamp(...from), toDate: stamp(...to), totalDays, lopDays: 0, ...extra,
});

function dbWith(requests: Record<string, unknown>[], balances: Record<number, number>) {
  return new FakeFirestore({
    [`${C}/employeeLeaveProfiles/u1`]: {
      uid: "u1", staffCategory: "vacation", isTeachingStaff: true, dateOfJoining: stamp(2020, 6, 1), createdAt: stamp(2026, 1, 1), updatedAt: stamp(2026, 2, 1),
    },
    ...Object.fromEntries(requests.map((r, i) => [`${C}/leaveRequests/r${i}`, r])),
    ...Object.fromEntries(Object.entries(balances).map(([year, used]) => [
      `${C}/leaveBalances/u1_CL_${year}`, { uid: "u1", leaveTypeCode: "CL", year: Number(year), entitled: 12, used, pending: 0 },
    ])),
  }) as unknown as FirebaseFirestore.Firestore;
}

describe("Leave Register balances", () => {
  it("opens the new year without last year's leave", async () => {
    const db = dbWith([request([2026, 12, 7], [2026, 12, 9], 3), request([2027, 1, 4], [2027, 1, 4], 1)], { 2026: 3, 2027: 1 });
    const jan = await computeMonthlyLeaveSummary(db, "c1", "u1", 2027, 1);
    expect(jan.types.CL).toEqual({ taken: 1, opb: 12, clb: 11 });
  });

  it("charges leave that runs into January to the year it began in", async () => {
    // Wed 30/12/2026 - Sat 02/01/2027: 4 working days, all charged to 2026.
    const db = dbWith([request([2026, 12, 30], [2027, 1, 2], 4)], { 2026: 4, 2027: 0 });
    const dec = await computeMonthlyLeaveSummary(db, "c1", "u1", 2026, 12);
    expect(dec.types.CL).toEqual({ taken: 2, opb: 12, clb: 8 });
    const jan = await computeMonthlyLeaveSummary(db, "c1", "u1", 2027, 1);
    expect(jan.types.CL).toEqual({ taken: 2, opb: 12, clb: 12 });
  });

  it("takes an imported monthly total as recorded, not as one day", async () => {
    // Imported records are dated on the 1st of the month only; 01/11/2026 is a Sunday.
    const db = dbWith([
      request([2026, 8, 1], [2026, 8, 1], 5, { reason: "Imported record" }),
      request([2026, 11, 1], [2026, 11, 1], 2, { reason: "Imported record" }),
    ], { 2026: 7 });
    const year = await computeYearlyLeaveSummary(db, "c1", "u1", 2026);
    expect(year.months[7].types.CL).toEqual({ taken: 5, opb: 12, clb: 7 });
    expect(year.months[10].types.CL).toEqual({ taken: 2, opb: 7, clb: 5 });
    expect(year.totals.types.CL).toEqual({ taken: 7, opb: 12, clb: 5 });
  });

  it("takes a late check-in deduction as half a day", async () => {
    const db = dbWith([request([2027, 1, 4], [2027, 1, 4], 0.5, { isLateAttendancePenalty: true })], { 2027: 0.5 });
    const jan = await computeMonthlyLeaveSummary(db, "c1", "u1", 2027, 1);
    expect(jan.types.CL).toEqual({ taken: 0.5, opb: 12, clb: 11.5 });
  });

  it("counts the recorded Loss of Pay days of single-date records once each", () => {
    const requests = [
      request([2026, 8, 1], [2026, 8, 1], 5, { lopDays: 3 }),
      request([2026, 8, 4], [2026, 8, 4], 0.5, { lopDays: 0.5 }),
    ] as unknown as LeaveRequest[];
    expect(leaveLopDaysInMonth(requests, new Set(), 2026, 8).standard).toBe(3.5);
  });
});
