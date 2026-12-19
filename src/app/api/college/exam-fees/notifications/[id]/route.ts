export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { deleteNotification, loadNotification, notificationReport, updateNotification } from "@/lib/examFees/server";

// Exam Cell: one notification with its payments (GET), save / release / close (PATCH), delete a draft.
type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    const notification = await loadNotification(db, collegeId, (await params).id);
    return NextResponse.json({ notification, report: await notificationReport(db, collegeId, notification) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id] GET]");
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    return NextResponse.json({ notification: await updateNotification(db, collegeId, (await params).id, body, actor) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id] PATCH]");
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    await deleteNotification(db, collegeId, (await params).id, actor);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id] DELETE]");
  }
}
