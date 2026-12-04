export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";
import { midReportOptions } from "@/lib/whatsapp/midReportServer";

// HOD > WhatsApp Notifications: the filters - the academic year, the HOD's years and sections, each year's semesters.
export async function GET() {
  try {
    const { session, db, config } = await requireMidReportHod();
    // The college's message text (header / approved body / footer) for the preview - never its ids.
    return NextResponse.json({ ...(await midReportOptions(db, session.collegeId, session.uid)), message: { header: config.header, body: config.body, footer: config.footer } });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/options GET]");
  }
}
