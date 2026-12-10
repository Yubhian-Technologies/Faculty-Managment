export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { toE164 } from "@/lib/whatsapp/rules";
import { sendTemplate, TreeexError } from "@/lib/whatsapp/treeex";
import { loadWhatsappConfig } from "@/lib/visitorPasses/whatsapp";

// Super Admin: send the college's saved Visitor Pass template to a number with sample values.
type Params = { params: Promise<{ collegeId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    await requireSuperAdmin();
    const { collegeId } = await params;
    const db = getAdminDb();
    const cfg = /^[A-Za-z0-9_-]{1,128}$/.test(collegeId) ? await loadWhatsappConfig(db, collegeId) : null;
    if (!cfg?.templateId || !cfg.channelId) return NextResponse.json({ error: "Save the Template ID and Channel ID first." }, { status: 409 });
    let to: string | null = null;
    try { to = toE164(((await request.json()) as { to?: unknown }).to); } catch { /* below */ }
    if (!to) return NextResponse.json({ error: "Enter a 10-digit mobile number." }, { status: 400 });
    const college = ((await db.collection("colleges").doc(collegeId).get()).data()?.name as string | undefined) ?? "College";
    const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
    try {
      const r = await sendTemplate({
        to, templateId: cfg.templateId, channelId: cfg.channelId, languageCode: cfg.languageCode, idempotencyKey: `VP-TEST-${collegeId}-${Date.now()}`,
        variables: ["Test Visitor", "College Office", college, "01/01/2027", "10:00 to 12:00", "VP-20270101-001", `${base}/visitor-pass/TESTTESTTESTTESTTEST`],
      });
      console.info("[whatsapp-visitor-pass test]", collegeId, to.replace(/\d(?=\d{3})/g, "X"), r.messageId);
      return NextResponse.json({ ok: true, messageId: r.messageId });
    } catch (e) {
      if (e instanceof TreeexError) return NextResponse.json({ error: `Unable to send: ${e.message}` }, { status: 409 });
      throw e;
    }
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp-visitor-pass test POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
