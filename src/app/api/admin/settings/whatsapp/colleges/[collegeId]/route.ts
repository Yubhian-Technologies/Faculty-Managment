export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanTemplates } from "@/lib/whatsapp/rules";
import { collegeTemplatesRef, loadCollegeTemplates } from "@/lib/whatsapp/server";

// PUT { templates: { [kind]: TemplateSetting } } - one college's own automatic-message templates (a kind left out
// = that college uses the group default). History in colleges/{c}/settings/whatsappTemplates/history.

export async function PUT(request: Request, { params }: { params: Promise<{ collegeId: string }> }) {
  try {
    const session = await requireSuperAdmin();
    const { collegeId } = await params;
    const body = (await readJsonBody(request)) as { templates?: unknown };
    const r = cleanTemplates(body.templates);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const db = getAdminDb();
    if (!(await db.collection("colleges").doc(collegeId).get()).exists) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const before = await loadCollegeTemplates(db, collegeId);
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date();
    const ref = collegeTemplatesRef(db, collegeId);
    const batch = db.batch();
    batch.set(ref, { templates: r.value, updatedAt: now, updatedBy: session.uid, updatedByName: actor });
    batch.set(ref.collection("history").doc(), { at: now, byUid: session.uid, byName: actor, before, after: r.value });
    await batch.commit();
    await writeAuditLogSafe(db, collegeId, {
      action: "WHATSAPP_TEMPLATES_CHANGED", performedBy: session.uid, performedByName: actor, targetId: "whatsappTemplates",
      details: { kinds: Object.keys(r.value) },
    });
    return NextResponse.json({ templates: r.value });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp/colleges/[collegeId] PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
