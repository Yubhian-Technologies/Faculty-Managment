export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { MidReportError, campaignsCol, createCampaign, type Campaign } from "@/lib/whatsapp/midReportServer";
import { midReportFailure, readFilters, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";

// HOD > WhatsApp Notifications: GET = this HOD's campaigns (dashboard totals + history); POST = the HOD's confirmed
// send - creates the campaign (every student re-checked on the server); the page then sends it in chunks (/send).
export async function GET() {
  try {
    const { session, db } = await requireMidReportHod();
    const list = (await campaignsCol(db, session.collegeId).where("initiatedBy", "==", session.uid).get()).docs
      .map((d) => d.data() as Campaign)
      .sort((a, b) => b.initiatedAt.localeCompare(a.initiatedAt));
    const sum = (k: keyof Campaign["counts"]) => list.reduce((n, c) => n + (c.counts?.[k] ?? 0), 0);
    return NextResponse.json({
      campaigns: list.slice(0, 100),
      totals: {
        campaigns: list.length, selected: sum("total"),
        submitted: sum("total") - sum("queued"), delivered: sum("delivered") + sum("read"), failed: sum("failed"), pending: sum("pending"),
      },
    });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns GET]");
  }
}

export async function POST(request: Request) {
  try {
    const { session, db, actor, config } = await requireMidReportHod();
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const f = readFilters(body);
    const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String))].slice(0, 2000) : [];
    const resendRaw = body.resend as { reason?: unknown } | undefined;
    const resend = resendRaw ? { reason: String(resendRaw.reason ?? "").trim().slice(0, 300) } : undefined;
    if (resend && !resend.reason) throw new MidReportError("Enter the reason for sending again.");
    const c = await createCampaign(db, session.collegeId, actor, config, f, studentIds, resend);
    await writeAuditLogSafe(db, session.collegeId, {
      action: "WHATSAPP_CAMPAIGN_CREATED", performedBy: session.uid, performedByName: actor.name, targetId: c.id,
      details: { midNumber: f.midNumber, academicYear: f.academicYear, semester: f.semester, year: f.year, sections: c.sectionLabels, students: c.counts.total, ...(resend ? { resend: resend.reason } : {}) },
    });
    return NextResponse.json({ campaign: c }, { status: 201 });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns POST]");
  }
}
