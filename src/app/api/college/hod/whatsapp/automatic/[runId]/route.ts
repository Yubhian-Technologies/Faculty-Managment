export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";
import { groupKey, runsCol, type RunRow } from "@/lib/whatsapp/server";
import { classesWithStatus, groupLabel, isPerMessage, messagesByStudent, runGroupsOf } from "@/lib/whatsapp/runDetail";

// HOD > WhatsApp Notifications > Dashboard > one automatic message run: the delivery status of each message to THIS
// HOD's students only (their classes, scopedSections), class by class - sent / delivered / read / failed (with
// Treeex's reason) / still queued - and the counts for their students. Numbers masked. Runs sent one by one
// (mode SINGLE) only; an older batch run has no per-message status (`perMessage: false`).
type Params = { params: Promise<{ runId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const { session, db } = await requireMidReportHod();
    const { runId } = await params;
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(runId)) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const runRef = runsCol(db, session.collegeId).doc(runId);
    const run = (await runRef.get()).data() as RunRow | undefined;
    if (!run) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const { sections } = await scopedSections(db, session.collegeId, { kind: "hod", uid: session.uid });
    const labels = new Map(sections.map((s) => [groupKey({ department: s.department, year: s.year, section: s.name }), String(s.label)]));
    const groups = (await runGroupsOf(db, session.collegeId, runId)).filter((g) => labels.has(groupKey(g)));
    const ids = [...new Set(groups.flatMap((g) => g.students.map((s) => s.studentId)))];
    const byStudent = isPerMessage(run) ? await messagesByStudent(runRef, ids) : new Map();
    const { counts, classes } = classesWithStatus(groups, byStudent, groupLabel(labels));
    return NextResponse.json({ perMessage: isPerMessage(run), batchStatus: run.batchStatus ?? null, counts, classes });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/automatic/[runId] GET]");
  }
}
