export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse, PaymentError } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { attachCircular, MAX_CIRCULAR_BYTES, removeCircular } from "@/lib/examFees/circular";

// Exam Cell: the printed circular (PDF) of one exam fee notification (lib/examFees/circular.ts).
// POST multipart { file } attaches or replaces it; DELETE removes it. Students open it from Exam Fees.
type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    const len = Number(request.headers.get("content-length") ?? 0);
    if (len > MAX_CIRCULAR_BYTES + 64 * 1024) throw new PaymentError("The file is larger than 10 MB. Upload a smaller file.");
    let form: FormData;
    try { form = await request.formData(); } catch { throw new PaymentError("Select a PDF file to upload."); }
    const file = form.get("file");
    if (!file || typeof file === "string") throw new PaymentError("Select a PDF file to upload.");
    const circular = await attachCircular(db, collegeId, (await params).id, { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }, actor);
    return NextResponse.json({ circular });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id]/circular POST]");
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const db = getAdminDb();
    const { collegeId, actor } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    await removeCircular(db, collegeId, (await params).id, actor);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/notifications/[id]/circular DELETE]");
  }
}
