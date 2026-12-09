export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireLocationMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure, readJson } from "@/lib/visitorPasses/http";
import { loadLocationSettings, saveLocationSettings } from "@/lib/visitorPasses/server";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { locationColleges } from "@/lib/visitorPasses/server";

// Administration > Settings > Visitor Pass Gates: the campus gates and the longest a visitor pass may run, for every
// college of the location (lib/visitorPasses). The gate desk reads; only the location Administration changes it.
export async function GET() {
  try {
    const session = await requireLocationMember("ADMINISTRATION", "VISITOR_PASS_ADMIN");
    return NextResponse.json({ settings: await loadLocationSettings(getAdminDb(), session.locationId), canEdit: session.role === "ADMINISTRATION" });
  } catch (err) {
    return failure(err, "location/visitor-pass-settings GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireLocationMember("ADMINISTRATION");
    const db = getAdminDb();
    const name = ((await db.collection("locations").doc(session.locationId).collection("locationUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const settings = await saveLocationSettings(db, session.locationId, { uid: session.uid, name }, await readJson(request));
    for (const c of await locationColleges(db, session.locationId)) {
      await writeAuditLogSafe(db, c.id, { action: "VISITOR_PASS_SETTINGS_CHANGED", performedBy: session.uid, performedByName: name, details: { gates: settings.gates, maxDays: settings.maxDays, by: "Location Administration" } });
    }
    return NextResponse.json({ settings });
  } catch (err) {
    return failure(err, "location/visitor-pass-settings PUT");
  }
}
