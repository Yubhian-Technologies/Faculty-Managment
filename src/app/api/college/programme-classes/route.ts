export const dynamic = "force-dynamic";

import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { isNonTeachingFaculty, noAcademicWorkMessage } from "@/lib/faculty/facultyGroup";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { resolveRequestedSemester } from "@/lib/college/semester";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { managesClass, programmeContext, programmeErrorResponse } from "@/lib/programmes/access";
import { buildPeriodGrid } from "@/lib/programmes/grid";
import { classClashes, classRef, classRoster, syncProgrammeClass, college, type ProgrammeClassDoc } from "@/lib/programmes/server";
import { clashMessage } from "@/lib/programmes/clash";
import type { ProgrammePeriod } from "@/lib/programmes/rules";
import type { FacultyMember } from "@/types";

const EXITED = new Set(["RESIGNED", "RETIRED", "INACTIVE"]);

// { year, semester, classId, facultyId? , periods? } - the offering department sets the class's faculty ("" removes
// them, with their periods on the timetable) and / or its weekly periods [{ day, periodNumber, classroom }].
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const ctx = await programmeContext(db, session, { year: body.year, semester: body.semester });
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const offering = ctx.offerings.find((o) => o.classId === String(body.classId ?? ""));
    if (!offering) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });
    if (!(await managesClass(ctx.auth, offering))) {
      return NextResponse.json({ error: `Only ${offering.department} can set the faculty and periods of this subject.` }, { status: 403 });
    }
    const semCheck = await resolveRequestedSemester(db, session.collegeId, offering.courseId, offering.year, ctx.term.semester, undefined, { forWrite: true });
    if (!semCheck.ok) return NextResponse.json({ error: semCheck.error }, { status: 409 });

    const ref = classRef(db, session.collegeId, offering.classId, ctx.term);
    const klass = (await ref.get()).data() as ProgrammeClassDoc | undefined;
    let facultyId = klass?.facultyId ?? "";
    let facultyName = klass?.facultyName ?? "";
    if (body.facultyId !== undefined) {
      facultyId = String(body.facultyId ?? "");
      facultyName = "";
      if (facultyId) {
        const snap = await college(db, session.collegeId).collection("facultyMembers").doc(facultyId).get();
        if (!snap.exists) return NextResponse.json({ error: "Faculty not found. They may have been removed." }, { status: 404 });
        const faculty = { ...(snap.data() as FacultyMember), id: snap.id } as FacultyMember & { status?: string; officeOnly?: unknown };
        facultyName = facultyDisplayName(faculty);
        if (EXITED.has(String(faculty.status ?? ""))) return NextResponse.json({ error: faculty.status === "INACTIVE" ? `${facultyName} is inactive.` : `${facultyName} has left the college.` }, { status: 409 });
        const groupsOn = await facultyGroupsOn(db, session.collegeId);
        if (isNonTeachingFaculty(faculty, groupsOn)) return NextResponse.json({ error: noAcademicWorkMessage(faculty, facultyName, groupsOn) }, { status: 409 });
      }
    }

    let periods = klass?.periods ?? [];
    if (body.periods !== undefined) {
      if (!facultyId) return NextResponse.json({ error: "Select a faculty before adding periods." }, { status: 400 });
      const grid = await buildPeriodGrid(db, session.collegeId, offering);
      const wanted: ProgrammePeriod[] = [];
      for (const raw of Array.isArray(body.periods) ? (body.periods as { day?: unknown; periodNumber?: unknown; classroom?: unknown }[]) : []) {
        const cell = grid.cells.find((g) => g.day === raw.day && g.periodNumber === Number(raw.periodNumber));
        if (!cell) return NextResponse.json({ error: "Select a period of a working day." }, { status: 400 });
        const classroom = typeof raw.classroom === "string" ? raw.classroom.trim().slice(0, 40) : "";
        if (!wanted.some((w) => w.day === cell.day && w.periodNumber === cell.periodNumber)) wanted.push({ ...cell, ...(classroom ? { classroom } : {}) });
      }
      periods = wanted;
    }

    if (facultyId) {
      const roster = await classRoster(db, session.collegeId, offering, ctx.term);
      if (roster.unresolved.length > 0) return NextResponse.json({ error: `Unable to find the section for: ${roster.unresolved.join(", ")}. Check those students' sections.` }, { status: 409 });
      const clashes = await classClashes(db, session.collegeId, offering.classId, ctx.term, roster, periods, facultyId);
      if (clashes.length) return NextResponse.json({ error: clashMessage(clashes), clashes }, { status: 409 });
    }

    const next: ProgrammeClassDoc = {
      classId: offering.classId, programme: offering.kind, subjectId: offering.subjectId,
      departmentId: offering.departmentId, department: offering.department, year: offering.year,
      academicYear: ctx.term.academicYear, semester: ctx.term.semester, facultyId, facultyName, periods,
    };
    await ref.set(next);
    const problem = await syncProgrammeClass(db, session.collegeId, offering, ctx.term, session);
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });
    await writeAuditLogSafe(db, session.collegeId, {
      action: facultyId ? "TEACHING_ASSIGNMENT_CREATED" : "TEACHING_ASSIGNMENT_DELETED", performedBy: session.uid, performedByName: session.email || session.role, targetId: ref.id,
      details: { facultyId, facultyName, subjectId: offering.subjectId, subjectName: offering.subjectName, semester: ctx.term.semester, shape: offering.kind, periods: periods.length },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return programmeErrorResponse(err, "[programme-classes POST]");
  }
}
