export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { ownCampaign, sendNext } from "@/lib/whatsapp/midReportServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";

type Params = { params: Promise<{ id: string }> };

// Sends the campaign's next chunk (15 students, one message each) - called repeatedly by the HOD's page after they
// confirmed, until nothing is queued. Never sends a student twice (a saved Idempotency-Key per message).
export async function POST(_request: Request, { params }: Params) {
  try {
    const { session, db } = await requireMidReportHod();
    const { id } = await params;
    await ownCampaign(db, session.collegeId, session.uid, id);
    return NextResponse.json(await sendNext(db, session.collegeId, id));
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns/[id]/send POST]");
  }
}
