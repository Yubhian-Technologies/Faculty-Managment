export const dynamic = "force-dynamic";

import { usableDocIds } from "@/lib/firestore/reservedIds";
import { withCurriculumSerial } from "@/lib/subjects/curriculumOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveCurrentSemester, matchesCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { inheritedTimingCourseId } from "@/lib/timetable/sharedYearTiming";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import type { Course, CourseYearTiming, Department, Section, Subject, TimetableRules, TimetableSlot } from "@/types";

// Bulk counterpart to GET /api/college/timetable-slots: the CURRENT-semester published
// timetable of many sections, for the Principal / Academics Timetable View. A section with
// nothing published, or whose course-year has no Course-Year Timings at all, is left out - the
// same "no timetable yet" state the single-section view already shows, just skipped here.
//
// Two cheap calls instead of one that reads the whole college (every section, every subject,
// every published slot):
//   ?optionsOnly=1        -> the sections themselves (no slots, no subjects): what the Course /
//                            Department / Year / Section pickers are built from.
//   ?sectionIds=a,b,c     -> the timetables of exactly those sections (at most MAX_IDS): the slots are
//                            read for those sections only, and only the subjects those slots use.
const MAX_IDS = 150;

// The timing a course-year runs on, with the shared-first-year fallback loadEffectiveTiming uses,
// resolved locally in one pass rather than one Firestore round-trip per section.
function timingResolver(
  courses: (Course & { id: string })[],
  departments: (Department & { id: string })[],
  timingsSnap: FirebaseFirestore.QuerySnapshot
) {
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const timingsByDocId = new Map(timingsSnap.docs.map((d) => [d.id, d.data() as CourseYearTiming]));
  return function effectiveTiming(courseId: string, year: number): CourseYearTiming | null {
    const direct = timingsByDocId.get(`${courseId}_year${year}`);
    if (direct) return direct;
    const ownCourse = courseById.get(courseId);
    if (!ownCourse) return null;
    const inheritedId = inheritedTimingCourseId(ownCourse, year, departments, courses);
    return inheritedId ? (timingsByDocId.get(`${inheritedId}_year${year}`) ?? null) : null;
  };
}

export async function GET(request: Request) {
  try {
    // EXAM_CELL: its Timetable View (exam-cell/timetable-view) is this same read-only college-wide view.
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS", "EXAM_CELL", "COLLEGE_OFFICE");
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const { searchParams } = new URL(request.url);

    if (searchParams.get("optionsOnly") === "1") {
      const [snap, optCoursesSnap, optDeptsSnap, optTimingsSnap] = await Promise.all([
        collegeRef.collection("sections").get(),
        collegeRef.collection("courses").get(),
        collegeRef.collection("departments").get(),
        collegeRef.collection("courseYearTimings").get(),
      ]);
      const timingOf = timingResolver(
        optCoursesSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Course & { id: string })[],
        optDeptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Department & { id: string })[],
        optTimingsSnap
      );
      const sections = snap.docs
        .map((d) => {
          const x = d.data() as Section;
          // The semesters this section's course-year runs - what the Semester picker is built from.
          const semesters = (timingOf(x.courseId, x.year)?.semesters ?? []).map((s) => s.semester).sort((a, b) => a - b);
          return { id: d.id, name: x.name, department: x.department, year: x.year, courseId: x.courseId, courseName: x.courseName ?? "", batch: x.batch, semesters };
        })
        .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name));
      return NextResponse.json({ sections });
    }

    // A semester picked on the page: that semester's timetable instead of the one running now.
    const semesterParam = Number(searchParams.get("semester"));
    const pickedSemester = Number.isInteger(semesterParam) && semesterParam > 0 ? semesterParam : null;

    const ids = Array.from(new Set((searchParams.get("sectionIds") ?? "").split(",").map((x) => x.trim()).filter(Boolean)));
    if (ids.length === 0) return NextResponse.json({ error: "sectionIds is required" }, { status: 400 });
    if (ids.length > MAX_IDS) return NextResponse.json({ error: `At most ${MAX_IDS} sections per request` }, { status: 400 });

    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));

    const [sectionDocs, coursesSnap, deptsSnap, timingsSnap, rulesSnap, currentAcademicYear, assignmentSnaps, ...slotSnaps] =
      await Promise.all([
        db.getAll(...ids.map((id) => collegeRef.collection("sections").doc(id))),
        collegeRef.collection("courses").get(),
        collegeRef.collection("departments").get(),
        collegeRef.collection("courseYearTimings").get(),
        collegeRef.collection("settings").doc("timetableRules").get(),
        resolveCollegeAcademicYear(db, session.collegeId),
        // Only for the on-screen per-subject cell colour (the downloads don't use it).
        Promise.all(chunks.map((c) => collegeRef.collection("teachingAssignments").where("sectionId", "in", c).select("cellColor").get())),
        ...chunks.map((c) => collegeRef.collection("timetableSlots").where("sectionId", "in", c).get()),
      ]);

    const rules: TimetableRules = rulesSnap.exists
      ? { ...DEFAULT_TIMETABLE_RULES, ...(rulesSnap.data() as Partial<TimetableRules>) }
      : DEFAULT_TIMETABLE_RULES;

    const courses = coursesSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Course & { id: string })[];
    const departments = deptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Department & { id: string })[];
    const courseById = new Map(courses.map((c) => [c.id, c]));
    const effectiveTiming = timingResolver(courses, departments, timingsSnap);

    const colorByAssignment = new Map<string, string | undefined>();
    for (const snap of assignmentSnaps) {
      for (const d of snap.docs) colorByAssignment.set(d.id, (d.data() as { cellColor?: string }).cellColor);
    }

    const slotsBySection = new Map<string, (TimetableSlot & { id: string })[]>();
    for (const snap of slotSnaps) {
      for (const d of snap.docs) {
        const slot = { id: d.id, ...d.data(), cellColor: colorByAssignment.get(d.get("assignmentId")) } as TimetableSlot & { id: string };
        const list = slotsBySection.get(slot.sectionId) ?? [];
        list.push(slot);
        slotsBySection.set(slot.sectionId, list);
      }
    }

    const sections = sectionDocs
      .filter((d) => d.exists)
      .map((d) => ({ id: d.id, ...d.data() }) as Section & { id: string })
      .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name));

    const result: {
      sectionId: string;
      courseId?: string;
      timetableAdminUpdate?: { byName: string; at: string | null };
      sectionName: string;
      departmentName: string;
      courseName: string;
      year: number;
      batch: string;
      regulation?: string;
      classroomNumber?: string;
      facultyInchargeName?: string;
      facultyInchargeUid?: string;
      currentSemester: number | null;
      timing: CourseYearTiming;
      slots: (TimetableSlot & { id: string })[];
    }[] = [];

    for (const section of sections) {
      const timing = effectiveTiming(section.courseId, section.year);
      if (!timing) continue; // not configured - nothing to publish against anyway
      // A picked semester applies only to course-years that run it.
      if (pickedSemester !== null && !(timing.semesters ?? []).some((s) => s.semester === pickedSemester)) continue;
      const currentSemester = pickedSemester ?? resolveCurrentSemester(timing, new Date());
      const all = slotsBySection.get(section.id) ?? [];
      const slots = all.filter(
        (s) => matchesCurrentSemester(s.semester, currentSemester) && matchesCurrentAcademicYear(s.academicYear, currentAcademicYear)
      );
      if (slots.length === 0) continue; // nothing published for this section's current semester

      result.push({
        sectionId: section.id,
        sectionName: section.name,
        departmentName: section.department,
        courseName: section.courseName ?? courseById.get(section.courseId)?.name ?? "",
        year: section.year,
        batch: section.batch,
        regulation: section.regulation,
        classroomNumber: section.classroomNumber || undefined,
        facultyInchargeName: section.facultyInchargeName || undefined,
        facultyInchargeUid: section.facultyInchargeUid || undefined,
        courseId: section.courseId,
        ...(section.timetableAdminUpdate ? {
          timetableAdminUpdate: {
            byName: section.timetableAdminUpdate.byName,
            at: (section.timetableAdminUpdate.at as { toDate?: () => Date })?.toDate?.()?.toISOString() ?? null,
          },
        } : {}),
        currentSemester,
        timing,
        slots,
      });
    }

    // Only the subjects these timetables actually use (not the whole subject catalogue).
    const subjectIds = usableDocIds(new Set(result.flatMap((r) => r.slots.map((s) => s.subjectId))));
    const subjectDocs = subjectIds.length > 0
      ? await db.getAll(...subjectIds.map((id) => collegeRef.collection("subjects").doc(id)))
      : [];
    const subjects = subjectDocs.filter((d) => d.exists).map((d) => ({ id: d.id, ...d.data() })) as (Subject & { id: string })[];

    return NextResponse.json({ workingDays: rules.workingDays, subjects: await withCurriculumSerial(collegeRef, subjects), sections: result });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/timetable-slots/export-all GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
