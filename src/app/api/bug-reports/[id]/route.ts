export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole, requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorName } from "@/lib/fees/http";
import { notify } from "@/lib/notify";
import { failure } from "@/lib/bugReports/http";
import { canMoveTo, statusUpdateSchema } from "@/lib/bugReports/rules";
import { BUG_REPORT_STATUS_LABELS, REPORTER_ROLES, type BugReport } from "@/lib/bugReports/types";

const COL = "bugReports";
const NOT_FOUND = { error: "Report not found. It may have been deleted." };

type Params = { params: Promise<{ id: string }> };

// One report: its raiser or the Super Admin.
export async function GET(_request: Request, { params }: Params) {
  try {
    const session = await requireRole(...REPORTER_ROLES);
    const { id } = await params;
    const snap = await getAdminDb().collection(COL).doc(id).get();
    if (!snap.exists) return NextResponse.json(NOT_FOUND, { status: 404 });
    const report = { id: snap.id, ...snap.data() } as BugReport;
    if (report.reporterUid !== session.uid && !session.roles?.includes("SUPER_ADMIN")) return NextResponse.json(NOT_FOUND, { status: 404 });
    return NextResponse.json({ report });
  } catch (err) {
    return failure(err, "bug-reports/[id] GET");
  }
}

// The Super Admin moves a report to In Progress or Resolved; every change is kept in its history. Resolved needs a reply
// (how it was resolved), sent to the person who raised it, who is then asked for feedback (feedback/route.ts).
export async function PATCH(request: Request, { params }: Params) {
  try {
    const session = await requireSuperAdmin();
    const { id } = await params;
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request body" }, { status: 400 }); }
    const parsed = statusUpdateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the status." }, { status: 400 });
    const { status, remark } = parsed.data;

    const db = getAdminDb();
    const name = (await actorName(db, session)) || session.email || session.uid;
    const ref = db.collection(COL).doc(id);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { error: NOT_FOUND, code: 404 } as const;
      const current = { id: snap.id, ...snap.data() } as BugReport;
      if (!canMoveTo(current.status, status)) {
        return { error: { error: `This report is already ${BUG_REPORT_STATUS_LABELS[current.status]}.` }, code: 409 } as const;
      }
      const now = new Date().toISOString();
      const next: BugReport = {
        ...current,
        status,
        updatedAt: now,
        history: [...current.history, { action: status, at: now, byUid: session.uid, byName: name, ...(remark ? { remark } : {}) }],
        ...(status === "RESOLVED" ? { resolvedAt: now, resolution: { reply: remark ?? "", at: now, byUid: session.uid, byName: name } } : {}),
      };
      if (status !== "RESOLVED") delete next.resolvedAt;
      // A new resolution asks for new feedback; the earlier answer stays in the history.
      if (status === "RESOLVED") delete next.feedback;
      const { id: _drop, ...doc } = next;
      void _drop;
      tx.set(ref, doc);
      return { report: next } as const;
    });
    if ("error" in result) return NextResponse.json(result.error, { status: result.code });

    // Resolved: tell the person who raised it (a login with no college has no inbox to hold it; they still see the status).
    const report = result.report;
    if (status === "RESOLVED" && report.collegeId) {
      await notify(db, report.collegeId, report.reporterUid, "BUG_REPORT_RESOLVED", "Report Resolved",
        `Your report "${report.title}" is resolved: ${remark ?? ""} Tell us whether the problem is fixed.`, `/reports?report=${report.id}`);
    }
    return NextResponse.json({ report });
  } catch (err) {
    return failure(err, "bug-reports/[id] PATCH");
  }
}
