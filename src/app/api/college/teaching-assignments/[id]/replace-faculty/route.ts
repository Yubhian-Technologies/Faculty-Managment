export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getAdminDb } from "@/lib/firebase/admin";
import { notify } from "@/lib/notify";
import { canHodEditDepartment, canHodManageAssignment, getDepartmentTreeNames, getHodDepartmentScope } from "@/lib/departments/scope";
import type { DepartmentYearRow } from "@/lib/departments/managedBranches";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { replaceAssignmentFaculty } from "@/lib/teaching/replaceFaculty";
import type { Department } from "@/types";

// POST /api/college/teaching-assignments/[id]/replace-faculty { newFacultyId, reason? }
// Someone else teaches this assignment from now on - same assignment, timetable and attendance (lib/teaching/replaceFaculty.ts).
// HOD (own department, sub-departments, a year the department manages, or its own faculty's assignment) or the
// Timetable Incharge of this course and year. The new faculty is from the caller's own department; a faculty member
// of ANOTHER department is asked for through a Replace Faculty request (faculty-assignment-requests POST with
// replaceAssignmentId), which that department's HOD accepts.
const OTHER_DEPARTMENT = "This faculty member is in another department. Send a request to that department instead - its HOD accepts it.";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { newFacultyId?: string; reason?: string };
    const newFacultyId = typeof body.newFacultyId === "string" ? body.newFacultyId.trim() : "";
    if (!newFacultyId) return NextResponse.json({ error: "Select the faculty member who will teach this subject." }, { status: 400 });
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const snap = await college.collection("teachingAssignments").doc(id).get();
    if (!snap.exists) return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
    const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId: newFacultyId });
    if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
    const assignment = snap.data() as { department?: string; year?: number; courseId?: string; facultyId?: string; sectionName?: string; subjectName?: string };

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const [deptsSnap, courseSnap, facultySnap] = await Promise.all([
        college.collection("departments").get(),
        assignment.courseId ? college.collection("courses").doc(assignment.courseId).get() : Promise.resolve(null),
        college.collection("facultyMembers").doc(newFacultyId).get(),
      ]);
      const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
      const catalogId = (courseSnap?.data() as { catalogId?: string } | undefined)?.catalogId;
      if (!(await canHodManageAssignment(db, session.collegeId, scope, allDepartments, assignment, catalogId))) {
        return NextResponse.json({ error: "You can only change assignments in your own department, its sub-departments, a year your department manages, or one of your own faculty's assignments elsewhere." }, { status: 403 });
      }
      if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      // Same allowance as creating an assignment: the new faculty is in the HOD's department / a sub-department, or a
      // sub-department's own parent department.
      const facultyDept = (facultySnap.data() as { department?: string }).department ?? "";
      const inParent = allDepartments.some((d) =>
        scope.ownDepartmentNames.includes(d.name) && allDepartments.find((p) => p.id === d.parentDepartmentId)?.name === facultyDept);
      if (!canHodEditDepartment(scope, facultyDept) && !inParent) {
        return NextResponse.json({ error: OTHER_DEPARTMENT }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = assignment.courseId && assignment.year != null
        && await isTimetableIncharge(db, session.collegeId, session.uid, assignment.courseId, assignment.year);
      if (!ok) return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      // The Incharge's own picker lists the course's department (its sub-departments and parent too) - the same set
      // here; anyone else goes through a request to their department, which its HOD accepts.
      const [courseSnap, facultySnap] = await Promise.all([
        college.collection("courses").doc(assignment.courseId!).get(),
        college.collection("facultyMembers").doc(newFacultyId).get(),
      ]);
      if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
      const courseDeptId = (courseSnap.data() as { departmentId?: string } | undefined)?.departmentId;
      const courseDept = courseDeptId ? (await college.collection("departments").doc(courseDeptId).get()).data() as { name?: string; parentDepartmentId?: string } | undefined : undefined;
      const allowed = courseDept?.name ? await getDepartmentTreeNames(db, session.collegeId, courseDept.name) : [];
      if (courseDept?.parentDepartmentId) {
        const parentName = (await college.collection("departments").doc(courseDept.parentDepartmentId).get()).data()?.name as string | undefined;
        if (parentName) allowed.push(parentName);
      }
      if (!allowed.includes((facultySnap.data() as { department?: string }).department ?? "")) {
        return NextResponse.json({ error: OTHER_DEPARTMENT }, { status: 403 });
      }
    } else {
      const facultySnap = await college.collection("facultyMembers").doc(newFacultyId).get();
      if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
    }

    const result = await replaceAssignmentFaculty({
      db, collegeId: session.collegeId, assignmentId: id, newFacultyId, reason,
      writer: { uid: session.uid, name: session.email || session.role },
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await writeAuditLogSafe(db, session.collegeId, {
      action: "TEACHING_ASSIGNMENT_FACULTY_REPLACED",
      performedBy: session.uid,
      performedByName: session.email || session.role,
      targetId: id,
      details: {
        fromFacultyId: result.fromFacultyId, fromFacultyName: result.fromFacultyName,
        toFacultyId: newFacultyId, toFacultyName: result.toFacultyName,
        subjectName: assignment.subjectName, sectionName: assignment.sectionName, slotCount: result.slotCount,
        ...(reason ? { reason } : {}),
      },
    });

    const what = `${assignment.subjectName ?? "a subject"}${assignment.sectionName ? ` (Section ${assignment.sectionName})` : ""}`;
    if (result.newUid) await notify(db, session.collegeId, result.newUid, "TEACHING_ASSIGNMENT_REPLACED", "You now teach a subject", `You are now the faculty for ${what}, in place of ${result.fromFacultyName}. Its timetable, attendance and marks are now under you.`);
    if (result.oldUid) await notify(db, session.collegeId, result.oldUid, "TEACHING_ASSIGNMENT_REPLACED", "Teaching assignment changed", `${result.toFacultyName} now teaches ${what}. Its timetable, attendance and marks moved to them.`);

    return NextResponse.json({ success: true, slotCount: result.slotCount, overlaps: result.overlaps, movedSessions: result.movedSessions });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[teaching-assignments/[id]/replace-faculty POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
