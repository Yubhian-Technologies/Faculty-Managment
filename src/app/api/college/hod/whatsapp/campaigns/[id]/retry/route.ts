export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ownCampaign, retryFailed } from "@/lib/whatsapp/midReportServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";

type Params = { params: Promise<{ id: string }> };

// Retries the campaign's failed messages that Treeex may retry (POST /v1/messages/{id}/retry, force false) - never a
// delivered, read or pending one, never a permanent WhatsApp failure. Audited.
export async function POST(request: Request, { params }: Params) {
  try {
    const { session, db, actor } = await requireMidReportHod();
    const { id } = await params;
    await ownCampaign(db, session.collegeId, session.uid, id);
    const body = (await readJsonBody(request).catch(() => ({}))) as { studentIds?: unknown };
    const ids = Array.isArray(body.studentIds) ? body.studentIds.map(String) : undefined;
    const res = await retryFailed(db, session.collegeId, id, actor, ids);
    await writeAuditLogSafe(db, session.collegeId, { action: "WHATSAPP_CAMPAIGN_RETRIED", performedBy: session.uid, performedByName: actor.name, targetId: id, details: { retried: res.retried, refused: res.refused } });
    return NextResponse.json(res);
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns/[id]/retry POST]");
  }
}
