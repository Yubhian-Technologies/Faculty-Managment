export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { sendTemplate, TreeexError } from "@/lib/whatsapp/treeex";
import { toE164 } from "@/lib/whatsapp/rules";
import { loadMidReportConfig, midReportConfigRef, sampleMidReportVariables } from "@/lib/whatsapp/midReportConfig";

type Params = { params: Promise<{ collegeId: string }> };

// Super Admin: ONE test of a college's SAVED HOD WhatsApp template (its Template ID + Channel ID) to a number, with
// sample values (POST /v1/messages) - proves the ids before HODs use it; works while still switched off. Check Status
// is the existing admin/settings/whatsapp/test/[messageId]. 202 = queued, not delivered.
export async function POST(request: Request, { params }: Params) {
  try {
    const session = await requireSuperAdmin();
    const { collegeId } = await params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId)) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const body = (await readJsonBody(request)) as { to?: unknown };
    const to = toE164(body.to);
    if (!to) return NextResponse.json({ error: "Enter a 10-digit mobile number." }, { status: 400 });
    const db = getAdminDb();
    const c = await loadMidReportConfig(db, collegeId, true);
    if (!c.templateId || !c.channelId) return NextResponse.json({ error: "Save this college's Template ID and Channel ID first." }, { status: 400 });
    // One key per test click (the minute), so a double click doesn't send twice.
    const idempotencyKey = `WAMR-TEST-${collegeId}-${to.slice(-10)}-${new Date().toISOString().slice(0, 16)}`;
    try {
      const r = await sendTemplate({ to, templateId: c.templateId, channelId: c.channelId, languageCode: c.languageCode || "en", variables: sampleMidReportVariables(c.variables), idempotencyKey });
      await midReportConfigRef(db, collegeId).collection("tests").doc(r.messageId || idempotencyKey)
        .set({ to: to.replace(/\d(?=\d{3})/g, "X"), templateId: c.templateId, channelId: c.channelId, at: new Date().toISOString(), by: session.uid, status: r.status });
      return NextResponse.json({ messageId: r.messageId, status: r.status, idempotentReplay: r.idempotentReplay });
    } catch (e) {
      if (e instanceof TreeexError) return NextResponse.json({ error: `Unable to send the test: ${e.message}`, code: e.code }, { status: e.status === 429 ? 429 : 409 });
      throw e;
    }
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp-mid-report/[collegeId]/test POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
