export const dynamic = "force-dynamic";

import { compareSubjects } from "@/lib/subjects/subjectOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { fetchSectionStudentsWithFormer } from "@/lib/students/sectionRoster";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { heldByBatch, heldFromCells, orderSessions, registerCells } from "@/lib/studentAttendance/periodRegister";
import { bfSubjectRows, loadSectionBroughtForward, rangeCovers } from "@/lib/studentAttendance/broughtForward";
import { loadRegisterExtras, loadRegisterMids } from "@/lib/studentAttendance/subjectRegisterServer";
import type { Section, StudentAttendanceSession } from "@/types";

// The faculty's period-wise Attendance Register for one section over a date range - the printed "Student Record ::
// Period Wise" sheet: a row per student, a column per class the faculty took (date + period), and in each cell either
//   A    absent that class (red on screen)
//   n    the number of classes the student has attended so far in this subject (1, 2, 3 ...)
//   OD   away on approved duty (held and attended, as in every report)
//   -    the student is not on that class's list (an elective / lab batch they are not in)
// `held` per student = the classes on their list; `batches` = classes held per lab batch (own + whole-section ones).
// One table per subject the faculty took (a subject and its lab = two tables).
//   GET ?sectionId=S&from=YYYY-MM-DD&to=YYYY-MM-DD[&assignmentId=A]   (assignmentId = just that subject)
//   ...&withExtras=1   each subject also gets `meta` (faculty, course, year, semester, academic year) and `assessment`
//                      (the Exam Cell's internal-marks components + submitted marks) for the printed register book
//   GET ?sectionId=S&optionsOnly=true                                  -> { subjects: [{ assignmentId, subjectId, subjectName, subjectCode }] }
//       the subjects this faculty has taken in the section, for the page's Subject picker, and `mids`: each Mid's sheet
//       dates (semester start / the day after the previous Mid's exams -> this Mid's last exam day, registerMids.ts)
// Brought forward: when the dates cover the WHOLE period of a student's brought-forward totals (the college's Excel for
// classes before the app, broughtForward.ts - the same rule as every report), that subject's totals come as the
// student's `bf` {held, attended} and the subject's `broughtForward` {from, to}. `held` / `attended` / the running count
// include them; the cells are only the dated classes. One cached read per section.
// Only the caller's OWN submitted classes are read (the sessions are keyed by their login), so no one sees another
// faculty member's register through it.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId")?.trim();
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    const optionsOnly = searchParams.get("optionsOnly") === "true";
    const onlyAssignment = searchParams.get("assignmentId")?.trim() || "";
    const withExtras = searchParams.get("withExtras") === "1";
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    if (!optionsOnly && (!DATE_RE.test(from) || !DATE_RE.test(to))) return NextResponse.json({ error: "Pick both a From and To date." }, { status: 400 });
    if (!optionsOnly && from > to) return NextResponse.json({ error: "The From date must be before the To date." }, { status: 400 });
    if (!optionsOnly && (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > MAX_DAYS) {
      return NextResponse.json({ error: "Pick a range of at most about a year." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const sectionSnap = await collegeRef.collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as Section;

    const snap = await collegeRef.collection("studentAttendance")
      .where("facultyId", "==", session.uid)
      .where("sectionId", "==", sectionId)
      .where("status", "==", "SUBMITTED")
      .get();
    const mine = snap.docs.map((d) => d.data() as StudentAttendanceSession);

    if (optionsOnly) {
      const seen = new Map<string, { assignmentId: string; subjectId: string; subjectName: string; subjectCode: string }>();
      for (const r of mine) if (!seen.has(r.assignmentId)) seen.set(r.assignmentId, { assignmentId: r.assignmentId, subjectId: r.subjectId, subjectName: r.subjectName, subjectCode: r.subjectCode });
      const mids = await loadRegisterMids(db, session.collegeId, { courseId: section.courseId, year: section.year });
      return NextResponse.json({ mids, subjects: [...seen.values()].sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode })) });
    }

    const sessions = mine
      .filter((r) => r.date >= from && r.date <= to)
      .filter((r) => !onlyAssignment || r.assignmentId === onlyAssignment);

    // One table per subject taught (per teaching assignment).
    const byAssignment = new Map<string, StudentAttendanceSession[]>();
    for (const r of sessions) byAssignment.set(r.assignmentId, [...(byAssignment.get(r.assignmentId) ?? []), r]);

    const roster = await fetchSectionStudentsWithFormer(collegeRef, {
      department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId,
    }, sessions);
    roster.sort(compareStudentsForList);
    const bfByStudent = await loadSectionBroughtForward(db, session.collegeId, sectionId);

    const subjects = [...byAssignment.entries()].map(([assignmentId, list]) => {
      const ordered = orderSessions(list);
      const columns = ordered.map((r) => ({ date: r.date, periodNumber: r.periodNumber ?? null, hours: 1, ...(r.labBatch ? { labBatch: r.labBatch } : {}) }));
      const listed = new Set<string>();
      for (const r of ordered) for (const e of r.entries ?? []) listed.add(e.studentId);

      const first = ordered[0];
      let bfPeriod: { from: string; to: string } | null = null;
      const students = roster
        .filter((s) => listed.has(s.id))
        .map((s) => {
          const records = (bfByStudent.get(s.id) ?? []).filter((r) => rangeCovers({ from, to }, r));
          const rows = bfSubjectRows(records, { from, to }).filter((r) => r.subjectId === first.subjectId);
          const bf = rows.length > 0 ? { held: rows.reduce((n, r) => n + r.held, 0), attended: rows.reduce((n, r) => n + r.attended, 0) } : null;
          if (bf && records.length > 0) {
            const span = { from: records.reduce((m, r) => (r.from < m ? r.from : m), records[0].from), to: records.reduce((m, r) => (r.to > m ? r.to : m), records[0].to) };
            bfPeriod = bfPeriod ? { from: span.from < bfPeriod.from ? span.from : bfPeriod.from, to: span.to > bfPeriod.to ? span.to : bfPeriod.to } : span;
          }
          const { cells, attended } = registerCells(ordered, s.id, bf?.attended ?? 0);
          return {
            id: s.id, rollNumber: s.rollNumber ?? "", name: s.name ?? "", cells, attended,
            held: heldFromCells(cells) + (bf?.held ?? 0), ...(bf ? { bf } : {}),
          };
        });

      return {
        assignmentId,
        subjectId: first.subjectId,
        subjectName: first.subjectName,
        subjectCode: first.subjectCode,
        classes: columns.length,
        // Per lab batch, so a split lab does not read as the sum of every batch's classes.
        batches: heldByBatch(ordered),
        ...(bfPeriod ? { broughtForward: bfPeriod } : {}),
        columns,
        students,
      };
    }).sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode }));

    // The register book's header and Assessment page: about 4 reads per subject, only when asked for.
    const withMore = withExtras
      ? await Promise.all(subjects.map(async (sub) => ({
        ...sub,
        ...(await loadRegisterExtras(db, collegeRef, {
          assignmentId: sub.assignmentId, subjectId: sub.subjectId, from,
          section: { name: section.name, department: section.department, courseId: section.courseId, courseName: section.courseName, year: section.year },
        })),
      })))
      : subjects;

    return NextResponse.json({
      section: { id: sectionId, name: section.name, year: section.year, department: section.department },
      from, to, subjects: withMore,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[class-work-records/register GET]", err);
    return NextResponse.json({ error: "Unable to load the register. Try again." }, { status: 500 });
  }
}
