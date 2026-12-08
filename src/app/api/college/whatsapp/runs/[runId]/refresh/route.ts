export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { runsCol } from "@/lib/whatsapp/server";
import { refreshRunNow } from "@/lib/whatsapp/singleSend";

// Refresh Status on an automatic message run (HOD / Principal / VP / College Admin WhatsApp dashboards,
// RunStatusDetail): reads Treeex's delivery status of the run's messages still on their way right now instead of
// waiting for the 15-minute tick. Read only - never sends or re-sends (singleSend.ts refreshRunNow). Runs sent as one
// Treeex batch (older) have no per-message status and are refused.
type Params = { params: Promise<{ runId: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { runId } = await params;
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(runId)) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const ref = runsCol(getAdminDb(), session.collegeId).doc(runId);
    const run = (await ref.get()).data() as { mode?: string } | undefined;
    if (!run) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    if (run.mode !== "SINGLE") return NextResponse.json({ error: "This message went out as one batch, so there is no status per message to refresh." }, { status: 409 });
    return NextResponse.json(await refreshRunNow(ref));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/whatsapp/runs/[runId]/refresh POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
