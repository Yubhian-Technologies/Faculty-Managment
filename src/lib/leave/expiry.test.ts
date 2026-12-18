import { describe, expect, it } from "vitest";
import { isExpiredPending, withExpiry, expireLeaveRequests } from "./expiry";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import type { LeaveRequest } from "@/types/leave";

const REQS = "colleges/c1/leaveRequests";
const r = (status: string, fromDate: string) => ({ status, fromDate }) as unknown as LeaveRequest;

describe("isExpiredPending", () => {
  it("an undecided request is expired from the day after its first leave day", () => {
    expect(isExpiredPending(r("PENDING_HOD", "2026-12-17"), "2026-12-18")).toBe(true);
    expect(isExpiredPending(r("PENDING_ACCEPTANCE", "2026-12-17"), "2026-12-18")).toBe(true);
    expect(isExpiredPending(r("PENDING_MANAGEMENT", "2026-12-17"), "2026-12-18")).toBe(true);
  });
  it("still decidable on its first day and before it", () => {
    expect(isExpiredPending(r("PENDING_HOD", "2026-12-18"), "2026-12-18")).toBe(false);
    expect(isExpiredPending(r("PENDING_PRINCIPAL", "2026-12-19"), "2026-12-18")).toBe(false);
  });
  it("a decided request is never expired, however old", () => {
    for (const s of ["APPROVED", "REJECTED", "CANCELLED", "EXPIRED"]) expect(isExpiredPending(r(s, "2020-01-01"), "2026-12-18")).toBe(false);
  });
  it("withExpiry shows the status readers should see", () => {
    expect(withExpiry(r("PENDING_HOD", "2026-12-01"), "2026-12-18").status).toBe("EXPIRED");
    expect(withExpiry(r("APPROVED", "2026-12-01"), "2026-12-18").status).toBe("APPROVED");
  });
});

describe("expireLeaveRequests", () => {
  it("stores EXPIRED on stale undecided requests only", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${REQS}/a`, { uid: "u1", status: "PENDING_HOD", fromDate: "2026-12-10", toDate: "2026-12-10" });
    fake.seed(`${REQS}/b`, { uid: "u1", status: "PENDING_HOD", fromDate: "2026-12-25", toDate: "2026-12-25" });
    fake.seed(`${REQS}/c`, { uid: "u1", status: "APPROVED", fromDate: "2026-12-10", toDate: "2026-12-10" });
    const rows = fake.list(REQS) as unknown as LeaveRequest[];
    expect(rows).toHaveLength(3);
    const ids = await expireLeaveRequests(asFirestore(fake), "c1", rows, "2026-12-18");
    const status = (id: string) => fake.list(REQS).find((d) => d.id === id)?.status;
    expect(ids).toEqual(["a"]);
    expect(status("a")).toBe("EXPIRED");
    expect(status("b")).toBe("PENDING_HOD");
    expect(status("c")).toBe("APPROVED");
  });
});
