import { describe, expect, it } from "vitest";
import { buildDashboard, istDay, remindable, type DashStudent } from "./dashboard";
import { reminderAlert } from "./rules";
import type { ExamRegistration } from "@/types";

const st = (id: string, branch: string, section = "A"): DashStudent => ({ id, rollNumber: `26${id}`, name: `Student ${id}`, branch, section });
const reg = (studentId: string, branch: string, o: Partial<ExamRegistration> = {}): ExamRegistration => ({
  id: `n1__${studentId}`, collegeId: "c1", notificationId: "n1", studentId, studentUid: `u${studentId}`, rollNumber: `26${studentId}`, name: "", branch,
  paid: {}, finePaid: 0, payments: [], updatedAt: "", ...o,
});
const paid = (ids: string[], fee = 250) => Object.fromEntries(ids.map((s) => [s, { subjectId: s, code: s.toUpperCase(), name: s, fee, paymentId: "p", receiptNo: "r", paidAt: "" }]));
const n = { lastDate: "2027-01-05", subjects: [
  { subjectId: "s1", code: "S1", name: "One", fee: 250, offered: true, branches: ["CSE", "ECE"] },
  { subjectId: "s2", code: "S2", name: "Two", fee: 250, offered: true, branches: ["CSE"] },
  { subjectId: "s3", code: "S3", name: "Three", fee: 250, offered: false, branches: ["CSE"] },
] };

describe("exam fee dashboard", () => {
  const students = [st("1", "CSE"), st("2", "CSE"), st("3", "CSE", "B"), st("4", "ECE"), st("5", "ECE")];
  const regs = [
    reg("1", "CSE", { paid: paid(["s1", "s2"]), payments: [{ paymentId: "p1", receiptNo: "r1", amount: 500, fine: 0, subjectIds: ["s1", "s2"], at: "2026-12-29T05:00:00.000Z" }] }),
    reg("4", "ECE", { paid: paid(["s1"]), finePaid: 100, payments: [{ paymentId: "p2", receiptNo: "r2", amount: 350, fine: 100, subjectIds: ["s1"], at: "2027-01-06T20:00:00.000Z" }] }),
    reg("3", "CSE", { blocked: { reason: "Fee dues", byName: "Exam Cell", at: "" } }),
    // Paid, then left the list (e.g. detained since): still counted, so the money adds up.
    reg("9", "CSE", { paid: paid(["s1"]), payments: [{ paymentId: "p3", receiptNo: "r3", amount: 250, fine: 0, subjectIds: ["s1"], at: "2026-12-30T05:00:00.000Z" }] }),
  ];
  const payments = [
    { studentId: "2", status: "FAILED", createdAt: "2026-12-30T04:00:00.000Z", amount: 500 },
    { studentId: "2", status: "INITIATED", createdAt: "2026-12-31T04:00:00.000Z", amount: 500 },
    { studentId: "1", status: "SUCCESS", createdAt: "2026-12-29T04:59:00.000Z", amount: 500, refundedAmount: 250 },
  ];
  const d = buildDashboard(n, students, regs, payments);

  it("puts every student in one place and adds up the money", () => {
    expect(d.totals).toMatchObject({ eligible: 6, applied: 3, pending: 3, notStarted: 1, notCompleted: 1, blocked: 1, percent: 50, collected: 1100, lateFee: 100, latePayers: 1, refunds: 1, refundedAmount: 250 });
    expect(d.branches.map((b) => [b.branch, b.eligible, b.applied, b.pending, b.percent, b.collected])).toEqual([
      ["CSE", 4, 2, 2, 50, 750], ["ECE", 2, 1, 1, 50, 350],
    ]);
  });

  it("lists the pending students with why, and the last time they tried", () => {
    expect(d.pending.map((p) => [p.studentId, p.status, p.lastTried, p.blockedReason])).toEqual([
      ["2", "NOT_COMPLETED", "2026-12-31T04:00:00.000Z", null],
      ["3", "BLOCKED", null, "Fee dues"],
      ["5", "NOT_STARTED", null, null],
    ]);
    // A reminder never goes to a blocked student, nor to one with no login.
    expect(remindable(d, new Map([["2", "u2"], ["3", "u3"]]))).toEqual(["u2"]);
  });

  it("counts payments per IST day, late after the last date, and registrations per offered subject", () => {
    expect(istDay("2027-01-05T20:00:00.000Z")).toBe("2027-01-06");
    expect(d.days).toEqual([
      { date: "2026-12-29", payments: 1, late: false }, { date: "2026-12-30", payments: 1, late: false }, { date: "2027-01-07", payments: 1, late: true },
    ]);
    expect(d.subjects.map((s) => [s.code, s.registered, s.collected])).toEqual([["S1", 3, 750], ["S2", 1, 250]]);
  });

  it("an empty list gives no percent, not a division by zero", () => {
    expect(buildDashboard(n, [], [], []).totals.percent).toBeNull();
  });
});

describe("exam fee reminder text", () => {
  const nn = { title: "I B.Tech I Semester (R26) Regular", lastDate: "2027-01-05", slabs: [{ lastDate: "2027-01-09", fine: 100 }] };
  it("says the dates that still apply", () => {
    expect(reminderAlert(nn, "2027-01-02").message).toMatch(/Pay by 05\/01\/2027 without late fee, or up to 09\/01\/2027 with late fee\.$/);
    expect(reminderAlert(nn, "2027-01-07").message).toMatch(/pay with late fee by 09\/01\/2027\.$/);
    expect(reminderAlert(nn, "2027-01-02").title).toBe("Exam Fee Reminder: I B.Tech I Semester (R26) Regular");
  });
});
