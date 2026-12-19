export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentProxyConfigured } from "@/lib/payments/proxyPost";
import { liveCheckPayments } from "@/lib/payments/liveCheck";
import { loadCcavenue, paymentErrorResponse, paymentOf, paymentRefs, paymentView } from "@/lib/payments/server";

// The student's own online payments, and whether their college takes online payment. A payment still not completed
// (from the last 2 hours) is asked about at CCAvenue first, at most every 15 s (lib/payments/liveCheck.ts).
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = paymentRefs(db, session.collegeId).payments.where("studentUid", "==", session.uid);
    const [settings, first] = await Promise.all([loadCcavenue(db, session.collegeId), own.get()]);
    let snap = first;
    // A payment still "not completed" is asked about at CCAvenue directly (lib/payments/liveCheck.ts): paying in a UPI
    // app often never brings the browser back, so this - not the return page - is what records it.
    const all = snap.docs.map((d) => paymentOf(d.id, d.data()));
    if (await liveCheckPayments(db, session.collegeId, all, { uid: session.uid, name: all[0]?.studentName ?? "Student" })) snap = await own.get();
    const payments = snap.docs.map((d) => paymentView(paymentOf(d.id, d.data()))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // Exam fees are paid into their own account, so a student who has paid those can check them too.
    const exam = payments.some((p) => p.purpose.kind === "EXAM") ? await loadCcavenue(db, session.collegeId, "EXAM") : null;
    const onlineEnabled = [settings, exam].some((x) => !!(x?.enabled && x.merchantId && x.accessCode && x.workingKeyEnc));
    return NextResponse.json({ onlineEnabled, canCheck: onlineEnabled && paymentProxyConfigured(), payments });
  } catch (err) {
    return paymentErrorResponse(err, "[college/payments/my GET]");
  }
}
