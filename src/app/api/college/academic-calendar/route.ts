export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { editableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { facultyDepartmentOf } from "@/lib/leave/holidaysCount";
import { findOwnStudent } from "@/lib/students/ownContext";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import type { AcademicCalendar } from "@/lib/college/academicCalendar";
import type { Course, Department, Section } from "@/types";

// The Academic Calendar, read-only, for everyone who looks at it (Semester Changeover > Academic Calendar is where it is
// written - api/college/semester-changeover/calendar). What a caller sees:
//   Principal / Vice Principal / College Admin / College Office / Academics / Exam Cell / Super Admin: every calendar.
//   HOD: the calendars their departments follow (every department they head, not just the one "Working as").
//   Faculty: the calendars their own department follows.
//   Student: the calendar of their own class (current section's course) for their own year.
// A narrower viewer is only ever told about the departments inside their own scope.

const WIDE = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "ACADEMICS", "EXAM_CELL"];
const unauthorized = () => NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });

export async function GET() {
  try {
    const session = await requireCollegeMember(...WIDE, "HOD", "PANEL_MEMBER", "STUDENT");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [calSnap, courseSnap, deptSnap] = await Promise.all([college.collection("academicCalendars").get(), college.collection("courses").get(), college.collection("departments").get()]);
    const deptName = new Map(deptSnap.docs.map((d) => [d.id, String((d.data() as Department).name ?? "")]));
    const courses = courseSnap.docs.map((d) => ({ ...(d.data() as Course), id: d.id }));
    const nameOfCourse = (id: string) => { const c = courses.find((x) => x.id === id); return c ? deptName.get(c.departmentId) || c.name || "" : ""; };
    const coursesOf = (names: Iterable<string>) => { const n = new Set(names); return courses.filter((c) => n.has(deptName.get(c.departmentId) ?? "")).map((c) => c.id); };

    let allowed: Set<string> | null = null; // null = everything
    let onlyYear: number | null = null;
    let scope: "ALL" | "DEPARTMENT" | "CLASS" = "ALL";
    if (!WIDE.includes(session.role)) {
      if (session.role === "HOD") {
        scope = "DEPARTMENT";
        allowed = new Set(coursesOf(editableDepartmentNames(await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false }))));
      } else if (session.role === "PANEL_MEMBER") {
        scope = "DEPARTMENT";
        const dept = await facultyDepartmentOf(db, session.collegeId, session.uid);
        allowed = new Set(dept ? coursesOf([dept]) : []);
      } else {
        scope = "CLASS";
        const own = await findOwnStudent(db, session.collegeId, session.uid);
        if (!own.ok) return NextResponse.json({ calendars: [], scope });
        const s = own.student;
        const section = await findCurrentSectionDoc(db, session.collegeId, s).catch(() => null);
        if (section) { allowed = new Set([String((section.data() as Section).courseId)]); onlyYear = Number((section.data() as Section).year); }
        else { allowed = new Set(coursesOf([s.department, s.secondaryDepartment ?? ""].filter(Boolean))); onlyYear = Number(s.year); }
      }
    }

    const calendars = calSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicCalendar, "id">) }))
      .filter((c) => onlyYear == null || c.year === onlyYear)
      .map((c) => {
        const ids = allowed ? (c.courseIds ?? []).filter((x) => allowed!.has(x)) : (c.courseIds ?? []);
        return { c, ids };
      })
      .filter(({ ids }) => !allowed || ids.length > 0)
      .map(({ c, ids }) => ({
        id: c.id, catalogId: c.catalogId, programme: c.programme, academicYear: c.academicYear, year: c.year, batch: c.batch ?? "", refNo: c.refNo ?? "", issuedOn: c.issuedOn ?? "",
        semesters: c.semesters, departments: [...new Set(ids.map(nameOfCourse).filter(Boolean))].sort(),
      }))
      .sort((a, b) => b.academicYear.localeCompare(a.academicYear) || a.year - b.year);
    return NextResponse.json({ calendars, scope });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/academic-calendar GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
