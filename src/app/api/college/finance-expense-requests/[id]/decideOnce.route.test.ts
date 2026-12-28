import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

let fake: FakeFirestore;
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeContext: async () => ({ uid: "fin1", role: "FINANCE", collegeId: "c1" }) }));

const C = "colleges/c1";
const decide = async (id: string, action = "APPROVED") => {
  const { PATCH } = await import("./route");
  return PATCH(new Request(`http://x/api/college/finance-expense-requests/${id}`, { method: "PATCH", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) });
};
const used = () => (fake.read(`${C}/financeBudgets/b1`) as { utilizedAmount: number }).utilizedAmount;

beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${C}/financeBudgets/b1`, { allocatedAmount: 1000, utilizedAmount: 0 });
  for (const id of ["e1", "e2"]) fake.seed(`${C}/financeExpenseRequests/${id}`, { collegeId: "c1", budgetId: "b1", amount: 600, status: "PENDING", history: [] });
});

describe("expense request is decided once", () => {
  it("a second approval is refused and adds nothing to the budget", async () => {
    expect((await decide("e1")).status).toBe(200);
    expect((await decide("e1")).status).toBe(409);
    expect((await decide("e1", "REJECTED")).status).toBe(409);
    expect(used()).toBe(600);
    expect(fake.list(`${C}/financeAuditLogs`)).toHaveLength(1);
  });

  it("two approvals of one request at once add it once", async () => {
    const results = await Promise.all([decide("e1"), decide("e1")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(used()).toBe(600);
  });

  it("two requests approved at once can't overspend the budget", async () => {
    const results = await Promise.all([decide("e1"), decide("e2")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(used()).toBe(600);
  });
});
