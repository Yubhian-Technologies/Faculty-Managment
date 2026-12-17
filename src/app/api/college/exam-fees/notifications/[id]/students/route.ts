export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { studentAction } from "@/lib/examFees/server";

// Exam Cell: block / unblock a student, add subjects for them, or take a paid subject off.
type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    await studentAction(db, collegeId, (await params).id, body, actor);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id]/students POST]");
  }
}
