export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { midReportFailure, readFilters, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";
import { loadReportRows } from "@/lib/whatsapp/midReportServer";

// HOD > WhatsApp Notifications > Fetch Student Academic Reports: one row per student of the picked sections (the
// HOD's only) - attendance, the Mid's published marks, masked parent number, eligibility and the template's values.
// Read only: nothing is sent or saved.
export async function POST(request: Request) {
  try {
    const { session, db, config } = await requireMidReportHod();
    const f = readFilters((await readJsonBody(request)) as Record<string, unknown>);
    const { rows } = await loadReportRows(db, session.collegeId, session.uid, f, config.variables, config.body);
    return NextResponse.json({ rows });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/preview POST]");
  }
}
