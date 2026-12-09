export const dynamic = "force-dynamic";

import { bfTotal, loadSectionBroughtForward } from "@/lib/studentAttendance/broughtForward";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { resolveSectionCurrentSemester, matchesCurrentSemester } from "@/lib/college/semester";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { indexSessions, tallyStudent, withPercent } from "@/lib/studentAttendance/counting";
import { istDateKey } from "@/lib/attendance/istTime";
import { listForSection } from "@/lib/classAdjustments/server";
import type { Section, StudentAttendanceSession, StudentRecord } from "@/types";

// A Class Representative's view of THEIR section (read only): attendance of the students and the class adjustments
// touching the section. The data belongs to the SECTION, not to the person - when the class in-charge gives the place
// to another student, the new Class Representative sees everything the previous one saw. Permissions of the section's
// students come from /api/college/student-permissions/section-approved (already a Class Representative feed).
//
// GET ?part=me          -> { isClassRepresentative, section }
// GET ?part=attendance  -> students with held / attended / % this semester, and who is absent today
// GET ?part=adjustments -> class adjustments (last 30 days and coming) with a leg in this section
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const part = new URL(request.url).searchParams.get("part") ?? "me";

    const studentSnap = await college.collection("students").where("uid", "==", session.uid).limit(1).get();
    if (studentSnap.empty) return NextResponse.json({ isClassRepresentative: false });
    const student = { ...(studentSnap.docs[0].data() as StudentRecord), id: studentSnap.docs[0].id };
    const sectionDoc = await findCurrentSectionDoc(db, session.collegeId, student);
    const section = sectionDoc ? ({ ...(sectionDoc.data() as Section), id: sectionDoc.id }) : null;
    const isCr = !!section?.classRepresentatives?.some((r) => r.studentId === student.id);
    if (!section || !isCr) {
      if (part === "me") return NextResponse.json({ isClassRepresentative: false });
      return NextResponse.json({ error: "Only a Class Representative can view this." }, { status: 403 });
    }
    const sectionInfo = {
      id: section.id, name: section.name, department: section.department, year: section.year,
      courseName: section.courseName ?? "", inchargeName: section.facultyInchargeName ?? "",
    };

    if (part === "me") return NextResponse.json({ isClassRepresentative: true, section: sectionInfo });

    if (part === "adjustments") {
      const rows = await listForSection(db, session.collegeId, section.id);
      return NextResponse.json({ section: sectionInfo, adjustments: rows });
    }

    if (part === "attendance") {
      const today = istDateKey(new Date());
      const semester = section.courseId ? await resolveSectionCurrentSemester(db, session.collegeId, section.courseId, Number(section.year)) : null;
      const [students, sessionsSnap] = await Promise.all([
        fetchSectionStudents(college, { department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId }),
        college.collection("studentAttendance").where("sectionId", "==", section.id).where("status", "==", "SUBMITTED").get(),
      ]);
      const sessions = sessionsSnap.docs.map((d) => d.data() as StudentAttendanceSession)
        .filter((s) => matchesCurrentSemester(s.semester, semester));
      const indexed = indexSessions(sessions);
      const todays = sessions.filter((s) => s.date === today);
      // Brought-forward totals (broughtForward.ts): this view counts every session of the section, so all of them.
      const bf = await loadSectionBroughtForward(db, session.collegeId, section.id);
      const rows = students
        .filter((s) => !(s as { detainedOutAt?: unknown }).detainedOutAt)
        .map((s) => {
          const own = tallyStudent(indexed, s.id, effectiveJoiningDate(s));
          const b = bfTotal(bf.get(s.id) ?? [], {});
          const t = withPercent({ held: own.held + b.held, attended: own.attended + b.attended });
          const absentPeriods = todays
            .filter((x) => x.entries.some((e) => e.studentId === s.id && e.status === "ABSENT"))
            .map((x) => x.periodNumber ?? 0).filter(Boolean).sort((a, b) => a - b);
          return {
            studentId: s.id, name: s.name, rollNumber: s.rollNumber ?? "",
            held: t.held, attended: t.attended, percentage: t.percentage, absentToday: absentPeriods,
          };
        })
        .sort((a, b) => (a.rollNumber || a.name).localeCompare(b.rollNumber || b.name, undefined, { numeric: true }));
      return NextResponse.json({ section: sectionInfo, date: today, semester, students: rows });
    }

    return NextResponse.json({ error: "Unknown request." }, { status: 400 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/class-representative/overview GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
