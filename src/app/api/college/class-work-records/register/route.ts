export const dynamic = "force-dynamic";

import { compareSubjects } from "@/lib/subjects/subjectOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { fetchSectionStudentsWithFormer } from "@/lib/students/sectionRoster";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { heldByBatch, heldFromCells, orderSessions, registerCells } from "@/lib/studentAttendance/periodRegister";
import { isPermissionEntry } from "@/lib/studentAttendance/counting";
import { loadSectionBroughtForward, rangeCovers } from "@/lib/studentAttendance/broughtForward";
import { loadBfSpread, loadRegisterExtras, loadRegisterMids } from "@/lib/studentAttendance/subjectRegisterServer";
import { loadEffectiveTiming, semesterOnDate } from "@/lib/college/semester";
import { semesterIsOver } from "@/lib/teaching/assignmentSemester";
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
//       the subjects this faculty has taken in the section, for the page's Subject picker (`previous: true` = only in
//       semesters whose Semester End has passed), and `mids`: each Mid's sheet
//       dates (semester start / the day after the previous Mid's exams -> this Mid's last exam day, registerMids.ts)
// Brought forward (the college's Excel totals for classes before the app, broughtForward.ts): laid out as dated classes
// on the subject's timetable periods (bfSpread.ts - the real dates were never recorded, so the absences are spread
// evenly; those columns carry `rebuilt: true` and the subject `rebuiltFrom` {from, to}), then only the ones inside the
// register's dates are shown. When the timetable can't hold them, the totals come as the student's `bf` {held,
// attended} + the subject's `broughtForward` instead (a B/F column), only when the dates cover their whole period.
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
      const [mids, timing] = await Promise.all([
        loadRegisterMids(db, session.collegeId, { courseId: section.courseId, year: section.year }),
        section.courseId ? loadEffectiveTiming(db, session.collegeId, section.courseId, section.year) : null,
      ]);
      // A class saved before semester tags is placed by its date.
      const running = new Set(mine
        .filter((r) => !semesterIsOver(r.semester ?? semesterOnDate(timing, new Date(`${r.date}T06:00:00Z`)), timing))
        .map((r) => r.assignmentId));
      const options = [...seen.values()].map((s) => (running.has(s.assignmentId) ? s : { ...s, previous: true }));
      return NextResponse.json({ mids, subjects: options.sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode })) });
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

    // Subjects whose Excel totals (brought forward) fall in the dates are listed even with no class posted in the app
    // yet (a Mid 1 sheet of a period the app never recorded): their teaching assignment is the faculty's own one for
    // that subject in the section.
    const bfSubjects = new Set<string>();
    for (const recs of bfByStudent.values()) for (const r of recs) if (r.from <= to && r.to >= from) for (const row of r.rows) if (row.subjectId) bfSubjects.add(row.subjectId);
    for (const r of mine) {
      if (byAssignment.has(r.assignmentId) || !bfSubjects.has(r.subjectId)) continue;
      if (onlyAssignment && r.assignmentId !== onlyAssignment) continue;
      byAssignment.set(r.assignmentId, []);
    }
    const subjectOf = new Map(mine.map((r) => [r.assignmentId, r]));
    const mids = bfSubjects.size > 0 ? await loadRegisterMids(db, session.collegeId, { courseId: section.courseId, year: section.year }) : [];
    const examDay = (d: string) => mids.some((m) => d >= m.examFrom && d <= m.examTo);

    const subjects = await Promise.all([...byAssignment.entries()].map(async ([assignmentId, list]) => {
      const ordered = orderSessions(list);
      const first = subjectOf.get(assignmentId) as StudentAttendanceSession;
      const listed = new Set<string>();
      for (const r of ordered) for (const e of r.entries ?? []) listed.add(e.studentId);

      // This subject's brought-forward totals per student (every record, whatever the dates: they are laid out first,
      // then only the classes inside the register's dates are shown).
      const bfOf = new Map<string, { held: number; attended: number; from: string; to: string }>();
      for (const s of roster) {
        for (const rec of bfByStudent.get(s.id) ?? []) {
          for (const row of rec.rows) {
            if (row.subjectId !== first.subjectId) continue;
            const cur = bfOf.get(s.id);
            bfOf.set(s.id, cur
              ? { held: cur.held + row.held, attended: cur.attended + row.attended, from: rec.from < cur.from ? rec.from : cur.from, to: rec.to > cur.to ? rec.to : cur.to }
              : { held: row.held, attended: row.attended, from: rec.from, to: rec.to });
          }
        }
      }
      const bfList = [...bfOf.values()];
      const period = bfList.length > 0
        ? { from: bfList.reduce((m, b) => (b.from < m ? b.from : m), bfList[0].from), to: bfList.reduce((m, b) => (b.to > m ? b.to : m), bfList[0].to) }
        : null;
      // Laid out as dated classes on the timetable (bfSpread.ts); null = the timetable can't hold them.
      const spread = period && period.from <= to && period.to >= from
        ? await loadBfSpread(db, session.collegeId, {
          sectionId, assignmentId, section, period, examDays: examDay,
          students: [...bfOf.entries()].map(([id, b]) => ({ id, held: b.held, attended: b.attended })),
        })
        : null;
      const keep = spread ? spread.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.date >= from && c.date <= to) : [];
      // Fallback (no timetable to lay them on): the totals as a B/F column, only when the dates cover their whole period.
      const bfColumn = !spread && period != null && rangeCovers({ from, to }, period);

      const columns = [
        ...keep.map(({ c }) => ({ date: c.date, periodNumber: c.periodNumber, hours: 1, rebuilt: true })),
        ...ordered.map((r) => ({ date: r.date, periodNumber: r.periodNumber ?? null, hours: 1, ...(r.labBatch ? { labBatch: r.labBatch } : {}) })),
      ];
      if (columns.length === 0) return null;

      const students = roster
        .filter((s) => listed.has(s.id) || (bfOf.has(s.id) && (keep.length > 0 || bfColumn)))
        .map((s) => {
          const b = bfOf.get(s.id);
          const bf = bfColumn && b ? { held: b.held, attended: b.attended } : null;
          // The laid-out classes first (with the running count), then the app's own.
          let count = bf?.attended ?? 0;
          const before = keep.map(({ i }) => {
            const m = spread?.cells.get(s.id)?.[i] ?? "-";
            if (m === "P") { count += 1; return String(count); }
            return m;
          });
          const { cells: after, attended } = registerCells(ordered, s.id, count);
          const cells = [...before, ...after];
          return {
            id: s.id, rollNumber: s.rollNumber ?? "", name: s.name ?? "", cells, attended,
            held: heldFromCells(cells) + (bf?.held ?? 0), ...(bf ? { bf } : {}),
            permission: ordered.filter((r) => (r.entries ?? []).some((e) => e.studentId === s.id && isPermissionEntry(e))).length,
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
        ...(bfColumn && period ? { broughtForward: period } : {}),
        ...(keep.length > 0 && period ? { rebuiltFrom: period } : {}),
        columns,
        students,
      };
    })).then((list) => list.filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode })));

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
