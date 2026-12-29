import { beforeAll, describe, expect, it } from "vitest";
import { examReceiptInfo, readReceiptVerifyToken, receiptVerifyToken } from "./receiptVerify";
import { getExamFeeReceiptHTML, receivedRupees } from "@/lib/pdf/examFeeReceiptTemplate";
import type { Payment } from "@/types";

beforeAll(() => { process.env.SESSION_SECRET = "test-secret"; });

describe("exam fee receipt: digitally verified QR", () => {
  it("a token reads back to its college and payment; a changed one does not", () => {
    const t = receiptVerifyToken("col1", "EX123");
    expect(readReceiptVerifyToken(t)).toEqual({ collegeId: "col1", paymentId: "EX123" });
    const [c, , sig] = t.split(".");
    expect(readReceiptVerifyToken(`${c}.EX124.${sig}`)).toBeNull();
    expect(readReceiptVerifyToken(`col2.EX123.${sig}`)).toBeNull();
    expect(readReceiptVerifyToken("col1.EX123")).toBeNull();
    expect(readReceiptVerifyToken("a/b.c.d")).toBeNull();
  });

  it("prints the exam line like the paper receipt", () => {
    expect(examReceiptInfo({ year: 2, semester: 1, courseName: "B.Tech", regulation: "R22", examType: "SUPPLEMENTARY", examMonth: "2026-11" }))
      .toEqual({ examType: "Supplementary", particulars: expect.stringMatching(/^II-I B\.Tech \(R22\) Supplementary Examination \(Nov 2026\)$/) });
    expect(receivedRupees(400)).toBe("Four Hundred");
  });

  it("the receipt carries the subjects, total, words and the verified stamp with a QR", () => {
    const payment = {
      id: "EX123", receiptNo: "VWU/EX/26/11/0001", amount: 500, status: "SUCCESS", studentName: "TEST STUDENT", studentRollNumber: "23B05A0517",
      studentDepartment: "CSE", settledAt: "2026-11-02T05:00:00.000Z", createdAt: "2026-11-02T05:00:00.000Z", paymentMode: "UPI",
      purpose: { kind: "EXAM", notificationId: "n1", label: "Exam Fee", fine: 100, items: [{ subjectId: "s", code: "UGBS3T0822", name: "DISCRETE MATHEMATICS", fee: 400 }] },
    } as unknown as Payment;
    const html = getExamFeeReceiptHTML({ payment, college: { name: "Test College", place: "Bhimavaram" }, exam: { examType: "Supplementary", particulars: "II-I B.Tech (R22) Supplementary Examination (Nov 2026)" }, verifyUrl: "https://example.com/verify-receipt/x" });
    expect(html).toContain("Supplementary Examination Fee Receipt");
    expect(html).toContain("UGBS3T0822-DISCRETE MATHEMATICS");
    expect(html).toContain("Late Fee");
    expect(html).toContain("500 /-");
    expect(html).toContain("Received Rupees: Five Hundred");
    expect(html).toContain("DIGITALLY VERIFIED");
    expect(html).toContain("AUTHORIZED SIGNATURE");
    expect(html).toContain("<svg");
  });
});
