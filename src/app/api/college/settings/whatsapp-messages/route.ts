export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { loadDashFilters } from "@/lib/dashboard/principalDashboardServer";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { isCollegeAdmin, requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { treeexConfigured } from "@/lib/whatsapp/treeex";
import { cleanCollegeSettings, MESSAGE_KINDS } from "@/lib/whatsapp/rules";
import { collegeSettingsRef, loadCollegeSettings, loadEffectiveTemplates, runsCol } from "@/lib/whatsapp/server";

// Settings > WhatsApp Messages to Parents (lib/whatsapp). The College Admin switches each message on and sets when it
// goes; the Principal / VP see it. GET -> { settings, canEdit, configured, templates: {kind: name}, runs (last 14) }.
// PUT (College Admin only) { recipients, ABSENT_TODAY: {enabled, time, minAbsentPeriods}, CONSECUTIVE_ABSENCE: {enabled, time, days},
// LOW_ATTENDANCE: {enabled, day, time, threshold}, MONTHLY_STATEMENT: {enabled, time, dayOfMonth} }.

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
    const db = getAdminDb();
    const [settings, templates, runs, filters] = await Promise.all([
      loadCollegeSettings(db, session.collegeId), loadEffectiveTemplates(db, session.collegeId),
      runsCol(db, session.collegeId).orderBy("startedAt", "desc").limit(14).get(),
      loadDashFilters(db, session.collegeId).catch(() => ({ combos: [] as { course: string; year: number; branch: string }[] })),
    ]);
    // "Send To" choices: every course / year / department that has a section (the dashboard filter's list).
    const audienceOptions = {
      courses: [...new Set(filters.combos.map((c) => c.course))].sort(),
      years: [...new Set(filters.combos.map((c) => c.year))].sort((a, b) => a - b),
      departments: [...new Set(filters.combos.map((c) => c.branch))].sort(),
      combos: filters.combos,
    };
    return NextResponse.json({
      settings, canEdit: isCollegeAdmin(session), configured: treeexConfigured(), audienceOptions,
      templates: Object.fromEntries(MESSAGE_KINDS.map((k) => [k, templates[k]?.template ?? null])),
      runs: runs.docs.map((d) => {
        const r = d.data();
        return { id: d.id, kind: r.kind, date: r.date, status: r.status, recipients: r.recipients ?? 0, students: r.students ?? 0, noNumber: r.noNumber ?? 0, batchStatus: r.batchStatus ?? null, counts: r.counts ?? {}, error: r.error ?? null, retriedAt: r.retriedAt ?? null };
      }),
    });
  } catch (err) {
    return fail(err, "settings/whatsapp-messages GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    if (!isCollegeAdmin(session)) return NextResponse.json({ error: "Only the College Admin can change the WhatsApp messages." }, { status: 403 });
    const r = cleanCollegeSettings(await readJsonBody(request));
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const db = getAdminDb();
    const before = await loadCollegeSettings(db, session.collegeId);
    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    // merge keeps each message's lastRunDate (never taken from the browser).
    await collegeSettingsRef(db, session.collegeId).set({ ...r.value, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "WHATSAPP_SETTINGS_CHANGED", performedBy: session.uid, performedByName: actor, targetId: "whatsappMessages",
      details: { before: { recipients: before.recipients, ...Object.fromEntries(MESSAGE_KINDS.map((k) => [k, before[k]])) }, after: r.value },
    });
    return NextResponse.json({ settings: await loadCollegeSettings(db, session.collegeId) });
  } catch (err) {
    return fail(err, "settings/whatsapp-messages PUT");
  }
}
