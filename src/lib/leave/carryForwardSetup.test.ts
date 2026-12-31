import { describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";

vi.mock("@/lib/firestore/collegeSettings", () => ({ loadCollegeSettings: vi.fn(async () => ({ newJoiningYears: 1 })) }));

import { initBalancesForYear } from "./balanceEngine";
import { transitionLeaveRequest } from "./decisionTx";
import { LEAVE_TYPE_SEED } from "./seedData";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import type { EmployeeLeaveProfile, LeaveTypeFull } from "@/types/leave";

const EL = LEAVE_TYPE_SEED.find((t) => t.code === "EL") as LeaveTypeFull;
const joined = Timestamp.fromDate(new Date(2024, 0, 1));
const profile = {
  collegeId: "c", uid: "u", staffCategory: "vacation", isTeachingStaff: true, dateOfJoining: joined,
  createdAt: joined, updatedAt: Timestamp.fromDate(new Date(2025, 0, 1)),
};
const bal = (year: number) => `colleges/c/leaveBalances/u_EL_${year}`;

function world() {
  const fake = new FakeFirestore();
  fake.seed("colleges/c/employeeLeaveProfiles/u", profile);
  // 6 a year, 1 used in 2026: 5 to carry into 2027.
  fake.seed(bal(2026), { collegeId: "c", uid: "u", leaveTypeCode: "EL", year: 2026, entitled: 6, used: 1, pending: 0 });
  return fake;
}

describe("a year's balance first touched by a decision", () => {
  it("is set up with the carried-forward days before the approval is charged", async () => {
    const fake = world();
    fake.seed("colleges/c/leaveRequests/r", { uid: "u", status: "PENDING_HOD", totalDays: 8 });
    const { lopDays } = await transitionLeaveRequest({
      db: asFirestore(fake), collegeId: "c", id: "r", expected: { status: "PENDING_HOD" },
      balance: { kind: "COMMIT_SPLIT", uid: "u", code: "EL", year: 2027, days: 8, leaveType: EL },
      buildUpdate: () => ({ status: "APPROVED" }),
    });
    expect(lopDays).toBe(0);
    expect(fake.read(bal(2027))).toMatchObject({ entitled: 11, carriedForward: 5, used: 8 });
  });

  it("completes a record that has days used but no entitlement, keeping them", async () => {
    const fake = world();
    fake.seed(bal(2027), { collegeId: "c", uid: "u", leaveTypeCode: "EL", year: 2027, used: 2 });
    await initBalancesForYear(asFirestore(fake), "c", "u", profile as unknown as EmployeeLeaveProfile, 1, 2027, [EL]);
    expect(fake.read(bal(2027))).toMatchObject({ entitled: 11, carriedForward: 5, used: 2, pending: 0 });
  });

  it("leaves a record that already has its entitlement alone", async () => {
    const fake = world();
    fake.seed(bal(2027), { collegeId: "c", uid: "u", leaveTypeCode: "EL", year: 2027, entitled: 20, used: 2 });
    await initBalancesForYear(asFirestore(fake), "c", "u", profile as unknown as EmployeeLeaveProfile, 1, 2027, [EL]);
    expect(fake.read(bal(2027))).toMatchObject({ entitled: 20, used: 2 });
  });
});
