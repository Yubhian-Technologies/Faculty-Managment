export const dynamic = "force-dynamic";

import { compareStudentsForList } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { istDateKey } from "@/lib/attendance/istTime";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { midReportFailure, requireMidReportHod } from "@/lib/whatsapp/midReportHttp";
import { groupKey, loadCollegeSettings, loadEffectiveTemplates, runGroupsCol, runsCol, type RunRow } from "@/lib/whatsapp/server";
import { KIND_LABEL, MESSAGE_KINDS, type MessageKind } from "@/lib/whatsapp/rules";

// HOD > WhatsApp Notifications > Dashboard: the AUTOMATIC messages to parents (Period-wise Absence, Consecutive Absence,
// Weekly Low Attendance, Monthly Statement - scheduled by the College Admin) for this HOD's own classes, this month and
// last: each run's date, message, which of their students were messaged (class by class, numbers masked) and the run's
// college-wide delivery counts (Treeex reports a batch as a whole). Plus the schedule. GET -> { schedule, runs }.

type Student = { studentId: string; name: string; rollNumber: string; to: string[] };

export async function GET() {
  try {
    const { session, db } = await requireMidReportHod();
    const { sections } = await scopedSections(db, session.collegeId, { kind: "hod", uid: session.uid });
    const keys = new Set(sections.map((s) => groupKey({ department: s.department, year: s.year, section: s.name })));
    const labelOf = new Map(sections.map((s) => [groupKey({ department: s.department, year: s.year, section: s.name }), s.label]));
    const today = istDateKey(new Date());
    const [y, m] = today.split("-").map(Number);
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    const deptMonths = [...new Set(sections.map((s) => s.department))].flatMap((d) => [`${d}|${today.slice(0, 7)}`, `${d}|${prev}`]);

    const groups: FirebaseFirestore.QueryDocumentSnapshot[] = [];
    for (let i = 0; i < deptMonths.length; i += 30) {
      groups.push(...(await runGroupsCol(db, session.collegeId).where("deptMonth", "in", deptMonths.slice(i, i + 30)).get()).docs);
    }
    const byRun = new Map<string, { runId: string; kind: MessageKind; date: string; classes: { label: string; count: number; students: Student[] }[] }>();
    for (const g of groups) {
      const d = g.data() as { runId: string; kind: MessageKind; date: string; department: string; year: number; section: string; count: number; students: Student[] };
      const k = groupKey(d);
      if (!keys.has(k)) continue;
      const r = byRun.get(d.runId) ?? { runId: d.runId, kind: d.kind, date: d.date, classes: [] };
      r.classes.push({ label: String(labelOf.get(k) ?? `${d.department} ${d.section}`), count: d.count, students: [...(d.students ?? [])].sort(compareStudentsForList) });
      byRun.set(d.runId, r);
    }
    const runIds = [...byRun.keys()];
    const runDocs = runIds.length ? await db.getAll(...runIds.map((id) => runsCol(db, session.collegeId).doc(id))) : [];
    const runs = runIds.map((id, i) => {
      const r = byRun.get(id)!;
      const row = runDocs[i].data() as RunRow | undefined;
      return {
        ...r, label: KIND_LABEL[r.kind],
        classes: r.classes.sort((a, b) => a.label.localeCompare(b.label)),
        students: r.classes.reduce((n, c) => n + c.count, 0),
        collegeRecipients: row?.recipients ?? null, status: row?.status ?? null, batchStatus: row?.batchStatus ?? null, counts: row?.counts ?? null,
      };
    }).sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));

    const [settings, templates] = await Promise.all([loadCollegeSettings(db, session.collegeId), loadEffectiveTemplates(db, session.collegeId)]);
    const schedule = MESSAGE_KINDS.map((k) => ({
      kind: k, label: KIND_LABEL[k], enabled: settings[k].enabled && !!templates[k], templateSet: !!templates[k],
      time: settings[k].time, day: settings[k].day ?? null, dayOfMonth: settings[k].dayOfMonth ?? null,
      minAbsentPeriods: settings[k].minAbsentPeriods ?? null, days: settings[k].days ?? null, threshold: settings[k].threshold ?? null,
      lastRunDate: settings[k].lastRunDate ?? null,
    }));
    return NextResponse.json({ schedule, runs, recipients: settings.recipients });
  } catch (err) {
    return midReportFailure(err, "[hod/whatsapp/automatic GET]");
  }
}
