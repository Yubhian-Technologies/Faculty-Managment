export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanMidReportConfig, forgetMidReportConfig, midReportConfigRef, readMidReportConfig } from "@/lib/whatsapp/midReportConfig";

type Params = { params: Promise<{ collegeId: string }> };

// Super Admin: save one college's HOD WhatsApp Notifications setup (checked - cleanMidReportConfig). Every save keeps
// a before / after copy (settings/whatsappMidReport/history) and an audit entry in the college.
export async function PUT(request: Request, { params }: Params) {
  try {
    const session = await requireSuperAdmin();
    const { collegeId } = await params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId)) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const db = getAdminDb();
    const college = await db.collection("colleges").doc(collegeId).get();
    if (!college.exists) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const r = cleanMidReportConfig(await readJsonBody(request));
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const ref = midReportConfigRef(db, collegeId);
    const before = readMidReportConfig((await ref.get()).data());
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();
    const after = { ...r.value, updatedAt: now, updatedBy: session.uid, updatedByName: actor };
    const batch = db.batch();
    batch.set(ref, after);
    batch.set(ref.collection("history").doc(), { at: now, byUid: session.uid, byName: actor, before, after });
    await batch.commit();
    forgetMidReportConfig(collegeId);
    await writeAuditLogSafe(db, collegeId, {
      action: "WHATSAPP_MID_REPORT_SETTINGS_CHANGED", performedBy: session.uid, performedByName: actor, targetId: collegeId,
      details: { enabled: after.enabled, templateName: after.templateName, templateId: after.templateId, channelId: after.channelId, wasEnabled: before.enabled },
    });
    return NextResponse.json({ config: readMidReportConfig(after) });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp-mid-report/[collegeId] PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
