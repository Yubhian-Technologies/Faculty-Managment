export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { campaignsCol, ownCampaign, recipientView, type Recipient } from "@/lib/whatsapp/midReportServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";

type Params = { params: Promise<{ id: string }> };

// One of this HOD's campaigns with every recipient (numbers masked).
export async function GET(_request: Request, { params }: Params) {
  try {
    const { session, db } = await requireMidReportHod();
    const { id } = await params;
    const campaign = await ownCampaign(db, session.collegeId, session.uid, id);
    const recipients = (await campaignsCol(db, session.collegeId).doc(id).collection("recipients").get()).docs
      .map((d) => recipientView(d.data() as Recipient))
      .sort((a, b) => a.section.localeCompare(b.section, undefined, { numeric: true }) || a.rollNumber.localeCompare(b.rollNumber));
    return NextResponse.json({ campaign, recipients });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/campaigns/[id] GET]");
  }
}
