export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { cleanSections } from "@/lib/monthlyReport/rules";
import { actorName, loadSections, sectionsRef } from "@/lib/monthlyReport/server";
import type { MonthlyReportSection } from "@/types/monthlyReport";

// Monthly Report sections (types/monthlyReport.ts).
// GET -> { sections, rev, canEdit }   (HOD, Principal / VP, College Office)
// PUT { sections, rev } -> { sections, rev }   (Principal / VP; College Admin included)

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
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD");
    const { sections, rev } = await loadSections(getAdminDb(), session.collegeId);
    return NextResponse.json({ sections, rev, canEdit: session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL" });
  } catch (err) {
    return fail(err, "monthly-reports/sections GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as { sections?: unknown; rev?: unknown };
    const db = getAdminDb();
    const ref = sectionsRef(db, session.collegeId);
    const name = await actorName(db, session.collegeId, session.uid);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const rev = (snap.data()?.rev as number | undefined) ?? 0;
      if (body.rev !== rev) return { conflict: true as const };
      const cleaned = cleanSections(body.sections, (snap.data()?.sections as MonthlyReportSection[] | undefined) ?? []);
      if (typeof cleaned === "string") return { error: cleaned };
      tx.set(ref, { sections: cleaned, rev: rev + 1, updatedAt: new Date(), updatedBy: session.uid, updatedByName: name });
      return { sections: cleaned, rev: rev + 1 };
    });
    if ("conflict" in result) return NextResponse.json({ error: "Someone else changed the sections. Reload the page and try again." }, { status: 409 });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "MONTHLY_REPORT_SECTIONS_CHANGED", performedBy: session.uid, performedByName: name, targetId: "monthlyReportSections",
      details: { sections: result.sections.filter((s) => s.active).map((s) => s.title) },
    });
    return NextResponse.json(result);
  } catch (err) {
    return fail(err, "monthly-reports/sections PUT");
  }
}
