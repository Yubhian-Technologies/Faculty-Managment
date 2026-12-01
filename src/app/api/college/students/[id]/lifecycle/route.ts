export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { applyLifecycle, lifecycleCache, LIFECYCLE_ACTIONS, type LifecycleAction } from "@/lib/students/lifecycleServer";

// One student's lifecycle (lib/students/lifecycleServer.ts): DETAIN (stays in the section until the Class-Work End
// of the semester they are detained in, then leaves its roster), LEAVE_SECTION (a detained student out now), PLACE
// (same year, a junior batch's section), DISCONTINUE, REINSTATE (Principal / Vice Principal only). An HOD acts only
// inside their own department.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: LifecycleAction; targetSectionId?: string; reason?: string };
    if (!body.action || !LIFECYCLE_ACTIONS.includes(body.action)) {
      return NextResponse.json({ error: "Select an action." }, { status: 400 });
    }
    const db = getAdminDb();
    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const who = { collegeId: session.collegeId, uid: session.uid, role: session.role, name: actor.name };
    const result = await applyLifecycle(db, who, await lifecycleCache(db, who), id, { action: body.action, reason: body.reason, targetSectionId: body.targetSectionId });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, ...(result.warning ? { warning: result.warning } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/[id]/lifecycle POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
