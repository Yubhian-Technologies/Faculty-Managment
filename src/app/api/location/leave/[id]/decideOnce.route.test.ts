import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

let fake: FakeFirestore;
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/auth/verifySession", () => ({ requireRole: async () => ({ uid: "admin1", role: "ADMINISTRATION", locationId: "l1" }) }));

const L = "locations/l1";
const decide = async (status: string) => {
  const { PATCH } = await import("./route");
  return PATCH(new Request("http://x/api/location/leave/r1", { method: "PATCH", body: JSON.stringify({ status }) }), { params: Promise.resolve({ id: "r1" }) });
};

beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${L}/leaveRequests/r1`, { staffId: "s1", status: "PENDING" });
  fake.seed(`${L}/staff/s1`, { leaveBalance: 5, leaveTaken: 0 });
});

describe("location leave is decided once", () => {
  it("a second approval is refused and takes no more balance", async () => {
    expect((await decide("APPROVED")).status).toBe(200);
    expect((await decide("APPROVED")).status).toBe(409);
    expect((await decide("REJECTED")).status).toBe(409);
    expect(fake.read(`${L}/staff/s1`)).toMatchObject({ leaveBalance: 4, leaveTaken: 1 });
    expect(fake.read(`${L}/leaveRequests/r1`)).toMatchObject({ status: "APPROVED" });
  });

  it("two approvals at once take the balance once", async () => {
    const results = await Promise.all([decide("APPROVED"), decide("APPROVED")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(fake.read(`${L}/staff/s1`)).toMatchObject({ leaveBalance: 4, leaveTaken: 1 });
  });
});
