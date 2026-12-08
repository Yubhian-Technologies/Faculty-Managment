export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { isCollegeAdmin, requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { retryBatch, TreeexError } from "@/lib/whatsapp/treeex";
import { runsCol } from "@/lib/whatsapp/server";
import { retryFailed } from "@/lib/whatsapp/singleSend";

// College Admin: retry a run's failed messages. One-by-one runs (mode SINGLE, lib/whatsapp/singleSend.ts retryFailed):
// Treeex's retry for each failed message it marks retryable, and messages Treeex refused before sending are queued
// again (new attempt key); permanent WhatsApp errors never. Older batch runs: POST /v1/messages/batch/{id}/retry
// {only_retryable: true}. The cron sends / reads them again.
type Params = { params: Promise<{ runId: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    if (!isCollegeAdmin(session)) return NextResponse.json({ error: "Only the College Admin can retry WhatsApp messages." }, { status: 403 });
    const { runId } = await params;
    const db = getAdminDb();
    const ref = runsCol(db, session.collegeId).doc(runId);
    const run = (await ref.get()).data() as { batchId?: string; mode?: string; counts?: Record<string, number> } | undefined;
    if (!run) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    let outcome: Record<string, number> | null = null;
    if (run.mode === "SINGLE") {
      outcome = await retryFailed(session.collegeId, ref);
      if (outcome.retried + outcome.requeued === 0) return NextResponse.json({ error: "None of the failed messages can be retried (the number is not on WhatsApp, or WhatsApp refused it for good)." }, { status: 409 });
    } else {
      if (!run.batchId) return NextResponse.json({ error: "This run was not sent to WhatsApp, so there is nothing to retry." }, { status: 409 });
      try {
        await retryBatch(run.batchId);
      } catch (e) {
        if (e instanceof TreeexError) return NextResponse.json({ error: `Unable to retry the messages: ${e.message}` }, { status: e.status === 429 ? 429 : 409 });
        throw e;
      }
    }
    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    await ref.update({ open: true, retriedAt: new Date().toISOString(), retriedBy: session.uid, retriedByName: actor });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "WHATSAPP_RETRIED", performedBy: session.uid, performedByName: actor, targetId: runId, details: { batchId: run.batchId ?? null, mode: run.mode ?? "BATCH", failedBefore: run.counts?.failed ?? null, ...(outcome ?? {}) },
    });
    return NextResponse.json({ ok: true, ...(outcome ?? {}) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/whatsapp/runs/[runId]/retry POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
