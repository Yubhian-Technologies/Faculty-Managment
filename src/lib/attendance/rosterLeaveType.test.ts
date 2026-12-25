import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { attachLeaveTypesToDateRoster, attachLeaveTypesToMonthlyRecords, formatLeaveType } from "./rosterLeaveType";

describe("formatLeaveType", () => {
  it("formats standard, Other, and half-day leave types clearly", () => {
    expect(formatLeaveType({ leaveTypeCode: "OD", fromDate: "2026-12-12" as never, toDate: "2026-12-12" as never }, "2026-12-12")).toEqual({
      leaveTypeCode: "OD",
      leaveTypeLabel: "On Duty",
    });
    expect(formatLeaveType({ isOtherRequest: true, fromDate: "2026-12-12" as never, toDate: "2026-12-12" as never }, "2026-12-12")).toEqual({
      leaveTypeCode: "OTHER",
      leaveTypeLabel: "Other Leave",
    });
    expect(formatLeaveType({
      leaveTypeCode: "CL",
      isHalfDay: true,
      halfDaySession: "FN",
      fromDate: "2026-12-12" as never,
      toDate: "2026-12-12" as never,
    }, "2026-12-12")).toEqual({
      leaveTypeCode: "CL",
      leaveTypeLabel: "Casual Leave (FN)",
    });
  });
});

describe("attachLeaveTypesToDateRoster", () => {
  it("attaches matching leave type by leaveApplicationId or date overlap", async () => {
    const db = new FakeFirestore({
      "colleges/c1/leaveRequests/lr1": {
        uid: "u1",
        status: "APPROVED",
        leaveTypeCode: "SL",
        fromDate: new Date("2026-12-12T00:00:00+05:30"),
        toDate: new Date("2026-12-13T00:00:00+05:30"),
      },
      "colleges/c1/leaveRequests/lr2": {
        uid: "u2",
        status: "APPROVED",
        leaveTypeCode: "CL",
        isHalfDay: true,
        halfDaySession: "AN",
        fromDate: new Date("2026-12-12T00:00:00+05:30"),
        toDate: new Date("2026-12-12T00:00:00+05:30"),
      },
    }) as unknown as FirebaseFirestore.Firestore;

    const roster = [
      { uid: "u1", status: "ON_LEAVE", leaveTypeCode: null as string | null, leaveTypeLabel: null as string | null },
      { uid: "u2", status: "PRESENT", leaveTypeCode: null as string | null, leaveTypeLabel: null as string | null },
      { uid: "u3", status: "ON_LEAVE", leaveTypeCode: null as string | null, leaveTypeLabel: null as string | null },
    ];
    await attachLeaveTypesToDateRoster(db, "c1", "2026-12-12", new Date("2026-12-12T00:00:00+05:30"), roster, new Map([["u1", "lr1"]]));
    expect(roster[0].leaveTypeLabel).toBe("Sick Leave");
    expect(roster[1].leaveTypeLabel).toBe("Casual Leave (AN)");
    expect(roster[2].leaveTypeLabel).toBe("Leave");
  });
});

describe("attachLeaveTypesToMonthlyRecords", () => {
  it("skips Firestore reads when no ON_LEAVE records exist and enriches ON_LEAVE days otherwise", async () => {
    const db = new FakeFirestore({
      "colleges/c1/leaveRequests/lr1": {
        uid: "u1",
        status: "APPROVED",
        leaveTypeCode: "EL",
        fromDate: new Date("2026-12-10T00:00:00+05:30"),
        toDate: new Date("2026-12-11T00:00:00+05:30"),
      },
    }) as unknown as FirebaseFirestore.Firestore;

    const plain = await attachLeaveTypesToMonthlyRecords(db, "c1", "u1", [
      { date: new Date("2026-12-09T00:00:00+05:30"), status: "PRESENT" },
    ]);
    expect(plain[0]).not.toHaveProperty("leaveTypeLabel");

    const enriched = await attachLeaveTypesToMonthlyRecords(db, "c1", "u1", [
      { date: new Date("2026-12-10T00:00:00+05:30"), status: "ON_LEAVE", leaveApplicationId: "lr1" },
    ]);
    expect(enriched[0].leaveTypeLabel).toBe("Earned Leave");
    expect(enriched[0].leaveTypeCode).toBe("EL");
  });
});
