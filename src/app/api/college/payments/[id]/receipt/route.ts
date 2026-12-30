export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { examReceiptExtras } from "@/lib/examFees/receiptVerify";
import { hasReceipt, PaymentError, paymentErrorResponse, paymentOf, paymentRefs, paymentView, paymentClassLine, receiptCollege, requirePaymentsManager } from "@/lib/payments/server";

// Accounts / Super Admin: a payment's fee receipt data (?collegeId) for printing / reprinting.
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const session = await requirePaymentsManager(db, request);
    const { id } = await params;
    const snap = await paymentRefs(db, session.collegeId).payments.doc(id).get();
    if (!snap.exists) throw new PaymentError("Payment not found", 404);
    const p = paymentOf(snap.id, snap.data());
    if (!hasReceipt(p)) throw new PaymentError("A receipt is given once the payment succeeds", 409);
    const [college, classLine, extras] = await Promise.all([receiptCollege(db, session.collegeId), paymentClassLine(db, session.collegeId, p), examReceiptExtras(db, session.collegeId, p, new URL(request.url).origin)]);
    return NextResponse.json({ payment: paymentView(p), college, classLine, ...(extras ?? {}) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/payments/[id]/receipt GET]");
  }
}
