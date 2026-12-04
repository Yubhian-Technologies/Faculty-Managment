export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { ownCampaign, refreshStatuses } from "@/lib/whatsapp/midReportServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";

type Params = { params: Promise<{ id: string }> };

// Reads the delivery status of the campaign's messages from Treeex (GET /v1/messages/{id}) - read only.
export async function POST(_request: Request, { params }: Params) {
  try {
    const { session, db } = await requireMidReportHod();
    const { id } = await params;
    await ownCampaign(db, session.collegeId, session.uid, id);
    return NextResponse.json(await refreshStatuses(db, session.collegeId, id));
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns/[id]/refresh POST]");
  }
}
