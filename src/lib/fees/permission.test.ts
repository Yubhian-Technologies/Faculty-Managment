import { describe, expect, it } from "vitest";
import { checkPermissionInput, currentPermission, paidPartsChangeError, defaultAmount, feeStanding, minimumOnlineWith, newPermissionBlocked, overdueWithPermission, permissionState, statusLabelOf } from "./permission";
import type { StudentFeeAccount } from "@/types/fees";

// One head, two instalments: 60,000 due 2026-08-01 and 40,000 due 2027-03-01.
const acct = (paid: number) => {
  const a = {
    heads: [{ headId: "T", name: "Tuition", amount: 100000, frCovered: false, bankAccountId: null, bankAccountName: "", govt: 0, concession: 0, student: 100000 }],
    instalments: [
      { no: 1, label: "I", dueDate: "2026-08-01", amount: 60000, byHead: { T: 60000 } },
      { no: 2, label: "II", dueDate: "2027-03-01", amount: 40000, byHead: { T: 40000 } },
    ],
    paid, balance: 100000 - paid,
  };
  return a as unknown as StudentFeeAccount;
};
const perm = (parts: { amount: number; date: string }[], paidAtGrant = 10000, closed: null | { kind: "CANCELLED" | "REPLACED" } = null) => ({
  parts, amount: parts.reduce((n, p) => n + p.amount, 0), paidAtGrant,
  closed: closed ? { ...closed, at: "", byName: "", reason: "" } : null,
});

describe("fee permission", () => {
  it("checks the input", () => {
    const ctx = { today: "2026-11-30", balance: 90000, academicYear: "2026-27" };
    expect(checkPermissionInput({ kind: "SPLIT", reason: "UPI_LIMIT", parts: [{ amount: 50000, date: "2026-12-02" }, { amount: 40000, date: "2026-12-05" }] }, ctx))
      .toEqual({ input: { kind: "SPLIT", reason: "UPI_LIMIT", parts: [{ amount: 50000, date: "2026-12-02" }, { amount: 40000, date: "2026-12-05" }], amount: 90000 } });
    // A split never lowers the fee: the parts add up to the whole balance.
    expect(checkPermissionInput({ kind: "SPLIT", reason: "UPI_LIMIT", parts: [{ amount: 30000, date: "2026-12-02" }, { amount: 20000, date: "2026-12-05" }] }, ctx))
      .toMatchObject({ error: expect.stringMatching(/add up to the balance/) });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "OTHER", parts: [{ amount: 1, date: "2026-12-02" }] }, ctx)).toEqual({ error: "Enter the reason." });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 1, date: "2026-11-29" }] }, ctx)).toMatchObject({ error: expect.stringMatching(/before today/) });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 1, date: "2027-07-01" }] }, ctx)).toMatchObject({ error: expect.stringMatching(/30\/06\/2027/) });
    expect(checkPermissionInput({ kind: "SPLIT", reason: "UPI_LIMIT", parts: [{ amount: 1, date: "2026-12-05" }, { amount: 1, date: "2026-12-05" }] }, ctx)).toEqual({ error: "The date for part 2 must be after the date for part 1." });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 90001, date: "2026-12-05" }] }, ctx)).toMatchObject({ error: expect.stringMatching(/more than the balance/) });
    expect(checkPermissionInput({ kind: "SPLIT", reason: "UPI_LIMIT", parts: [{ amount: 1, date: "2026-12-05" }] }, ctx)).toEqual({ error: "Enter 2 or 3 parts of the split payment." });
  });

  it("splits into 3 parts too (dates in order, adding up to the balance), never 4", () => {
    const ctx = { today: "2026-11-30", balance: 90000, academicYear: "2026-27" };
    const three = [{ amount: 30000, date: "2026-12-02" }, { amount: 30000, date: "2027-01-05" }, { amount: 30000, date: "2027-02-05" }];
    expect(checkPermissionInput({ kind: "SPLIT", reason: "LOAN_PENDING", parts: three }, ctx)).toEqual({ input: { kind: "SPLIT", reason: "LOAN_PENDING", parts: three, amount: 90000 } });
    expect(checkPermissionInput({ kind: "SPLIT", reason: "LOAN_PENDING", parts: [three[0], three[1], { amount: 30000, date: "2027-01-05" }] }, ctx))
      .toEqual({ error: "The date for part 3 must be after the date for part 2." });
    expect(checkPermissionInput({ kind: "SPLIT", reason: "LOAN_PENDING", parts: [three[0], three[1], { amount: 20000, date: "2027-02-05" }] }, ctx))
      .toEqual({ error: "The 3 parts must add up to the balance (Rs. 90000). A split can't reduce the fee." });
    expect(checkPermissionInput({ kind: "SPLIT", reason: "LOAN_PENDING", parts: [...three, { amount: 1, date: "2027-03-05" }] }, ctx)).toEqual({ error: "Enter 2 or 3 parts of the split payment." });
  });

  it("a 3-part split: parts fill in order, the status says which part is paid, a paid part is fixed", () => {
    // Given with 10,000 already paid; parts 30,000 / 30,000 / 30,000.
    const p = perm([{ amount: 30000, date: "2026-12-02" }, { amount: 30000, date: "2027-01-05" }, { amount: 30000, date: "2027-02-05" }]);
    expect(permissionState(p, acct(40000), "2026-12-10")).toMatchObject({ status: "PART_PAID", next: { no: 2, amount: 30000, date: "2027-01-05" } });
    expect(statusLabelOf(permissionState(p, acct(40000), "2026-12-10"))).toBe("Part 1 Paid");
    expect(statusLabelOf(permissionState(p, acct(70000), "2027-01-10"))).toBe("Part 2 Paid");
    expect(permissionState(p, acct(70000), "2027-02-06")).toMatchObject({ status: "MISSED", late: 30000 });
    expect(permissionState(p, acct(100000), "2027-02-06").status).toBe("COMPLETED");
    expect(minimumOnlineWith(acct(70000), p, "2027-01-10", 0)).toBe(30000);
    const next = { kind: "SPLIT" as const, parts: [p.parts[0], { amount: 30000, date: "2027-01-20" }, p.parts[2]] };
    expect(paidPartsChangeError({ kind: "SPLIT", parts: p.parts }, next, 60000)).toMatch(/Part 2 is already paid/);
    expect(paidPartsChangeError({ kind: "SPLIT", parts: p.parts }, next, 30000)).toBeNull();
  });

  it("offers what is overdue, else the next instalment", () => {
    expect(defaultAmount(acct(10000), "2026-11-30")).toBe(50000);
    expect(defaultAmount(acct(60000), "2026-11-30")).toBe(40000);
  });

  it("holds the overdue back until each part's date, then shows it again", () => {
    const p = perm([{ amount: 30000, date: "2026-12-02" }, { amount: 20000, date: "2026-12-05" }]);
    // Before any payment: 50,000 overdue on the account, all held back.
    expect(overdueWithPermission(acct(10000), p, "2026-11-30")).toMatchObject({ overdue: 0, protectedAmount: 50000, baseOverdue: 50000 });
    expect(permissionState(p, acct(10000), "2026-11-30")).toMatchObject({ status: "ACTIVE", owed: 50000, next: { no: 1, amount: 30000, date: "2026-12-02" } });
    // Paying on the date is on time.
    expect(permissionState(p, acct(10000), "2026-12-02").status).toBe("ACTIVE");
    // Part 1 not paid by 02/12: missed; 30,000 overdue again, part 2 still held.
    expect(permissionState(p, acct(10000), "2026-12-03")).toMatchObject({ status: "MISSED", late: 30000 });
    expect(overdueWithPermission(acct(10000), p, "2026-12-03")).toMatchObject({ overdue: 30000, protectedAmount: 20000 });
    // Part 1 paid: PART_PAID, the next part is part 2.
    expect(permissionState(p, acct(40000), "2026-12-03")).toMatchObject({ status: "PART_PAID", next: { no: 2, amount: 20000 } });
    // Everything paid: completed, nothing overdue (instalment II is due only on 01/03/2027).
    expect(permissionState(p, acct(60000), "2026-12-03").status).toBe("COMPLETED");
    expect(overdueWithPermission(acct(60000), p, "2026-12-03")).toMatchObject({ overdue: 0, protectedAmount: 0 });
    // Cancelled: holds nothing back.
    expect(overdueWithPermission(acct(10000), perm(p.parts, 10000, { kind: "CANCELLED" }), "2026-11-30").overdue).toBe(50000);
  });

  it("online minimum is the part due now", () => {
    const p = perm([{ amount: 30000, date: "2026-12-02" }, { amount: 20000, date: "2026-12-05" }]);
    expect(minimumOnlineWith(acct(10000), p, "2026-11-30", 50000)).toBe(30000);
    expect(minimumOnlineWith(acct(25000), p, "2026-11-30", 35000)).toBe(15000);
    expect(minimumOnlineWith(acct(10000), null, "2026-11-30", 50000)).toBe(50000);
  });

  it("fee standing: clear / permitted / dues", () => {
    const p = perm([{ amount: 50000, date: "2026-12-10" }]);
    expect(feeStanding(acct(10000), p, "2026-11-30")).toMatchObject({ state: "PERMITTED", until: "2026-12-10" });
    expect(feeStanding(acct(10000), null, "2026-11-30")).toMatchObject({ state: "DUES", overdue: 50000 });
    expect(feeStanding(acct(60000), null, "2026-11-30").state).toBe("CLEAR");
    expect(feeStanding(null, null, "2026-11-30").state).toBe("CLEAR");
  });

  it("one running permission per account", () => {
    const p = perm([{ amount: 50000, date: "2026-12-10" }]);
    expect(newPermissionBlocked(p, acct(10000), "2026-11-30")).toMatch(/already/);
    expect(newPermissionBlocked(p, acct(10000), "2026-12-11")).toBeNull(); // missed -> may be replaced
    expect(newPermissionBlocked(null, acct(10000), "2026-11-30")).toBeNull();
    expect(currentPermission([{ createdAt: "1", closed: null, id: "a" }, { createdAt: "2", closed: null, id: "b" }, { createdAt: "3", closed: { kind: "CANCELLED" as const, at: "", byName: "", reason: "" }, id: "c" }])?.id).toBe("b");
  });
});

describe("fee permission beside other dues", () => {
  it("an instalment the permission does not cover stays overdue", () => {
    const p = { parts: [{ amount: 50000, date: "2027-03-10" }], amount: 50000, paidAtGrant: 10000, closed: null };
    expect(overdueWithPermission(acct(10000), p, "2027-03-05")).toMatchObject({ baseOverdue: 90000, protectedAmount: 50000, overdue: 40000 });
  });

  it("keeps a paid part as it was", () => {
    const old = { kind: "SPLIT" as const, parts: [{ amount: 50000, date: "2026-12-02" }, { amount: 40000, date: "2026-12-05" }] };
    expect(paidPartsChangeError(old, { kind: "SPLIT", parts: [{ amount: 50000, date: "2026-12-02" }, { amount: 40000, date: "2026-12-20" }] }, 50000)).toBeNull();
    expect(paidPartsChangeError(old, { kind: "SPLIT", parts: [{ amount: 50000, date: "2026-12-10" }, { amount: 40000, date: "2026-12-20" }] }, 50000)).toMatch(/Part 1 is already paid/);
    expect(paidPartsChangeError(old, { kind: "SPLIT", parts: [{ amount: 45000, date: "2026-12-02" }, { amount: 45000, date: "2026-12-20" }] }, 50000)).toMatch(/Part 1 is already paid/);
    expect(paidPartsChangeError(old, { kind: "EXTEND", parts: [{ amount: 90000, date: "2026-12-20" }] }, 50000)).toMatch(/type can't change/);
    expect(paidPartsChangeError(old, { kind: "SPLIT", parts: [{ amount: 45000, date: "2026-12-10" }, { amount: 45000, date: "2026-12-20" }] }, 20000)).toBeNull();
  });

  it("keeps the Extend Date amount to what is due", () => {
    const ctx = { today: "2026-11-30", balance: 90000, academicYear: "2026-27", extendAmount: 40000 };
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 40000, date: "2026-12-05" }] }, ctx)).toMatchObject({ input: { amount: 40000 } });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 30000, date: "2026-12-05" }] }, ctx)).toMatchObject({ error: expect.stringMatching(/can't be changed/) });
    expect(checkPermissionInput({ kind: "EXTEND", reason: "UPI_LIMIT", parts: [{ amount: 1, date: "2026-12-05" }] }, { ...ctx, extendAmount: 0 })).toMatchObject({ error: expect.stringMatching(/Nothing is due now/) });
  });
});
