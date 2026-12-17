export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { counsellingSettingRef, counsellingSwitchState, expireCounsellingSwitch } from "@/lib/counselling/enabled";

// Counselling periods on / off for the caller's own college (lib/counselling/enabled.ts).
// GET -> { enabled, setting, byEnvironment, canEdit }   (Principal / VP; College Admin included)
// PUT { enabled: boolean } (College Admin only) -> { enabled, setting, byEnvironment }
// The COUNSELLING_PERIOD_COLLEGES environment variable still turns a college on; this setting cannot turn that off.

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const state = await counsellingSwitchState(getAdminDb(), session.collegeId);
    return NextResponse.json({ ...state, canEdit: session.realRole === "COLLEGE_ADMIN" });
  } catch (err) {
    return fail(err, "settings/counselling GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    if (session.realRole !== "COLLEGE_ADMIN") {
      return NextResponse.json({ error: "Only the College Admin can switch Counselling periods on or off." }, { status: 403 });
    }
    const raw = (await readJsonBody(request)) as { enabled?: unknown };
    if (typeof raw.enabled !== "boolean") return NextResponse.json({ error: "Choose on or off." }, { status: 400 });
    const db = getAdminDb();
    const ref = counsellingSettingRef(db, session.collegeId);
    const before = (await ref.get()).data()?.periodsEnabled === true;
    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? session.email;
    try {
      await ref.set({ periodsEnabled: raw.enabled, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
    } finally {
      expireCounsellingSwitch(session.collegeId);
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "COUNSELLING_PERIODS_SWITCHED", performedBy: session.uid, performedByName: actor, targetId: "counselling",
      details: { from: before, to: raw.enabled },
    });
    return NextResponse.json(await counsellingSwitchState(db, session.collegeId));
  } catch (err) {
    return fail(err, "settings/counselling PUT");
  }
}
