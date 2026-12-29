export const dynamic = "force-dynamic";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { absentNoNumberIds, classLabels, loadCollegeSettings, runsCol, sectionOf, type RunRow } from "@/lib/whatsapp/server";
import { KIND_LABEL, recipientNumbers, type ContactFields } from "@/lib/whatsapp/rules";
import { classLineOf, monthRange, tallyMissing, type MissingRun } from "@/lib/whatsapp/missingNumbers";
import type { StudentRecord } from "@/types";

// Principal / VP / College Admin > WhatsApp Notifications > Students Without a Parent Number: the students one month's
// automatic alerts could not reach (no parent mobile number on record). GET ?month=YYYY-MM ->
// { month, alerts, students: [{ id, rollNumber, name, classLine, department, alerts, dates, hasNumberNow }], unlisted }.
// Runs record their students (`noNumberStudentIds`); an older Period-wise Absence Alert run is worked out again from
// its day's classes; any other older run is counted in `unlisted`. Same runs as the dashboard's totals.

const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export async function GET(req: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const month = new URL(req.url).searchParams.get("month") ?? "";
    const range = monthRange(month);
    if (!range) return NextResponse.json({ error: "Select a month." }, { status: 400 });
    const db = getAdminDb();
    const collegeId = session.collegeId;
    const [snap, settings] = await Promise.all([
      runsCol(db, collegeId).where("date", ">=", range.from).where("date", "<=", range.to).get(),
      loadCollegeSettings(db, collegeId),
    ]);
    const runs: MissingRun[] = [];
    let alerts = 0, unlisted = 0;
    for (const d of snap.docs) {
      const r = d.data() as RunRow;
      if (r.status === "NOTHING_TO_SEND" || !(r.noNumber > 0)) continue;
      alerts += r.noNumber;
      let ids = r.noNumberStudentIds ?? null;
      if (!ids && r.kind === "ABSENT_TODAY") ids = await absentNoNumberIds(db, collegeId, settings, r.date);
      if (!ids) { unlisted += r.noNumber; continue; }
      runs.push({ kind: r.kind, label: KIND_LABEL[r.kind] ?? r.kind, date: r.date, ids });
    }
    const tally = tallyMissing(runs);
    const college = db.collection("colleges").doc(collegeId);
    const labelOf = classLabels(db, collegeId);
    const students: {
      id: string; rollNumber: string; name: string; classLine: string; department: string;
      alerts: number; dates: string[]; hasNumberNow: boolean;
    }[] = [];
    const byId = new Map(tally.map((t) => [t.studentId, t]));
    for (const ids of chunk(tally.map((t) => t.studentId), 300)) {
      const docs = await db.getAll(...ids.map((id) => college.collection("students").doc(id)));
      for (const doc of docs) {
        if (!doc.exists) continue;
        const stu = doc.data() as StudentRecord & ContactFields;
        const t = byId.get(doc.id)!;
        const section = sectionOf(stu);
        const label = await labelOf(stu, section);
        students.push({
          id: doc.id, rollNumber: String(stu.rollNumber ?? ""), name: String(stu.name ?? ""),
          classLine: classLineOf(Number(stu.year) || 0, label.degree, label.semesterInYear, stu.section ? String(stu.section) : ""),
          department: String(stu.department ?? ""), alerts: t.alerts, dates: t.dates,
          hasNumberNow: recipientNumbers(stu, settings.recipients).length > 0,
        });
      }
    }
    students.sort((a, b) => a.classLine.localeCompare(b.classLine) || compareRollNumbers(a.rollNumber, b.rollNumber) || a.name.localeCompare(b.name));
    return NextResponse.json({ month, alerts, students, unlisted });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/whatsapp/missing-numbers GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
