export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { loadCollegeSettings, loadEffectiveTemplates, runsCol, type RunRow } from "@/lib/whatsapp/server";
import { campaignsCol, type Campaign } from "@/lib/whatsapp/midReportServer";
import { KIND_LABEL, MESSAGE_KINDS } from "@/lib/whatsapp/rules";

// Principal / VP / College Admin > WhatsApp Notifications: the whole college's messages to parents, this month and
// last - the AUTOMATIC messages (schedule set by the College Admin, each run with its college-wide delivery counts)
// and the HODs' on-demand Mid reports (campaigns). Reads only run / campaign documents (no per-student messages);
// one run opens per department via ./[runId]. GET -> { schedule, recipients, runs, campaigns }.

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const today = istDateKey(new Date());
    const [y, m] = today.split("-").map(Number);
    const from = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
    const [runSnap, campSnap, settings, templates] = await Promise.all([
      runsCol(db, session.collegeId).where("date", ">=", from).get(),
      campaignsCol(db, session.collegeId).where("initiatedAt", ">=", from).get(),
      loadCollegeSettings(db, session.collegeId), loadEffectiveTemplates(db, session.collegeId),
    ]);
    const runs = runSnap.docs.map((d) => {
      const r = d.data() as RunRow;
      return {
        runId: d.id, kind: r.kind, label: KIND_LABEL[r.kind] ?? r.kind, date: r.date, students: r.students ?? 0, recipients: r.recipients ?? 0,
        noNumber: r.noNumber ?? 0, status: r.status, batchStatus: r.batchStatus ?? null, counts: r.counts ?? null, perMessage: r.mode === "SINGLE",
      };
    }).filter((r) => r.status !== "NOTHING_TO_SEND").sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));
    const campaigns = campSnap.docs.map((d) => {
      const c = d.data() as Campaign;
      return {
        id: d.id, midNumber: c.midNumber, year: c.year, semester: c.semester, sections: c.sectionLabels ?? [], status: c.status,
        counts: c.counts, byName: c.initiatedByName, at: c.initiatedAt,
      };
    }).sort((a, b) => b.at.localeCompare(a.at));
    const schedule = MESSAGE_KINDS.map((k) => ({
      kind: k, label: KIND_LABEL[k], enabled: settings[k].enabled && !!templates[k], templateSet: !!templates[k],
      time: settings[k].time, day: settings[k].day ?? null, dayOfMonth: settings[k].dayOfMonth ?? null,
      minAbsentPeriods: settings[k].minAbsentPeriods ?? null, days: settings[k].days ?? null, threshold: settings[k].threshold ?? null,
      lastRunDate: settings[k].lastRunDate ?? null,
    }));
    return NextResponse.json({ schedule, recipients: settings.recipients, runs, campaigns, today });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/whatsapp/dashboard GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
