export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { createNotification, listNotificationsWithCounts } from "@/lib/examFees/server";

// Exam Cell: exam fee notifications. GET lists them; POST creates a draft with its subject list.
export async function GET() {
  try {
    const db = getAdminDb();
    const { collegeId } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    return NextResponse.json({ notifications: await listNotificationsWithCounts(db, collegeId) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications GET]");
  }
}

export async function POST(request: Request) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    return NextResponse.json({ notification: await createNotification(db, collegeId, await readJsonBody(request), actor) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications POST]");
  }
}
