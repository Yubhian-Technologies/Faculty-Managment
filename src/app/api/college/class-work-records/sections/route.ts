export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { countSectionStudents } from "@/lib/students/sectionRoster";
import { loadEffectiveTiming, resolveCurrentSemester, writableSemester } from "@/lib/college/semester";
import { semesterIsOver } from "@/lib/teaching/assignmentSemester";
import type { CourseYearTiming, Section, TeachingAssignment } from "@/types";

// The Section tiles for the Faculty Attendance Report's first step - every
// section this faculty currently has a course/section-scoped teaching
// assignment for (see TeachingAssignment; the semester-scoped shape has no
// real Section doc/sectionId and never drives a published TimetableSlot, so
// it can't be reported on here).
//
// Every displayed field (department, section name, year, student count) is
// read straight off the Section doc itself - the canonical record - rather
// than any denormalized copy (TeachingAssignment.department/sectionName can
// drift after a section is renamed; Section.studentCount turned out to never
// be kept in sync at all - see countSectionStudents). This guarantees a
// tile's count can never disagree with what actually loads once picked.
//
// `previous: true` = every assignment the faculty has there belongs to a semester whose Semester End has passed; the
// page hides those unless "Include Previous Semesters" is ticked.
//
// `?report=1` (the Class Attendance tab) adds what the section attendance
// report needs: courseId, batch and the section's current semester.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const forReport = new URL(request.url).searchParams.get("report") === "1";
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, session.uid);

    const assignmentsSnap = await collegeRef.collection("teachingAssignments")
      .where("facultyId", "==", facultyMemberId)
      .get();
    const assignments = assignmentsSnap.docs
      .map((d) => d.data() as TeachingAssignment)
      .filter((a) => !a.isPast && a.sectionId);
    const sectionIds = Array.from(new Set(assignments.map((a) => a.sectionId as string)));

    const sectionSnaps = await Promise.all(
      sectionIds.map((id) => collegeRef.collection("sections").doc(id).get())
    );
    const sectionEntries = sectionSnaps
      .filter((snap) => snap.exists)
      .map((snap) => ({ ...(snap.data() as Section), id: snap.id }));

    // Each course-year's timing once, however many of its sections the faculty teaches.
    const timings = new Map<string, Promise<CourseYearTiming | null>>();
    const timingOf = (s: Section) => {
      if (!s.courseId) return Promise.resolve(null);
      const key = `${s.courseId}_${s.year}`;
      const hit = timings.get(key) ?? loadEffectiveTiming(db, session.collegeId, s.courseId, s.year);
      timings.set(key, hit);
      return hit;
    };

    const sections = await Promise.all(
      sectionEntries.map(async (s) => {
        const timing = await timingOf(s);
        const previous = assignments.filter((a) => a.sectionId === s.id).every((a) => semesterIsOver(a.timetableSemester, timing));
        return {
        sectionId: s.id,
        label: s.name,
        studentCount: await countSectionStudents(collegeRef, {
          department: s.department,
          sectionName: s.name,
          year: s.year,
          courseId: s.courseId,
        }),
        department: s.department,
        courseName: s.courseName ?? "",
        year: s.year,
        ...(previous ? { previous: true } : {}),
        ...(forReport ? {
          courseId: s.courseId ?? "",
          batch: s.batch ?? "",
          currentSemester: s.courseId
            ? writableSemester(resolveCurrentSemester(timing))
            : null,
        } : {}),
        };
      })
    );

    sections.sort((a, b) => a.label.localeCompare(b.label));

    return NextResponse.json({ sections });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/class-work-records/sections GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
