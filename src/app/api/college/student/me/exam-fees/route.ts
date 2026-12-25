export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent } from "@/lib/students/ownContext";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { activeCcavenue, paymentErrorResponse, PaymentError } from "@/lib/payments/server";
import { liveCheckPayments } from "@/lib/payments/liveCheck";
import { paymentOf, paymentRefs } from "@/lib/payments/server";
import { requireExamFeeOn } from "@/lib/examFees/http";
import { studentNotifications } from "@/lib/examFees/server";

// The signed-in student's exam fee notifications - always resolved from session.uid.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    await requireExamFeeOn(db, session.collegeId);
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) throw new PaymentError("Your login is not linked to a student record yet. Contact your College Office.", 404);
    if (passwordChangeRequired(own.student)) return passwordChangeRequiredResponse();

    // A UPI payment may not have come back to us: ask CCAvenue before answering.
    const mine = await paymentRefs(db, session.collegeId).payments.where("studentUid", "==", session.uid).get();
    const exam = mine.docs.map((d) => paymentOf(d.id, d.data())).filter((p) => p.purpose.kind === "EXAM");
    await liveCheckPayments(db, session.collegeId, exam, { uid: session.uid, name: own.student.name });

    const [notifications, account] = await Promise.all([
      studentNotifications(db, session.collegeId, own.student),
      activeCcavenue(db, session.collegeId, "EXAM"),
    ]);
    return NextResponse.json({ notifications, onlinePay: !!account });
  } catch (err) {
    return paymentErrorResponse(err, "[college/student/me/exam-fees GET]");
  }
}
