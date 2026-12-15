export const dynamic = "force-dynamic";

import { usableDocIds } from "@/lib/firestore/reservedIds";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { ordinalYearLabel } from "@/lib/college/courseYears";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { loadTimingLookup } from "@/lib/timetable/facultyOverlap";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { normalizeHHMM, dayOfWeekFromISODate } from "@/lib/timetable/leisureQuery";
import { facultyActiveOn, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { sectionMatchesDepartmentFilter } from "@/lib/departments/hodScope";
import { getHodDepartmentScope, ownDepartmentNames } from "@/lib/departments/scope";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import type { CourseYearTiming, Department, PeriodTiming, Section, TimetableRules, TimetableSlot } from "@/types";

// "Teaching at this time": every class in session RIGHT NOW (IST) - or in a
// date + clock window when the caller sends one - which room, which year /
// department / section, which subject and who is taking it. The counterpart
// of faculty-leisure (who is NOT teaching). Principal, Vice Principal and
// admins get the whole college; an HOD gets the same auto-narrowed-to-their-
// own-department-tree scope faculty-leisure already gives them (own
// department(s) plus true sub-departments and managed branches) - never an
// arbitrary department they ask for.
//
// A slot counts when it is live (this course-year's current semester and this
// academic session), a lab's faculty is within their own dates that day, and
// its period OVERLAPS the window - judged against the slot's own course-year
// clock, so the window never has to line up with period boundaries.
// Published slots only: an unpublished draft is not a class being held.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const { searchParams } = new URL(request.url);
    const departmentFilter = (searchParams.get("department") ?? "").trim();
    // HOD: own department tree only (ownDepartmentNames, the narrowest scope) -
    // never whatever `department` they asked for, same rule faculty-leisure
    // already enforces.
    const hodOwnNames = session.role === "HOD"
      ? ownDepartmentNames(await getHodDepartmentScope(getAdminDb(), session.collegeId, session.uid))
      : null;
    // No date / window given = right now, in IST: the classes whose period
    // contains this minute. A window is only used when a caller sends one.
    const nowIST = new Date();
    const date = (searchParams.get("date") ?? "").trim() || istDateKey(nowIST);
    const day = dayOfWeekFromISODate(date);
    let from = normalizeHHMM(searchParams.get("from"));
    let to = normalizeHHMM(searchParams.get("to"));
    if (!from || !to) {
      const nowHHMM = istTimeHHMM(nowIST);
      from = nowHHMM === "23:59" ? "23:58" : nowHHMM;
      const [h, m] = from.split(":").map(Number);
      const next = h * 60 + m + 1;
      to = `${String(Math.floor(next / 60)).padStart(2, "0")}:${String(next % 60).padStart(2, "0")}`;
    }
    if (!day) return NextResponse.json({ error: "There are no classes today (not a working day)" }, { status: 400 });
    if (from >= to) return NextResponse.json({ error: "Set a time range where 'to' is after 'from'" }, { status: 400 });

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const [rulesSnap, deptsSnap, slotsSnap] = await Promise.all([
      collegeRef.collection("settings").doc("timetableRules").get(),
      collegeRef.collection("departments").get(),
      collegeRef.collection("timetableSlots").where("day", "==", day).get(),
    ]);
    const rules: TimetableRules = rulesSnap.exists
      ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) }
      : DEFAULT_TIMETABLE_RULES;
    if (!rules.workingDays.includes(day)) {
      return NextResponse.json({ error: "There are no classes today (not a working day)" }, { status: 400 });
    }

    const slots = slotsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string });
    const { lookup, timings } = await loadTimingLookup(
      db, session.collegeId,
      slots.map((s) => ({ courseId: s.courseId, year: Number(s.year) })),
    );
    // Widest course-year clock, only for a slot whose course-year has no timing at all.
    let widest: PeriodTiming[] = [];
    for (const t of timings) {
      const own = (t as CourseYearTiming).periods?.length ? (t as CourseYearTiming).periods! : defaultPeriodTimings(t as CourseYearTiming);
      if (own.length > widest.length) widest = own;
    }
    const periodsFor = (courseId: string, year: number): PeriodTiming[] => {
      const t = lookup(courseId, year);
      return !t ? widest : t.periods && t.periods.length > 0 ? t.periods : defaultPeriodTimings(t);
    };

    const currentAcademicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const isLive = makeLiveSlotPredicate(lookup, currentAcademicYear);
    const labWindows = await loadLabWindows(db, session.collegeId, slots);

    const inSession = await activeSlotsOn(db, session.collegeId, slots.filter((s) => {
      if (!isLive({ courseId: s.courseId, year: s.year, semester: s.semester, academicYear: s.academicYear })) return false;
      if (!facultyActiveOn(labWindows, s.sectionId, s.subjectId, s.facultyId, date)) return false;
      const pt = periodsFor(s.courseId, Number(s.year)).find((p) => p.period === s.periodNumber);
      return !!pt && pt.startTime < to && pt.endTime > from;
    }), date); // a mid-scoped period only counts inside that mid's teaching stretch

    // Non-teaching subjects (Counselling, Library, ... - "Don't include in teaching load" or
    // type NON_TEACHING) are not classes being taught, so they are left out of the list.
    const subjectIds = usableDocIds(new Set(inSession.map((s) => s.subjectId)));
    const subjectSnaps = subjectIds.length > 0
      ? await db.getAll(...subjectIds.map((id) => collegeRef.collection("subjects").doc(id)))
      : [];
    const nonTeachingSubjectIds = new Set(
      subjectSnaps
        .filter((d) => {
          const sub = d.data() as { isNonTeachingLoad?: boolean; type?: string } | undefined;
          return !!sub && (sub.isNonTeachingLoad === true || sub.type === "NON_TEACHING");
        })
        .map((d) => d.id),
    );

    const sectionIds = Array.from(new Set(inSession.map((s) => s.sectionId).filter(Boolean)));
    const sectionSnaps = sectionIds.length > 0
      ? await db.getAll(...sectionIds.map((id) => collegeRef.collection("sections").doc(id)))
      : [];
    const sectionById = new Map(sectionSnaps.filter((d) => d.exists).map((d) => [d.id, d.data() as Section]));

    // A parent department also covers its sub-departments (BASIC SCIENCE
    // includes BASIC SCIENCE MATHS), the same grouping Leisure faculty uses.
    // An HOD's own department(s) always seed this (never the `department`
    // they asked for - resolved above into hodOwnNames); everyone else uses
    // whatever `department` they sent, if any.
    const seedNames = hodOwnNames && hodOwnNames.length > 0 ? hodOwnNames : (departmentFilter ? [departmentFilter] : []);
    let departmentScope: Set<string> | null = null;
    if (seedNames.length > 0) {
      departmentScope = new Set(seedNames);
      const rows = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; parentDepartmentId?: string | null }) }));
      const rootIds = new Set(rows.filter((r) => seedNames.includes((r.name ?? "").trim())).map((r) => r.id));
      for (let grew = true; grew;) {
        grew = false;
        for (const r of rows) {
          if (r.parentDepartmentId && rootIds.has(r.parentDepartmentId) && !rootIds.has(r.id)) {
            rootIds.add(r.id);
            departmentScope.add((r.name ?? "").trim());
            grew = true;
          }
        }
      }
    }

    // A section is filed under its real branch for every year, so a department
    // that only runs a branch's shared first year (Basic Science - Maths running
    // CSE's year 1) owns no section by name. For those, the year-aware owner rule
    // the Sections tab uses decides - ADDED to the name match above, never
    // replacing it, so nothing that matched before drops out.
    const catalogIdByCourseId = new Map<string, string | undefined>();
    let deptDocs: Department[] = [];
    if (seedNames.length > 0) {
      deptDocs = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as Department);
      const courseIds = Array.from(new Set(Array.from(sectionById.values()).map((s) => s.courseId).filter(Boolean)));
      if (courseIds.length > 0) {
        const courseSnaps = await db.getAll(...courseIds.map((id) => collegeRef.collection("courses").doc(id)));
        for (const c of courseSnaps) if (c.exists) catalogIdByCourseId.set(c.id, (c.data() as { catalogId?: string }).catalogId);
      }
    }

    // One row per class + subject + room; co-teachers and lab batches of the
    // same class fold into it with their names joined.
    const codeByDeptName = new Map(deptsSnap.docs.map((d) => {
      const x = d.data() as { name?: string; code?: string };
      return [(x.name ?? "").trim().toLowerCase(), (x.code ?? "").trim()] as const;
    }));
    // "Dept - Section" in short form: the section name without its BS?- prefix,
    // led by the department's short code when the name doesn't already carry it.
    const deptSectionOf = (dept: string, name: string) => {
      const sec = (name ?? "").trim().replace(/^BS[A-Z]?[-_]/i, "");
      const code = codeByDeptName.get(dept.toLowerCase()) ?? "";
      return code && !sec.toUpperCase().includes(code.toUpperCase()) ? `${code}-${sec}` : sec;
    };
    type Row = { classroom: string; year: number; yearLabel: string; deptSection: string; department: string; sectionName: string; classLabel: string; subject: string; faculty: string[] };
    const rowsByKey = new Map<string, Row>();
    for (const s of inSession) {
      if (nonTeachingSubjectIds.has(s.subjectId)) continue;
      const sec = sectionById.get(s.sectionId);
      if (!sec) continue;
      const dept = (sec.department ?? "").trim();
      if (
        departmentScope && !departmentScope.has(dept) &&
        !seedNames.some((name) => sectionMatchesDepartmentFilter(deptDocs, name, dept, Number(sec.year), catalogIdByCourseId.get(sec.courseId)))
      ) continue;
      const classroom = (s.classroom ?? "").trim() || (sec.classroomNumber ?? "").trim();
      const key = `${s.sectionId}|${s.subjectId}|${classroom}`;
      const row = rowsByKey.get(key) ?? {
        classroom,
        year: Number(sec.year),
        yearLabel: ordinalYearLabel(sec.year),
        deptSection: deptSectionOf(dept, sec.name),
        department: dept,
        sectionName: sec.name,
        classLabel: `${ordinalYearLabel(sec.year)} - ${dept} - ${sec.name}`,
        subject: s.subjectName,
        faculty: [],
      };
      if (s.facultyName && !row.faculty.includes(s.facultyName)) row.faculty.push(s.facultyName);
      rowsByKey.set(key, row);
    }

    const classes = Array.from(rowsByKey.values())
      .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.sectionName.localeCompare(b.sectionName))
      .map((r) => ({ classroom: r.classroom, classLabel: r.classLabel, year: r.yearLabel, deptSection: r.deptSection, subject: r.subject, faculty: r.faculty.join(", ") }));

    return NextResponse.json({ classes, asOf: { date, from } });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/teaching-now GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
