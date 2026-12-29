import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import type { Firestore } from "firebase-admin/firestore";

// An approved short permission moves the day's late cut-off, whether it is approved before or after check-in.

const h = vi.hoisted(() => ({ reversed: [] as string[] }));
vi.mock("@/lib/leave/lateAttendancePenalty", () => ({
  reverseLateCheckIn: async (_db: unknown, _c: string, uid: string) => { h.reversed.push(uid); },
}));
vi.mock("@/lib/functionalUnits/attendanceSettings", () => ({ personLateAfter: async () => "09:05" }));

import { excuseLateCheckInByPermission, lateAfterOn, lateAfterWithPermissions } from "./shortPermissionLate";

const C = "colleges/c1";
const DAY = "2026-12-29";
let fake: FakeFirestore;
const db = () => fake as unknown as Firestore;
const perm = (id: string, v: Record<string, unknown>) =>
  fake.docs.set(`${C}/permissionRequests/${id}`, { uid: "u1", date: DAY, fromTime: "09:00", toTime: "10:00", status: "APPROVED", ...v });
const record = (v: Record<string, unknown>) =>
  fake.docs.set(`${C}/attendanceRecords/u1_${DAY}`, { status: "PRESENT", source: "BIOMETRIC", checkIn: "09:40", lateAfter: "09:05", ...v });

beforeEach(() => { fake = new FakeFirestore({}); h.reversed = []; });

describe("lateAfterWithPermissions", () => {
  const p = (fromTime: string, toTime: string) => ({ fromTime, toTime });
  it("the To time of a forenoon permission is the deadline, whatever its From time", () => {
    expect(lateAfterWithPermissions("09:05", [p("09:00", "10:00")])).toBe("10:00");
    expect(lateAfterWithPermissions("09:05", [p("09:30", "10:30")])).toBe("10:30");
  });
  it("takes the latest of several", () => {
    expect(lateAfterWithPermissions("09:05", [p("10:00", "11:00"), p("09:00", "10:00")])).toBe("11:00");
  });
  it("ignores an afternoon permission, and never moves the cut-off earlier", () => {
    expect(lateAfterWithPermissions("09:05", [p("14:00", "15:00")])).toBe("09:05");
    expect(lateAfterWithPermissions("09:05", [p("08:00", "09:00")])).toBe("09:05");
  });
  it("on a forenoon-leave day a permission starting by the 1 PM cut-off counts", () => {
    expect(lateAfterWithPermissions("13:05", [p("13:00", "14:00")])).toBe("14:00");
  });
});

describe("approved permission on the day", () => {
  it("counts only an approved permission of that person and date", async () => {
    perm("pending", { status: "PENDING_HOD" });
    perm("other", { uid: "u2" });
    perm("yesterday", { date: "2026-12-28" });
    expect(await lateAfterOn(db(), "c1", "u1", DAY, "09:05")).toBe("09:05");
    perm("ok", {});
    expect(await lateAfterOn(db(), "c1", "u1", DAY, "09:05")).toBe("10:00");
  });

  it("approved after check-in: the day is no longer late and the late count is taken back once", async () => {
    record({});
    perm("ok", {});
    await excuseLateCheckInByPermission(db(), "c1", "u1", DAY);
    await excuseLateCheckInByPermission(db(), "c1", "u1", DAY);
    expect(fake.get(`${C}/attendanceRecords/u1_${DAY}`)).toMatchObject({ lateAfter: "10:00", lateExcused: { reason: "Permission approved after check-in" } });
    expect(h.reversed).toEqual(["u1"]);
  });

  it("arriving after the permitted time stays late", async () => {
    record({ checkIn: "10:20" });
    perm("ok", {});
    await excuseLateCheckInByPermission(db(), "c1", "u1", DAY);
    expect(fake.get(`${C}/attendanceRecords/u1_${DAY}`)).toMatchObject({ lateAfter: "09:05" });
    expect(h.reversed).toEqual([]);
  });
});
