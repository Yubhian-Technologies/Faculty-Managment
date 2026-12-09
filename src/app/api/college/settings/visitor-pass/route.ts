export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { isCollegeAdmin, requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure, readJson } from "@/lib/visitorPasses/http";
import { ALLOWED_STAGES, APPLICANT_LABEL, STAGE_LABEL, VisitorPassError } from "@/lib/visitorPasses/rules";
import { actorOf, loadSettings, saveSettings } from "@/lib/visitorPasses/server";

// Settings > Visitor Passes: who approves each applicant's pass (or no approval), the gates, how long a pass may
// run, WhatsApp on / off. Principal / VP read; only the College Admin changes it.
export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const settings = await loadSettings(getAdminDb(), session.collegeId);
    return NextResponse.json({ settings, allowed: ALLOWED_STAGES, stageLabels: STAGE_LABEL, applicantLabels: APPLICANT_LABEL, canEdit: isCollegeAdmin(session) });
  } catch (err) {
    return failure(err, "college/settings/visitor-pass GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    if (!isCollegeAdmin(session)) throw new VisitorPassError("Only the College Admin can change the visitor pass settings.", 403, "FORBIDDEN");
    const db = getAdminDb();
    const settings = await saveSettings(db, session.collegeId, await actorOf(db, session), await readJson(request));
    return NextResponse.json({ settings });
  } catch (err) {
    return failure(err, "college/settings/visitor-pass PUT");
  }
}
