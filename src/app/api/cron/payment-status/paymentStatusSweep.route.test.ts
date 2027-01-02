import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

let fake = new FakeFirestore({ latencyMs: 0 });
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/payments/proxyPost", () => ({ paymentProxyConfigured: () => true }));
const calls: string[] = [];
let behaviour: (id: string) => "ok" | "refused" | "down" = () => "ok";
vi.mock("@/lib/payments/statusCheck", async () => {
  const { PaymentError } = await import("@/lib/payments/server");
  return {
    checkPaymentStatus: async (_db: unknown, collegeId: string, id: string) => {
      calls.push(`${collegeId}/${id}`);
      const b = behaviour(id);
      if (b === "refused") throw new PaymentError("Unable to check the status: refused", 503, "API_REFUSED");
      if (b === "down") throw new PaymentError("Unable to reach CCAvenue", 503, "UNREACHABLE");
      return { payment: {}, changed: true };
    },
  };
});

import { POST } from "./route";

const NOW = Date.now();
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const req = () => new Request("http://x/api/cron/payment-status", { method: "POST", headers: { authorization: "Bearer s3cret" } });

function seed({ exam = 0, fees = 0, examEnabled = true, feesEnabled = true } = {}) {
  fake.seed("colleges/c1", { name: "C1" });
  fake.seed("colleges/c1/paymentSettings/ccavenue", { enabled: feesEnabled });
  fake.seed("colleges/c1/paymentSettings/examCcavenue", { enabled: examEnabled });
  for (let i = 0; i < exam; i++) fake.seed(`colleges/c1/payments/E${String(i).padStart(3, "0")}`, { status: "INITIATED", createdAt: iso(600 + i), amount: 2250, purpose: { kind: "EXAM" } });
  for (let i = 0; i < fees; i++) fake.seed(`colleges/c1/payments/Z${i}`, { status: "INITIATED", createdAt: iso(3000 + i), amount: 5000, purpose: { kind: "CERTIFICATE" } });
}

describe("POST /api/cron/payment-status", () => {
  beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); calls.length = 0; behaviour = () => "ok"; process.env.CRON_SECRET = "s3cret"; });

  it("an account CCAvenue refuses is asked once per run, and the other account's payments are still checked", async () => {
    seed({ exam: 80, fees: 3 });
    behaviour = (id) => (id.startsWith("E") ? "refused" : "ok");
    const body = await (await POST(req())).json();
    expect(calls.filter((c) => c.includes("/E"))).toHaveLength(1);
    expect(calls.filter((c) => c.includes("/Z"))).toHaveLength(3);
    expect(body).toMatchObject({ checked: 4, changed: 3, failed: 1, skipped: 79, refusedAccounts: ["c1|EXAM"] });
  });

  it("checks exam payments when only the exam account is on", async () => {
    seed({ exam: 2, fees: 2, feesEnabled: false });
    await POST(req());
    expect(calls.sort()).toEqual(["c1/E000", "c1/E001"]);
  });

  it("stops the run when CCAvenue cannot be reached", async () => {
    seed({ fees: 5 });
    behaviour = () => "down";
    const body = await (await POST(req())).json();
    expect(calls).toHaveLength(1);
    expect(body.stopped).toBe("CCAvenue unreachable");
  });

  it("asks about at most 60 a run", async () => {
    seed({ exam: 70 });
    const body = await (await POST(req())).json();
    expect(body.checked).toBe(60);
  });

  it("refuses without the cron secret", async () => {
    expect((await POST(new Request("http://x", { method: "POST" }))).status).toBe(401);
  });
});
