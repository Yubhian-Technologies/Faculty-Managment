export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { actorName } from "@/lib/fees/http";
import { fromStored, outsideSessionError, planSemesterWrite, readSemesterDates, semesterLabel, withSemester } from "@/lib/college/semesterDates";
import { getInChunks } from "@/lib/firestore/inQuery";
import type { Course, CourseYearTiming, Department } from "@/types";

// Semester Changeover > Semester Dates (Principal / College Admin save; VP, College Office and Academics look).
// GET                      -> the college's programmes (catalog courses) with the years that have timings.
// GET ?catalogId=&year=    -> every department's course-year of that programme + year, with its semester dates.
// GET ?catalogId=&year=&semester=N -> readiness: per section, Semester N's teaching assignments and published periods.
// POST { catalogId, year, semester, startDate, classWorkStart, classWorkEnd, endDate, courseIds }
//   -> sets that semester's four dates (lib/college/semesterDates.ts; blank class-work dates = the semester's own)
//      for every ticked department's course-year, in one batch. Each is checked first (order, no overlap with
//      the other semesters, inside the current academic year); nothing is written when any ticked one would not
//      hold together. A finished semester the save replaces is kept in pastSemesters.

const unauthorized = () => NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
const failed = () => NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });

async function load(db: FirebaseFirestore.Firestore, collegeId: string) {
  const college = db.collection("colleges").doc(collegeId);
  const [courses, depts, timings] = await Promise.all([college.collection("courses").get(), college.collection("departments").get(), college.collection("courseYearTimings").get()]);
  const deptName = new Map(depts.docs.map((d) => [d.id, String((d.data() as Department).name ?? "")]));
  const courseRows = courses.docs.map((d) => ({ ...(d.data() as Course), id: d.id }));
  return { courseRows, deptName, timings: timings.docs.map((d) => ({ ...(d.data() as CourseYearTiming), id: d.id })) };
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "ACADEMICS");
    const db = getAdminDb();
    const sp = new URL(request.url).searchParams;
    const catalogId = sp.get("catalogId") ?? "";
    const year = Number(sp.get("year"));
    const { courseRows, deptName, timings } = await load(db, session.collegeId);
    if (!catalogId) {
      const programmes = new Map<string, { catalogId: string; name: string; years: Set<number> }>();
      for (const c of courseRows) {
        if (!c.catalogId) continue;
        const p = programmes.get(c.catalogId) ?? { catalogId: c.catalogId, name: c.name ?? "", years: new Set<number>() };
        for (const t of timings) if (t.courseId === c.id) p.years.add(Number(t.year));
        programmes.set(c.catalogId, p);
      }
      return NextResponse.json({ programmes: [...programmes.values()].filter((p) => p.years.size).map((p) => ({ ...p, years: [...p.years].sort() })).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    const ids = new Set(courseRows.filter((c) => c.catalogId === catalogId).map((c) => c.id));

    // Readiness (?semester=N): is each section of the year ready for Semester N - teaching assignments made and
    // the timetable published for it. Read-only counts.
    const readinessFor = Number(sp.get("semester"));
    if (Number.isInteger(readinessFor) && readinessFor > 0) {
      const college = db.collection("colleges").doc(session.collegeId);
      const sectionDocs = (await college.collection("sections").where("year", "==", year).get()).docs
        .filter((d) => ids.has(String((d.data() as { courseId?: string }).courseId)));
      const sectionIds = sectionDocs.map((d) => d.id);
      const [assignments, slots] = await Promise.all([
        getInChunks(sectionIds, (chunk) => college.collection("teachingAssignments").where("sectionId", "in", chunk)),
        getInChunks(sectionIds, (chunk) => college.collection("timetableSlots").where("sectionId", "in", chunk)),
      ]);
      const count = (docs: FirebaseFirestore.QueryDocumentSnapshot[], field: "timetableSemester" | "semester") => {
        const n = new Map<string, number>();
        for (const d of docs) {
          const x = d.data() as { sectionId?: string; isPast?: boolean; timetableSemester?: number; semester?: number };
          if (x.isPast || !x.sectionId || x[field] !== readinessFor) continue;
          n.set(x.sectionId, (n.get(x.sectionId) ?? 0) + 1);
        }
        return n;
      };
      const byAssignment = count(assignments, "timetableSemester");
      const bySlot = count(slots, "semester");
      const readiness = sectionDocs.map((d) => {
        const x = d.data() as { name?: string; department?: string };
        return { sectionId: d.id, section: x.name ?? "", department: x.department ?? "", assignments: byAssignment.get(d.id) ?? 0, periods: bySlot.get(d.id) ?? 0 };
      }).sort((a, b) => a.department.localeCompare(b.department) || a.section.localeCompare(b.section));
      return NextResponse.json({ readiness });
    }

    const rows = timings.filter((t) => ids.has(t.courseId) && Number(t.year) === year).map((t) => ({
      courseId: t.courseId, timingId: t.id, department: deptName.get(t.departmentId) ?? courseRows.find((c) => c.id === t.courseId)?.departmentId ?? "",
      semesters: fromStored(t.semesters),
    })).sort((a, b) => a.department.localeCompare(b.department));
    return NextResponse.json({ rows });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/semester-changeover/dates GET]", err);
    return failed();
  }
}

export async function POST(request: Request) {
  try {
    // College Admin is normalized to PRINCIPAL.
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as {
      catalogId?: unknown; year?: unknown; semester?: unknown; courseIds?: unknown;
      startDate?: unknown; classWorkStart?: unknown; classWorkEnd?: unknown; endDate?: unknown;
    };
    const catalogId = String(body.catalogId ?? "");
    const year = Number(body.year);
    const courseIds = Array.isArray(body.courseIds) ? body.courseIds.map(String) : [];
    if (!catalogId || !Number.isInteger(year) || year < 1) return NextResponse.json({ error: "Select the programme and the year." }, { status: 400 });
    if (courseIds.length === 0) return NextResponse.json({ error: "Tick at least one department." }, { status: 400 });
    const read = readSemesterDates(body, year);
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
    const dates = read.dates;

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const { courseRows, deptName, timings } = await load(db, session.collegeId);
    const own = new Set(courseRows.filter((c) => c.catalogId === catalogId).map((c) => c.id));
    const cur = (await college.collection("academicSessions").where("isCurrent", "==", true).limit(1).get()).docs[0]?.data() as { label?: string; startDate?: string; endDate?: string } | undefined;
    const outside = outsideSessionError([dates], cur, year);
    if (outside) return NextResponse.json({ error: outside }, { status: 400 });

    const plans: { ref: FirebaseFirestore.DocumentReference; department: string; write: ReturnType<typeof planSemesterWrite> }[] = [];
    const problems: string[] = [];
    for (const courseId of courseIds) {
      const t = timings.find((x) => x.courseId === courseId && Number(x.year) === year);
      const department = t ? deptName.get(t.departmentId) ?? "" : "";
      if (!t || !own.has(courseId)) { problems.push(`${department || courseId}: this course-year has no timings for Year ${year}. Set them on Semester Timings first.`); continue; }
      const plan = withSemester(fromStored(t.semesters), dates, year);
      if (!plan.ok) { problems.push(`${department}: ${plan.error}`); continue; }
      plans.push({ ref: college.collection("courseYearTimings").doc(t.id), department, write: planSemesterWrite(t, plan.semesters, cur?.label) });
    }
    if (problems.length) return NextResponse.json({ error: problems[0], problems }, { status: 400 });

    const now = new Date();
    const batch = db.batch();
    for (const p of plans) {
      batch.update(p.ref, { semesters: p.write.semesters, ...(p.write.pastSemesters ? { pastSemesters: p.write.pastSemesters } : {}), updatedAt: now });
    }
    await batch.commit();
    await writeAuditLogSafe(db, session.collegeId, {
      action: "SEMESTER_DATES_SET", performedBy: session.uid, performedByName: await actorName(db, session), targetId: `${catalogId}__y${year}`,
      details: {
        semester: `${dates.semester} (${semesterLabel(dates.semester)})`,
        dates: `${dates.start} / class work ${dates.classWorkStart} to ${dates.classWorkEnd} / ${dates.end}`,
        departments: plans.map((p) => p.department),
      },
    });
    return NextResponse.json({ updated: plans.map((p) => p.department) });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/semester-changeover/dates POST]", err);
    return failed();
  }
}
