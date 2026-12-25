export const dynamic = "force-dynamic";

import { compareSubjects } from "@/lib/subjects/subjectOrder";
import { hodSeesYear } from "@/lib/departments/hodYear";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { midMarksSheetsCol } from "@/lib/midMarks/server";
import type { MidMarksSheet } from "@/types/midMarks";
import type { StudentRecord } from "@/types";

// One student's Mid marks for the Individual Student attendance report's PDF (HOD of the student's department,
// Principal / VP, College Office): every Mid marks sheet of the student's current class (course + section + branch +
// year) that lists them, SUBMITTED or FROZEN - the same sheets the student's own Mid Marks page reads (FROZEN only
// there); `final` says whether the Exam Cell has frozen it. Totals out of the paper's own marks; "AB" = absent.
// Read only.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const studentId = new URL(request.url).searchParams.get("studentId") ?? "";
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(studentId)) return NextResponse.json({ error: "Select a student." }, { status: 400 });
    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("students").doc(studentId).get();
    if (!snap.exists) return NextResponse.json({ error: "Student not found. The record may have been deleted." }, { status: 404 });
    const st = { ...(snap.data() as StudentRecord), id: snap.id };
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await hodSeesYear(db, session.collegeId, scope, st)) && !(st.secondaryDepartment && await hodSeesYear(db, session.collegeId, scope, { ...st, department: st.secondaryDepartment }))) {
        return NextResponse.json({ error: "This student isn't in your department" }, { status: 403 });
      }
    }
    if (!st.courseId || !st.section) return NextResponse.json({ subjects: [] });
    const branches = new Set([st.department, st.secondaryDepartment].filter(Boolean) as string[]);
    const sheets = (await midMarksSheetsCol(db, session.collegeId).where("courseId", "==", st.courseId).where("sectionName", "==", st.section).get()).docs
      .map((d) => d.data() as MidMarksSheet)
      .filter((s) => (s.status === "SUBMITTED" || s.status === "FROZEN") && branches.has(s.department) && (s.year == null || st.year == null || s.year === st.year));

    const bySubject = new Map<string, { code: string; name: string; mids: { midNumber: number; total: number | null; outOf: number; absent: boolean; final: boolean }[] }>();
    for (const s of sheets) {
      const e = s.entries.find((x) => x.studentId === st.id);
      if (!e) continue;
      const cur = bySubject.get(s.subjectId) ?? { code: s.subjectCode ?? "", name: s.subjectName, mids: [] };
      cur.mids.push({ midNumber: s.midNumber, total: e.absent ? null : e.total ?? null, outOf: s.sheet.paperMax, absent: !!e.absent, final: s.status === "FROZEN" });
      bySubject.set(s.subjectId, cur);
    }
    const subjects = [...bySubject.values()]
      .map((x) => ({ ...x, mids: x.mids.sort((a, b) => a.midNumber - b.midNumber) }))
      .sort(compareSubjects);
    return NextResponse.json({ subjects });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-mid-marks GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
