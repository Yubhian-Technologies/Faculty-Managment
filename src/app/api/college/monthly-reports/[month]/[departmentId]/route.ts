export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { istDateKey } from "@/lib/attendance/istTime";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify, notifyRole } from "@/lib/notify";
import { cleanEntries, cleanHidden, freezeAutoPoints, isReportMonth, monthLabel, pointCount } from "@/lib/monthlyReport/rules";
import { loadAutoPoints } from "@/lib/monthlyReport/autoServer";
import { actorName, loadSections, reportId, reportsCol, toReport } from "@/lib/monthlyReport/server";

// Save / submit one department's Monthly Report (HOD of that department).
// PUT { entries: { sectionId: string[] }, hidden?: [{ key, text, reason }], rev, submit? } -> { report }
// Submit reads the automatic points again (never the browser's copy) and freezes them in autoEntries.
// A submitted report is read-only (later saves 409) until the Principal / VP use Allow Edit (POST below).

export async function PUT(request: Request, { params }: { params: Promise<{ month: string; departmentId: string }> }) {
  try {
    const session = await requireCollegeMember("HOD");
    const { month, departmentId } = await params;
    if (!isReportMonth(month, istDateKey().slice(0, 7))) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    const body = (await readJsonBody(request)) as { entries?: unknown; hidden?: unknown; rev?: unknown; submit?: unknown };
    const db = getAdminDb();
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false });
    const index = scope.ownDepartmentIds.indexOf(departmentId);
    if (index < 0) return NextResponse.json({ error: "You can fill the report only for a department you head." }, { status: 403 });
    const departmentName = scope.ownDepartmentNames[index] ?? "";
    const { sections } = await loadSections(db, session.collegeId);
    const entries = cleanEntries(body.entries, sections);
    if (typeof entries === "string") return NextResponse.json({ error: entries }, { status: 400 });
    const hidden = cleanHidden(body.hidden);
    if (typeof hidden === "string") return NextResponse.json({ error: hidden }, { status: 400 });
    const submit = body.submit === true;
    const autoEntries = submit
      ? freezeAutoPoints(await loadAutoPoints(db, session.collegeId, { id: departmentId, name: departmentName }, month), hidden, sections)
      : {};
    const points = pointCount(entries) + pointCount(autoEntries);
    if (submit && points === 0) return NextResponse.json({ error: "Add at least one point before submitting." }, { status: 400 });

    const name = await actorName(db, session.collegeId, session.uid);
    const ref = reportsCol(db, session.collegeId).doc(reportId(month, departmentId));
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.data();
      if (d?.status === "SUBMITTED") return { locked: true as const };
      const rev = (d?.rev as number | undefined) ?? 0;
      if (body.rev !== rev) return { stale: true as const };
      const now = new Date();
      const doc = {
        month, departmentId, departmentName, entries, autoEntries, hidden, rev: rev + 1,
        status: submit ? "SUBMITTED" : "DRAFT",
        updatedAt: now, updatedBy: session.uid, updatedByName: name,
        ...(submit ? { submittedAt: now, submittedBy: session.uid, submittedByName: name } : {}),
        ...(snap.exists ? {} : { createdAt: now }),
      };
      // Not { merge: true }: that deep-merges `entries`, bringing back the points of an emptied section.
      tx.set(ref, { ...d, ...doc });
      return { report: toReport(ref.id, { ...d, ...doc }) };
    });
    if ("locked" in result) return NextResponse.json({ error: "This report is already submitted and can't be changed." }, { status: 409 });
    if ("stale" in result) return NextResponse.json({ error: "This report was changed elsewhere. Reload the page and try again." }, { status: 409 });

    if (submit) {
      const title = "Monthly Report Submitted";
      const message = `${departmentName} submitted the Monthly Report for ${monthLabel(month)}.`;
      await Promise.all([
        notifyRole(db, session.collegeId, "PRINCIPAL", "MONTHLY_REPORT_SUBMITTED", title, message, "/principal/monthly-report"),
        notifyRole(db, session.collegeId, "VICE_PRINCIPAL", "MONTHLY_REPORT_SUBMITTED", title, message, "/principal/monthly-report"),
        writeAuditLogSafe(db, session.collegeId, {
          action: "MONTHLY_REPORT_SUBMITTED", performedBy: session.uid, performedByName: name, targetId: ref.id,
          details: { month, departmentName, points, hidden: hidden.length },
        }),
      ]);
    }
    return NextResponse.json(result);
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[monthly-reports/[month]/[departmentId] PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Allow Edit (Principal / VP / College Admin): a SUBMITTED report goes back to DRAFT so its HOD can correct it
// and submit again. POST { reason } -> { report }. The HOD who submitted it is notified.
export async function POST(request: Request, { params }: { params: Promise<{ month: string; departmentId: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const { month, departmentId } = await params;
    if (!isReportMonth(month, istDateKey().slice(0, 7))) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    const body = (await readJsonBody(request)) as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!reason) return NextResponse.json({ error: "Enter the reason." }, { status: 400 });
    const db = getAdminDb();
    const name = await actorName(db, session.collegeId, session.uid);
    const ref = reportsCol(db, session.collegeId).doc(reportId(month, departmentId));
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.data();
      if (d?.status !== "SUBMITTED") return { notSubmitted: true as const };
      const now = new Date();
      const doc = {
        status: "DRAFT", rev: ((d.rev as number | undefined) ?? 0) + 1,
        reopenedAt: now, reopenedBy: session.uid, reopenedByName: name, reopenReason: reason,
      };
      tx.update(ref, doc);
      return { report: toReport(ref.id, { ...d, ...doc }), submittedBy: d.submittedBy as string | undefined, departmentName: d.departmentName as string };
    });
    if ("notSubmitted" in result) return NextResponse.json({ error: "This report is not submitted, so it is already open for editing." }, { status: 409 });

    await Promise.all([
      result.submittedBy
        ? notify(db, session.collegeId, result.submittedBy, "MONTHLY_REPORT_REOPENED", "Monthly Report Opened for Editing",
          `${name} opened your Monthly Report for ${monthLabel(month)} for editing: ${reason}`, "/hod/monthly-report")
        : Promise.resolve(),
      writeAuditLogSafe(db, session.collegeId, {
        action: "MONTHLY_REPORT_REOPENED", performedBy: session.uid, performedByName: name, targetId: ref.id,
        details: { month, departmentName: result.departmentName, reason },
      }),
    ]);
    return NextResponse.json({ report: result.report });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[monthly-reports/[month]/[departmentId] POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
