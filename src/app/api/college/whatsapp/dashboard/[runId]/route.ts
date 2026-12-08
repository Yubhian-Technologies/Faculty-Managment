export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { groupKey, runsCol, type RunRow } from "@/lib/whatsapp/server";
import { classesWithStatus, countMessage, emptyCounts, groupLabel, isPerMessage, messagesByStudent, runGroupsOf, type DeliveryCounts } from "@/lib/whatsapp/runDetail";

// Principal / VP / College Admin > WhatsApp Notifications > one automatic message run.
//   no ?department -> { perMessage, departments: [{ department, students, counts }], counts } (every message of the run)
//   ?department=X  -> { perMessage, counts, classes } - that department's classes, each student's delivery status
// Numbers masked. An older batch run (not sent one by one) has no per-message status: students only.
type Params = { params: Promise<{ runId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { runId } = await params;
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(runId)) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const runRef = runsCol(db, session.collegeId).doc(runId);
    const run = (await runRef.get()).data() as RunRow | undefined;
    if (!run) return NextResponse.json({ error: "Message run not found. It may have been deleted." }, { status: 404 });
    const perMessage = isPerMessage(run);
    const department = (new URL(request.url).searchParams.get("department") ?? "").trim();
    const groups = await runGroupsOf(db, session.collegeId, runId);

    if (department) {
      const mine = groups.filter((g) => g.department === department);
      const { sections } = await scopedSections(db, session.collegeId, { kind: "college", filter: { department } });
      const labels = new Map(sections.map((s) => [groupKey({ department: s.department, year: s.year, section: s.name }), String(s.label)]));
      const ids = [...new Set(mine.flatMap((g) => g.students.map((s) => s.studentId)))];
      const byStudent = perMessage ? await messagesByStudent(runRef, ids) : new Map();
      const { counts, classes } = classesWithStatus(mine, byStudent, groupLabel(labels));
      return NextResponse.json({ perMessage, batchStatus: run.batchStatus ?? null, counts, classes });
    }

    const byStudent = perMessage ? await messagesByStudent(runRef, null) : new Map();
    const depts = new Map<string, { department: string; students: number; counts: DeliveryCounts }>();
    const total = emptyCounts();
    for (const g of groups) {
      const d = depts.get(g.department) ?? { department: g.department, students: 0, counts: emptyCounts() };
      d.students += g.students.length;
      for (const s of g.students) for (const m of byStudent.get(s.studentId) ?? []) { countMessage(d.counts, m.status); countMessage(total, m.status); }
      depts.set(g.department, d);
    }
    return NextResponse.json({ perMessage, batchStatus: run.batchStatus ?? null, counts: total, departments: [...depts.values()].sort((a, b) => a.department.localeCompare(b.department)) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/whatsapp/dashboard/[runId] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
