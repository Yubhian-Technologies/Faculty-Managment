export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";
import { groupKey, runGroupsCol, runsCol, type RunRow } from "@/lib/whatsapp/server";
import { messagesCol, type RunMessage } from "@/lib/whatsapp/singleSend";

// HOD > WhatsApp Notifications > Dashboard > one automatic message run: the delivery status of each message to THIS
// HOD's students only (their classes, scopedSections), class by class - sent / delivered / read / failed (with
// Treeex's reason) / still queued - and the counts for their students. Numbers masked. Runs sent one by one
// (mode SINGLE) only; an older batch run has no per-message status (`perMessage: false`).
type Params = { params: Promise<{ runId: string }> };
type Student = { studentId: string; name: string; rollNumber: string; to: string[] };
const mask = (to: string) => to.replace(/\d(?=\d{4})/g, "X");

export async function GET(_request: Request, { params }: Params) {
  try {
    const { session, db } = await requireMidReportHod();
    const { runId } = await params;
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(runId)) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const runRef = runsCol(db, session.collegeId).doc(runId);
    const run = (await runRef.get()).data() as RunRow | undefined;
    if (!run) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const { sections } = await scopedSections(db, session.collegeId, { kind: "hod", uid: session.uid });
    const labelOf = new Map(sections.map((s) => [groupKey({ department: s.department, year: s.year, section: s.name }), s.label]));
    const groups = (await runGroupsCol(db, session.collegeId).where("runId", "==", runId).get()).docs
      .map((d) => d.data() as { department: string; year: number; section: string; students: Student[] })
      .filter((g) => labelOf.has(groupKey(g)));
    const ids = [...new Set(groups.flatMap((g) => g.students.map((s) => s.studentId)))];

    const byStudent = new Map<string, { to: string; status: string; error: string | null; at: string | null }[]>();
    if (run.mode === "SINGLE") {
      for (let i = 0; i < ids.length; i += 30) {
        const snap = await messagesCol(runRef).where("studentId", "in", ids.slice(i, i + 30)).get();
        for (const d of snap.docs) {
          const m = d.data() as RunMessage;
          const list = byStudent.get(m.studentId) ?? [];
          list.push({ to: mask(m.to), status: m.status, error: m.status === "FAILED" ? m.errorMessage ?? m.errorCode ?? null : null, at: m.updatedAt ?? null });
          byStudent.set(m.studentId, list);
        }
      }
    }
    const counts = { messages: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
    for (const list of byStudent.values()) for (const m of list) {
      counts.messages += 1;
      if (m.status === "QUEUED") counts.queued += 1;
      else if (m.status === "DELIVERED") counts.delivered += 1;
      else if (m.status === "READ") counts.read += 1;
      else if (m.status === "FAILED") counts.failed += 1;
      else counts.sent += 1; // SUBMITTED / SENT: with WhatsApp, not delivered yet
    }
    const classes = groups.map((g) => ({
      label: String(labelOf.get(groupKey(g))),
      students: g.students.map((s) => ({ studentId: s.studentId, name: s.name, rollNumber: s.rollNumber, to: s.to, messages: byStudent.get(s.studentId) ?? [] }))
        .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber)),
    })).sort((a, b) => a.label.localeCompare(b.label));
    return NextResponse.json({ perMessage: run.mode === "SINGLE", batchStatus: run.batchStatus ?? null, counts, classes });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/automatic/[runId] GET]");
  }
}
