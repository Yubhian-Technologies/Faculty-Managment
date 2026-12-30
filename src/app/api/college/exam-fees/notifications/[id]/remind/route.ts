export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { remindPending } from "@/lib/examFees/server";

// Exam Cell > Exam Fees > a notification's dashboard > Send Reminder: an alert to every pending student who can
// still pay (lib/examFees/server.ts remindPending; at most once every 6 hours).
type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    return NextResponse.json(await remindPending(db, collegeId, (await params).id, actor));
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id]/remind POST]");
  }
}
