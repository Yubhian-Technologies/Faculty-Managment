export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodSeesYear } from "@/lib/departments/hodYear";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { fetchSectionStudentsWithFormer } from "@/lib/students/sectionRoster";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { countsFromJoining, effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import type { Section, StudentAttendanceSession } from "@/types";

// One day of a class's attendance register: every student x every period of that day (the class in-charge's
// "Day Register"). Only SUBMITTED periods are shown; a period nobody has posted yet is simply not a column.
//   GET ?sectionId=<id>&date=YYYY-MM-DD
// -> { periods: [{ n, subjectName, subjectCode, facultyName }], students: [{ id, rollNumber, name, marks: { [n]: "P"|"A"|"OD"|null } }],
//      totals: { total, present, absent, onDuty, fullyAbsent } }
// "present" = students with no absent period that day, "absent" = students absent in at least one period.
// A split lab period has one session per batch; each student takes the mark of the session they are listed in.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Mark = "P" | "A" | "OD";
const short = (m: string | null | undefined): Mark | null => (m === "PRESENT" ? "P" : m === "ABSENT" ? "A" : m === "ON_DUTY" ? "OD" : null);

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "PANEL_MEMBER");
    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId")?.trim();
    const date = searchParams.get("date")?.trim() ?? "";
    if (!sectionId) return NextResponse.json({ error: "sectionId is required" }, { status: 400 });
    if (!DATE_RE.test(date)) return NextResponse.json({ error: "date must be a valid date (YYYY-MM-DD)" }, { status: 400 });

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as Section;

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!(await hodSeesYear(db, session.collegeId, scope, section))) {
        return NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
      }
    }
    // A class in-charge sees only the sections they are in charge of (their login uid or, on older records, their faculty doc id).
    if (session.role === "PANEL_MEMBER") {
      const candidateIds = await getFacultyIdCandidates(db, session.collegeId, session.uid);
      if (!section.facultyInchargeUid || !candidateIds.includes(section.facultyInchargeUid)) {
        return NextResponse.json({ error: "You are not the class incharge of this section" }, { status: 403 });
      }
    }

    const snap = await collegeRef.collection("studentAttendance")
      .where("sectionId", "==", sectionId)
      .where("date", "==", date)
      .get();
    const sessions = snap.docs
      .map((d) => d.data() as StudentAttendanceSession)
      .filter((s) => s.status === "SUBMITTED" && typeof s.periodNumber === "number");

    // The subject's own Short Code (e.g. "DAA") for the column heading; a subject without one keeps its code.
    const subjectIds = [...new Set(sessions.map((x) => x.subjectId).filter(Boolean))];
    const shortOf = new Map<string, string>();
    if (subjectIds.length) {
      const docs = await db.getAll(...subjectIds.map((id) => collegeRef.collection("subjects").doc(id)));
      for (const d of docs) {
        const sc = String((d.data() as { shortCode?: string } | undefined)?.shortCode ?? "").trim();
        if (sc) shortOf.set(d.id, sc);
      }
    }

    const periodMap = new Map<number, { n: number; subjects: Set<string>; codes: Set<string>; faculty: Set<string> }>();
    for (const s of sessions) {
      const n = s.periodNumber as number;
      const p = periodMap.get(n) ?? { n, subjects: new Set<string>(), codes: new Set<string>(), faculty: new Set<string>() };
      if (s.subjectName) p.subjects.add(s.subjectName);
      const label = shortOf.get(s.subjectId) || s.subjectCode;
      if (label) p.codes.add(label);
      if (s.facultyName) p.faculty.add(s.facultyName);
      periodMap.set(n, p);
    }
    const periods = [...periodMap.values()]
      .sort((a, b) => a.n - b.n)
      .map((p) => ({ n: p.n, subjectName: [...p.subjects].join(" / "), subjectCode: [...p.codes].join(" / "), facultyName: [...p.faculty].join(" / ") }));

    // The roster of the day: today's section members, plus anyone a posted period lists who has since left it.
    const roster = await fetchSectionStudentsWithFormer(collegeRef, {
      department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId,
    }, sessions);
    roster.sort(compareStudentsForList);

    const students: { id: string; rollNumber: string; name: string; marks: Record<number, Mark | null>; absentPeriods: number }[] = [];
    let present = 0, absent = 0, onDuty = 0, fullyAbsent = 0;
    for (const stu of roster) {
      if (!countsFromJoining(date, effectiveJoiningDate(stu))) continue;
      const marks: Record<number, Mark | null> = {};
      let listed = 0, absentCount = 0, presentCount = 0, odCount = 0;
      for (const p of periods) {
        let mark: Mark | null = null;
        for (const s of sessions) {
          if (s.periodNumber !== p.n) continue;
          const e = (s.entries ?? []).find((x) => x.studentId === stu.id);
          if (e) { mark = short(e.status); break; }
        }
        marks[p.n] = mark;
        if (mark) listed += 1;
        if (mark === "A") absentCount += 1;
        else if (mark === "P") presentCount += 1;
        else if (mark === "OD") odCount += 1;
      }
      // A student listed in none of the day's periods (not on any of those rosters) is shown, but kept out of the counts.
      if (listed > 0) {
        if (absentCount > 0) absent += 1; else present += 1;
        if (odCount > 0 && absentCount === 0) onDuty += 1;
        if (presentCount === 0 && odCount === 0 && absentCount > 0) fullyAbsent += 1;
      }
      students.push({ id: stu.id, rollNumber: stu.rollNumber ?? "", name: stu.name ?? "", marks, absentPeriods: absentCount });
    }

    return NextResponse.json({
      section: { id: sectionId, name: section.name, year: section.year, department: section.department },
      date,
      periods,
      students,
      totals: { total: present + absent, present, absent, onDuty, fullyAbsent },
    });
  } catch (error) {
    if (error instanceof Error && (error.message === "UNAUTHORIZED" || error.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[section-day-register]", error);
    return NextResponse.json({ error: "Unable to load the register. Try again." }, { status: 500 });
  }
}
