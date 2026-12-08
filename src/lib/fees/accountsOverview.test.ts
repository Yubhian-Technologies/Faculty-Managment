import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Accounts Dashboard: per college - fees (null while none are raised), this month's payroll run, event requests
// waiting for Accounts, online payments needing a refund.
vi.mock("@/lib/eventRequests/http", () => ({ actingUser: async (_db: unknown, s: { collegeId: string }) => ({ collegeId: s.collegeId }) }));
vi.mock("@/lib/eventRequests/service", () => ({ listInbox: async (_db: unknown, u: { collegeId: string }) => (u.collegeId === "c1" ? [{}, {}] : []) }));

import { accountsOverview } from "./accountsOverview";
import { recompute } from "./rules";

const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
const ay = (() => { const [y, m] = month.split("-").map(Number); const s = m >= 6 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, "0")}`; })();
const plan = [{ no: 1, label: "Full Fee", dueDate: "", percent: 100 }];
const base = { heads: [{ headId: "t", name: "Tuition", amount: 50000, frCovered: false, bankAccountId: null, bankAccountName: "", govt: 0, concession: 0, student: 50000 }], funding: "NFR" as const, concessions: [], paid: 20000, plan };
const acct = { id: `${ay}__s1`, academicYear: ay, studentId: "s1", rollNumber: "R1", name: "A", department: "CSE", section: "A", year: 1, courseId: "co", courseKey: "k", courseName: "B.Tech", batch: "2026-2030", admissionType: "X", category: "A", structureId: "x", govtReceived: 0, rev: 1, createdAt: "", updatedAt: "", updatedByName: "", ...base, ...recompute(base) };

describe("Accounts Dashboard overview", () => {
  it("fees per college (none raised = null), payroll this month, event requests, refunds", async () => {
    const db = new FakeFirestore({
      [`colleges/c1/studentFees/${acct.id}`]: acct,
      [`colleges/c1/payrollRuns/${month}`]: { status: "SUBMITTED", totals: { count: 12, net: 450000, shortfalls: 0 } },
      [`colleges/c1/payments/p1`]: { purpose: { kind: "FEE", accountId: acct.id, academicYear: ay }, status: "SUCCESS", amount: 100, needsRefund: true, createdAt: new Date().toISOString() },
    }) as unknown as FirebaseFirestore.Firestore;
    const out = await accountsOverview(db, { uid: "u", role: "ACCOUNTS", locationId: "L1" } as never, [{ id: "c1", name: "One" }, { id: "c2", name: "Two" }], true);
    const [one, two] = out.colleges;
    expect(one.fees).toMatchObject({ students: 1, raised: 50000, collected: 20000, balance: 30000, needsRefund: 1 });
    expect(one.payroll).toMatchObject({ status: "SUBMITTED", employees: 12, net: 450000 });
    expect(one.eventRequests).toBe(2);
    expect(two).toMatchObject({ fees: null, payroll: null, eventRequests: 0 });
  });
});
