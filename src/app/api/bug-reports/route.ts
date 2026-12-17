export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorName } from "@/lib/fees/http";
import { failure } from "@/lib/bugReports/http";
import { resolveReporterId } from "@/lib/bugReports/identity";
import { isOwnScreenshotUrl, reportInputSchema } from "@/lib/bugReports/rules";
import { REPORTER_ROLES, type BugReport, type BugReportStatus } from "@/lib/bugReports/types";

// Reports (bug reports with a screenshot). Anyone signed in raises one and sees only their own; the Super Admin sees all.
const COL = "bugReports";
const LIMIT = 200;

export async function GET(request: Request) {
  try {
    const session = await requireRole(...REPORTER_ROLES);
    const url = new URL(request.url);
    const all = url.searchParams.get("view") === "all";
    const isSuperAdmin = !!session.roles?.includes("SUPER_ADMIN");
    if (all && !isSuperAdmin) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });

    const col = getAdminDb().collection(COL);
    // One equality query (own) or one ordered query (all): no composite index; own reports are sorted here.
    const snap = all
      ? await col.orderBy("createdAt", "desc").limit(LIMIT).get()
      : await col.where("reporterUid", "==", session.uid).limit(LIMIT).get();
    let reports = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as BugReport);
    const status = url.searchParams.get("status");
    if (all && status) reports = reports.filter((r) => r.status === (status as BugReportStatus));
    reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return NextResponse.json({ reports });
  } catch (err) {
    return failure(err, "bug-reports GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole(...REPORTER_ROLES);
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request body" }, { status: 400 }); }
    const parsed = reportInputSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the report details." }, { status: 400 });
    const input = parsed.data;
    if (!isOwnScreenshotUrl(input.screenshotUrl, session.uid)) {
      return NextResponse.json({ error: "Upload the screenshot again." }, { status: 400 });
    }

    const db = getAdminDb();
    const name = (await actorName(db, session)) || session.email || session.uid;
    let collegeName = "";
    if (session.collegeId) {
      collegeName = ((await db.collection("colleges").doc(session.collegeId).get()).data() as { name?: string } | undefined)?.name ?? "";
    }
    const reporterId = await resolveReporterId(db, session);
    const now = new Date().toISOString();
    const ref = db.collection(COL).doc();
    const report: Omit<BugReport, "id"> = {
      title: input.title,
      description: input.description,
      url: input.url,
      screenshotUrl: input.screenshotUrl,
      status: "PENDING",
      reporterUid: session.uid,
      reporterName: name,
      reporterEmail: session.email ?? "",
      reporterRole: session.realRole || session.role,
      reporterIdLabel: reporterId?.label ?? "",
      reporterIdNumber: reporterId?.number ?? "",
      collegeId: session.collegeId ?? "",
      collegeName,
      createdAt: now,
      updatedAt: now,
      history: [{ action: "SUBMITTED", at: now, byUid: session.uid, byName: name }],
    };
    await ref.set(report);
    return NextResponse.json({ report: { id: ref.id, ...report } }, { status: 201 });
  } catch (err) {
    return failure(err, "bug-reports POST");
  }
}
