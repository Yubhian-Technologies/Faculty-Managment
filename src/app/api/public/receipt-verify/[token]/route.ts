export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { clientIp, rateLimit } from "@/lib/security/rateLimit";
import { readReceiptVerifyToken } from "@/lib/examFees/receiptVerify";
import { hasReceipt, paymentOf, paymentRefs, receiptCollege } from "@/lib/payments/server";

// The "Digitally Verified" QR on an exam fee receipt (lib/examFees/receiptVerify.ts): whoever holds the receipt
// sees that the college received the payment - receipt no, date, the student's name and Regd. No, the exam, the
// subjects and the amount, and whether it was refunded. Never the gateway's details or anything else.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const limited = rateLimit(`receipt-verify:${clientIp(request)}`, 60, 600_000);
    if (!limited.ok) return NextResponse.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429 });
    const t = readReceiptVerifyToken((await params).token);
    if (!t) return NextResponse.json({ valid: false }, { status: 404 });
    const db = getAdminDb();
    const snap = await paymentRefs(db, t.collegeId).payments.doc(t.paymentId).get();
    const p = snap.exists ? paymentOf(snap.id, snap.data()) : null;
    if (!p || p.purpose.kind !== "EXAM" || !hasReceipt(p)) return NextResponse.json({ valid: false }, { status: 404 });
    const college = await receiptCollege(db, t.collegeId);
    const refunded = p.refundedAmount ?? 0;
    return NextResponse.json({
      valid: true,
      receipt: {
        collegeName: college.name, receiptNo: p.receiptNo ?? p.id, paidAt: p.settledAt ?? p.createdAt,
        name: p.studentName, rollNumber: p.studentRollNumber, exam: p.purpose.label,
        subjects: p.purpose.items.map((i) => `${i.code} - ${i.name}`), fine: p.purpose.fine, amount: p.amount,
        refunded, status: p.status === "SUCCESS" ? "PAID" : p.status === "REFUNDED" ? "REFUNDED" : "PARTLY_REFUNDED",
      },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[public/receipt-verify GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
