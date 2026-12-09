export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanWhatsappConfig, configRef, loadWhatsappConfig, VISITOR_PASS_VARIABLES } from "@/lib/visitorPasses/whatsapp";

// Super Admin: one college's Visitor Pass WhatsApp template (approved in Treeex): GET / PUT. {{1}}..{{7}} are fixed
// (lib/visitorPasses/whatsapp.ts). Each save keeps a before / after copy (history) and an audit entry.
type Params = { params: Promise<{ collegeId: string }> };
const deny = () => NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireSuperAdmin();
    const { collegeId } = await params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId)) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    return NextResponse.json({ config: await loadWhatsappConfig(getAdminDb(), collegeId), variables: VISITOR_PASS_VARIABLES });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return deny();
    console.error("[admin/settings/whatsapp-visitor-pass GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    const session = await requireSuperAdmin();
    const { collegeId } = await params;
    const db = getAdminDb();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId) || !(await db.collection("colleges").doc(collegeId).get()).exists) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    let cfg;
    try { cfg = cleanWhatsappConfig(await request.json()); } catch (e) { return NextResponse.json({ error: e instanceof SyntaxError ? "Enter the details and try again." : (e as Error).message }, { status: 400 }); }
    const ref = configRef(db, collegeId);
    const before = (await ref.get()).data() ?? null;
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();
    const after = { ...cfg, updatedAt: now, updatedBy: session.uid, updatedByName: actor };
    const batch = db.batch();
    batch.set(ref, after);
    batch.set(ref.collection("history").doc(), { at: now, byUid: session.uid, byName: actor, before, after });
    await batch.commit();
    await writeAuditLogSafe(db, collegeId, { action: "VISITOR_PASS_SETTINGS_CHANGED", performedBy: session.uid, performedByName: actor, targetId: collegeId, details: { whatsapp: { enabled: cfg.enabled, templateName: cfg.templateName, templateId: cfg.templateId, channelId: cfg.channelId } } });
    return NextResponse.json({ config: after });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return deny();
    console.error("[admin/settings/whatsapp-visitor-pass PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
