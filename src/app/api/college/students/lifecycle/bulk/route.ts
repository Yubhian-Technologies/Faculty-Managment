export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { applyLifecycle, lifecycleCache, type LifecycleAction } from "@/lib/students/lifecycleServer";

// Several students at once (Detained & Discontinued register): DETAIN the students the HOD ticked (one reason for
// all), PLACE detained students into junior-batch sections (a section each), LEAVE_SECTION, DISCONTINUE. Each student
// goes through exactly the single-student rules (lib/students/lifecycleServer.ts), one at a time; a refused student
// changes nothing and never stops the others. `dryRun: true` checks every row and writes nothing (the preview).

const BULK_ACTIONS: LifecycleAction[] = ["DETAIN", "PLACE", "LEAVE_SECTION", "DISCONTINUE", "REMOVE"];
const MAX_ROWS = 100;

interface Row { studentId: string; targetSectionId?: string }

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { action?: LifecycleAction; rows?: Row[]; reason?: string; dryRun?: boolean };
    if (!body.action || !BULK_ACTIONS.includes(body.action)) return NextResponse.json({ error: "Select an action." }, { status: 400 });
    const rows = Array.isArray(body.rows) ? body.rows.filter((r) => r && typeof r.studentId === "string" && r.studentId) : [];
    if (rows.length === 0) return NextResponse.json({ error: "Select at least one student." }, { status: 400 });
    if (rows.length > MAX_ROWS) return NextResponse.json({ error: `Select at most ${MAX_ROWS} students at a time.` }, { status: 400 });
    if (new Set(rows.map((r) => r.studentId)).size !== rows.length) return NextResponse.json({ error: "A student is listed twice." }, { status: 400 });

    const db = getAdminDb();
    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const who = { collegeId: session.collegeId, uid: session.uid, role: session.role, name: actor.name };
    const cache = await lifecycleCache(db, who);
    const now = new Date();
    const results: { studentId: string; ok: boolean; error?: string; warning?: string; details?: Record<string, unknown> }[] = [];
    for (const r of rows) {
      const res = await applyLifecycle(db, who, cache, r.studentId, {
        action: body.action, reason: body.reason, targetSectionId: r.targetSectionId, now, dryRun: body.dryRun === true,
      });
      results.push(res.ok ? { studentId: r.studentId, ok: true, warning: res.warning, details: res.details } : { studentId: r.studentId, ok: false, error: res.error });
    }
    return NextResponse.json({ dryRun: body.dryRun === true, done: results.filter((r) => r.ok).length, refused: results.filter((r) => !r.ok).length, results });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/lifecycle/bulk POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
