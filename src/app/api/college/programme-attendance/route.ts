export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { programmeErrorResponse } from "@/lib/programmes/access";
import { classAttendance } from "@/lib/programmes/summary";
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
import { college } from "@/lib/programmes/server";
import { PROGRAMME_LABELS, type ProgrammeKind } from "@/lib/programmes/rules";
import type { StudentRecord } from "@/types";

interface Mine { classId: string; subjectId: string; semester: number; batches?: Set<string>; own?: QueryDocumentSnapshot }

/**
 * A faculty member's Honors / Minor load rows of the academic year: two equality-only queries (no composite index
 * needed), which read nothing but a minimum charge for the many faculty who teach no such class - this card is on
 * every Mark Attendance visit. Should they ever be refused, it falls back to reading all of the person's assignments.
 */
async function programmeLoadRows(c: FirebaseFirestore.DocumentReference, facultyId: string, academicYear: string): Promise<QueryDocumentSnapshot[]> {
  const col = c.collection("teachingAssignments");
  try {
    const snaps = await Promise.all((["HONORS", "MINOR"] as const).map((kind) =>
      col.where("facultyId", "==", facultyId).where("programme", "==", kind).where("academicYear", "==", academicYear).get()));
    return snaps.flatMap((s) => s.docs);
  } catch (err) {
    console.error("[programme-attendance GET] programme query refused, reading all assignments", err);
    return (await col.where("facultyId", "==", facultyId).get()).docs;
  }
}

// Honors / Minor attendance, apart from regular attendance. A student gets their own subjects; a faculty member gets
// the register of each class they teach.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT", "HOD", "PANEL_MEMBER");
    const db = getAdminDb();
    const c = college(db, session.collegeId);
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);

    let studentId = "";
    const mine: Mine[] = [];
    if (session.role === "STUDENT") {
      const snap = await c.collection("students").where("uid", "==", session.uid).limit(1).get();
      if (snap.empty) return NextResponse.json({ classes: [] });
      if (passwordChangeRequired(snap.docs[0].data() as StudentRecord)) return passwordChangeRequiredResponse();
      studentId = snap.docs[0].id;
      const enrolled = await c.collection("openElectiveEnrollments").where("studentId", "==", studentId).where("academicYear", "==", academicYear).get();
      // The student's own enrolment is their row: the class's list is never read for a student.
      for (const d of enrolled.docs) if (d.get("programme")) mine.push({ classId: d.get("groupId"), subjectId: d.get("subjectId"), semester: d.get("semester"), own: d });
    } else {
      const facultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
      if (!facultyId) return NextResponse.json({ classes: [] });
      const taught = await programmeLoadRows(c, facultyId, academicYear);
      // The load row of a class (no section) stands for it; a class split into batches has one per batch the person
      // teaches, which add up to one register listing just those batches' students.
      for (const d of taught) {
        if (d.get("programme") && !d.get("sectionId") && d.get("academicYear") === academicYear) {
          const batch = String(d.get("electiveBatch") ?? "1");
          const have = mine.find((m) => m.classId === d.get("electiveGroupId") && m.semester === d.get("semester"));
          if (have) have.batches?.add(batch);
          else mine.push({ classId: d.get("electiveGroupId"), subjectId: d.get("subjectId"), semester: d.get("semester"), batches: new Set([batch]) });
        }
      }
    }

    const classes = await Promise.all(mine.map(async (m) => {
      const [subject, attendance, enrolled] = await Promise.all([
        c.collection("subjects").doc(m.subjectId).get(),
        classAttendance(db, session.collegeId, m.classId, { academicYear, semester: m.semester }),
        m.own
          ? Promise.resolve([m.own])
          : c.collection("openElectiveEnrollments").where("groupId", "==", m.classId).where("academicYear", "==", academicYear).where("semester", "==", m.semester).get().then((s) => s.docs),
      ]);
      const rows = enrolled
        .filter((d) => !studentId || d.get("studentId") === studentId)
        .filter((d) => !m.batches || m.batches.has(String(d.get("electiveBatch") ?? "1")))
        .map((d) => ({ name: String(d.get("studentName") ?? ""), rollNumber: String(d.get("rollNumber") ?? ""), ...(attendance.byStudent.get(d.get("studentId")) ?? { held: 0, attended: 0, percentage: 0 }) }))
        .sort(compareStudentsForList);
      const kind = enrolled[0]?.get("programme") as ProgrammeKind | undefined;
      return {
        classId: m.classId, semester: m.semester, kind: kind ? PROGRAMME_LABELS[kind] : "",
        subjectName: String(subject.get("name") ?? ""), subjectCode: String(subject.get("code") ?? ""), held: attendance.held, rows,
      };
    }));
    return NextResponse.json({ classes });
  } catch (err) {
    return programmeErrorResponse(err, "[programme-attendance GET]");
  }
}
