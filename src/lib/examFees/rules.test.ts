import { describe, expect, it } from "vitest";
import { applyExamPayment, chargeFor, cleanNotification, declarationError, fineFor, pickItems, releaseAlert, releaseExamPayment } from "./rules";
import type { ExamFeeNotification, ExamRegistration } from "@/types/examFees";

const dates = { lastDate: "2026-12-20", slabs: [{ lastDate: "2026-12-24", fine: 100 }, { lastDate: "2026-12-28", fine: 1000 }] };
const subjects: ExamFeeNotification["subjects"] = [
  { subjectId: "s1", code: "M1", name: "Maths", fee: 300, offered: true, branches: ["CSE"] },
  { subjectId: "s2", code: "P1", name: "Physics", fee: 250, offered: true, branches: ["CSE"] },
  { subjectId: "s3", code: "L1", name: "Lab", fee: 0, offered: true, branches: ["CSE"] },
  { subjectId: "s4", code: "X1", name: "Off", fee: 100, offered: false, branches: ["CSE"] },
];
const empty = (): ExamRegistration => ({
  id: "n1__st1", collegeId: "c1", notificationId: "n1", studentId: "st1", studentUid: "u1", rollNumber: "26A", name: "A",
  branch: "CSE", paid: {}, finePaid: 0, payments: [], updatedAt: "",
});

describe("late fee slabs", () => {
  it("is free until the last date, then by slab, then closed", () => {
    expect(fineFor(dates, "2026-12-20")).toBe(0);
    expect(fineFor(dates, "2026-12-21")).toBe(100);
    expect(fineFor(dates, "2026-12-24")).toBe(100);
    expect(fineFor(dates, "2026-12-25")).toBe(1000);
    expect(fineFor(dates, "2026-12-29")).toBeNull();
    expect(fineFor({ lastDate: "2026-12-20", slabs: [] }, "2026-12-21")).toBeNull();
  });

  it("charges the fine once, and only the difference in a later slab", () => {
    const items = [{ subjectId: "s1", code: "M1", name: "Maths", fee: 300 }];
    expect(chargeFor(items, 100, 0)).toEqual({ fees: 300, fine: 100, total: 400 });
    expect(chargeFor(items, 100, 100)).toEqual({ fees: 300, fine: 0, total: 300 });
    expect(chargeFor(items, 1000, 100)).toEqual({ fees: 300, fine: 900, total: 1200 });
    expect(chargeFor(items, 0, 100)).toEqual({ fees: 300, fine: 0, total: 300 });
  });
});

describe("picking subjects", () => {
  const eligible = new Set(["s1", "s2", "s3", "s4"]);
  it("takes the fee from the notification, never the browser", () => {
    const r = pickItems(subjects, eligible, {}, ["s1", "s2", "s1"]);
    expect(r).toEqual({ ok: true, items: [{ subjectId: "s1", code: "M1", name: "Maths", fee: 300 }, { subjectId: "s2", code: "P1", name: "Physics", fee: 250 }] });
  });
  it("refuses unknown, ineligible, unpriced, switched-off, paid and empty picks", () => {
    expect(pickItems(subjects, eligible, {}, []).ok).toBe(false);
    expect(pickItems(subjects, eligible, {}, ["zz"]).ok).toBe(false);
    expect(pickItems(subjects, new Set(["s2"]), {}, ["s1"]).ok).toBe(false);
    expect(pickItems(subjects, eligible, {}, ["s3"]).ok).toBe(false);
    expect(pickItems(subjects, eligible, {}, ["s4"]).ok).toBe(false);
    expect(pickItems(subjects, eligible, { s1: {} as never }, ["s1"]).ok).toBe(false);
  });
});

describe("recording a payment", () => {
  const pay = (id: string, ids: string[], fine = 0) => ({
    id, amount: ids.length * 300 + fine, fine, items: ids.map((s) => ({ subjectId: s, code: s, name: s, fee: 300 })),
  });

  it("marks the subjects paid with the receipt", () => {
    const r = applyExamPayment(empty(), pay("P1", ["s1"], 100), "VWU/EX/26/12/0001", "t1");
    expect(r.duplicate).toBe(0);
    expect(r.registration.paid.s1).toMatchObject({ paymentId: "P1", receiptNo: "VWU/EX/26/12/0001", fee: 300 });
    expect(r.registration.finePaid).toBe(100);
    expect(r.registration.payments).toHaveLength(1);
  });

  it("never records a subject twice: the second payment's share is owed back", () => {
    const first = applyExamPayment(empty(), pay("P1", ["s1"]), "r1", "t1").registration;
    const r = applyExamPayment(first, pay("P2", ["s1", "s2"]), "r2", "t2");
    expect(r.duplicate).toBe(300);
    expect(r.registration.paid.s1.paymentId).toBe("P1");
    expect(r.registration.paid.s2.paymentId).toBe("P2");
  });

  it("a full refund releases that payment's subjects and fine only", () => {
    let reg = applyExamPayment(empty(), pay("P1", ["s1"], 100), "r1", "t1").registration;
    reg = applyExamPayment(reg, pay("P2", ["s2"]), "r2", "t2").registration;
    const after = releaseExamPayment(reg, "P1", "t3");
    expect(Object.keys(after.paid)).toEqual(["s2"]);
    expect(after.finePaid).toBe(0);
    expect(after.payments.find((p) => p.paymentId === "P1")?.refundedAt).toBe("t3");
    expect(releaseExamPayment(after, "P1", "t4")).toEqual(after);
  });
});

describe("notification input", () => {
  const good = {
    title: "III Sem Regular", courseKey: "k", courseName: "B.Tech", courseIds: ["c"], year: 2, semester: 3,
    examType: "REGULAR", examMonth: "2027-01", lastDate: "2026-12-20", slabs: [{ lastDate: "2026-12-24", fine: 100 }],
  };
  it("accepts a good one", () => {
    const r = cleanNotification(good);
    expect(r.ok).toBe(true);
  });
  it.each([
    [{ title: " " }, /title/i],
    [{ year: 0 }, /year/i],
    [{ examType: "OTHER" }, /exam type/i],
    [{ examMonth: "Jan" }, /exam month/i],
    [{ lastDate: "20/12/2026" }, /last date/i],
    [{ slabs: [{ lastDate: "2026-12-19", fine: 100 }] }, /after/i],
    [{ slabs: [{ lastDate: "2026-12-24", fine: 100 }, { lastDate: "2026-12-28", fine: 50 }] }, /higher/i],
    [{ slabs: [{ lastDate: "2026-12-24", fine: -1 }] }, /fine/i],
    [{ examType: "REVALUATION" }, /revalued/i],
  ])("refuses %o", (over, message) => {
    const r = cleanNotification({ ...good, ...over });
    expect(r.ok ? "" : r.error).toMatch(message);
  });
});

describe("exam fee declaration", () => {
  it("is needed only when the notification has one, and only a real tick counts", () => {
    expect(declarationError({ declaration: "" }, undefined)).toBeNull();
    expect(declarationError({}, undefined)).toBeNull();
    expect(declarationError({ declaration: "   " }, undefined)).toBeNull();
    expect(declarationError({ declaration: "I agree." }, true)).toBeNull();
    for (const v of [undefined, false, "true", 1]) expect(declarationError({ declaration: "I agree." }, v)).toBe("Tick the declaration to pay.");
  });
});

describe("release alert says how the notification concerns the student", () => {
  const base = { title: "I B.Tech I Semester", year: 1, semester: 1, examMonth: "2027-01", lastDate: "2027-01-01", slabs: [{ lastDate: "2027-01-08", fine: 500 }] };
  it("Regular: their semester's exams, with both last dates", () => {
    const a = releaseAlert({ ...base, examType: "REGULAR" }, "released");
    expect(a.title).toBe("Exam Fee Open: I B.Tech I Semester");
    expect(a.message).toContain("Semester I-I Regular exams (Jan 2027) is open");
    expect(a.message).toContain("Pay by 01/01/2027 without late fee, or up to 08/01/2027 with late fee.");
  });
  it("Supplementary: subjects still to clear; Revaluation: the exam they sat", () => {
    expect(releaseAlert({ ...base, examType: "SUPPLEMENTARY", slabs: [] }, "released").message).toMatch(/^You have subjects to clear: .*Supplementary exam fee \(Jan 2027\).*Pay by 01\/01\/2027\.$/);
    expect(releaseAlert({ ...base, examType: "REVALUATION", target: { examType: "REGULAR", examHeld: "2026-11" } }, "released").message)
      .toContain("Revaluation is open for the Semester");
    expect(releaseAlert({ ...base, examType: "REVALUATION", target: { examType: "REGULAR", examHeld: "2026-11" } }, "released").message)
      .toContain("Regular exam you sat in Nov 2026");
  });
  it("dates changed", () => {
    const a = releaseAlert({ ...base, examType: "REGULAR" }, "dates-changed");
    expect(a.title).toBe("Exam Fee Dates Changed: I B.Tech I Semester");
    expect(a.message).toBe("The last dates have changed. Pay by 01/01/2027 without late fee, or up to 08/01/2027 with late fee.");
  });
});
