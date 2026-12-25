export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodEditDepartmentId } from "@/lib/departments/scope";
import { subjectErrorResponse } from "@/lib/subjects/http";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { planTeachingHoursSync } from "@/lib/subjects/hoursCascade";
import { SUBJECT_LIMITS } from "@/lib/subjects/validation/SubjectValidator";
import { SubjectAssignService } from "@/lib/subjects/services/SubjectAssignService";
import { SubjectInstanceService } from "@/lib/subjects/services/SubjectInstanceService";
import { loadSubjectImpact, liveAssignmentsForInstance } from "@/lib/subjects/hodSubjectImpact";
import { deleteAssignmentWithSlots } from "@/lib/teaching/deleteAssignment";
import { expireCatalogSubjects } from "@/lib/timetable/catalogSubjects";
import type { SubjectSemesterAssignment } from "@/types";

// HOD > Subjects: the HOD manages their OWN department's semester subjects, picked from the regulation's master
// subjects (which Academics creates). Same services and checks as Academics > Assign; only who may call them
// and for which departments differs. Masters are never created, edited or deleted here - a master is shared by
// every department. Write guard: requireCollegeMember("HOD") + the HOD's own department scope on every call.

async function ownDepartmentOr403(session: { collegeId: string; uid: string }, departmentId: string) {
  const db = getAdminDb();
  const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
  return canHodEditDepartmentId(scope, departmentId) ? null : NextResponse.json({ error: "This department is not yours or one of your sub-departments." }, { status: 403 });
}

// Add: { mode: "validate" | "commit", courseId, departmentId, regulation, year, semester, codes }
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const body = (await readJsonBody(request)) as {
      mode?: "validate" | "commit"; courseId?: string; departmentId?: string; regulation?: string;
      year?: number | string; semester?: number | string; codes?: string[];
    };
    if (body.mode !== "validate" && body.mode !== "commit") return NextResponse.json({ error: 'mode must be "validate" or "commit"' }, { status: 400 });
    if (!body.courseId || !body.departmentId) return NextResponse.json({ error: "Select a course and a department first." }, { status: 400 });
    const denied = await ownDepartmentOr403(session, body.departmentId);
    if (denied) return denied;

    const result = await new SubjectAssignService().run({
      collegeId: session.collegeId,
      courseId: body.courseId,
      departmentId: body.departmentId,
      regulation: String(body.regulation ?? ""),
      year: Number(body.year),
      semester: Number(body.semester),
      codes: Array.isArray(body.codes) ? body.codes.map(String) : [],
      actor: { uid: session.uid, name: session.email },
    }, body.mode).finally(() => { if (body.mode === "commit") expireCatalogSubjects(session.collegeId); });
    return NextResponse.json(result, { status: !result.ok ? 422 : body.mode === "commit" && result.counts.toAssign > 0 ? 201 : 200 });
  } catch (err) {
    return subjectErrorResponse(err, "[hod/subject-semester POST]");
  }
}

// Edit this department's hours / credits for one semester copy: { id, lectureHours?, tutorialHours?, practicalHours?, credits? }
export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const body = (await readJsonBody(request)) as { id?: string; lectureHours?: number; tutorialHours?: number; practicalHours?: number; credits?: number };
    if (!body.id) return NextResponse.json({ error: "The record to update is missing. Reload the page and try again." }, { status: 400 });
    const nums: [string, string, number | undefined, number][] = [
      ["lectureHours", "Lecture hours", body.lectureHours, SUBJECT_LIMITS.weeklyHours],
      ["tutorialHours", "Tutorial hours", body.tutorialHours, SUBJECT_LIMITS.weeklyHours],
      ["practicalHours", "Practical hours", body.practicalHours, SUBJECT_LIMITS.weeklyHours],
      ["credits", "Credits", body.credits, SUBJECT_LIMITS.credits],
    ];
    for (const [, label, v, max] of nums) {
      if (v !== undefined && (String(v).trim() === "" || !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > max)) {
        return NextResponse.json({ error: `${label} must be a number between 0 and ${max}.` }, { status: 400 });
      }
    }
    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("subjectSemesterAssignments").doc(body.id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Subject not found. It may have been removed." }, { status: 404 });
    const cur = snap.data() as SubjectSemesterAssignment;
    const denied = await ownDepartmentOr403(session, cur.departmentId ?? "");
    if (denied) return denied;

    const lectureHours = body.lectureHours !== undefined ? Number(body.lectureHours) : cur.lectureHours ?? 0;
    const tutorialHours = body.tutorialHours !== undefined ? Number(body.tutorialHours) : cur.tutorialHours ?? 0;
    const practicalHours = body.practicalHours !== undefined ? Number(body.practicalHours) : cur.practicalHours ?? 0;
    const credits = body.credits !== undefined ? Number(body.credits) : cur.credits ?? 0;
    const hoursPerWeek = lectureHours + tutorialHours + practicalHours;
    const prev = (cur.lectureHours ?? 0) + (cur.tutorialHours ?? 0) + (cur.practicalHours ?? 0);

    // Teaching assignments copy hoursPerWeek (it caps their timetable periods); never below the periods already placed.
    const plan = cur.departmentId && hoursPerWeek !== prev
      ? await planTeachingHoursSync(db, session.collegeId, cur.subjectId, [{ departmentId: cur.departmentId, semester: cur.semester, year: cur.year, hoursPerWeek, hoursChanged: true }])
      : { sync: [] as { ref: FirebaseFirestore.DocumentReference; hoursPerWeek: number }[], error: undefined };
    if (plan.error) return NextResponse.json({ error: plan.error }, { status: 409 });

    const now = new Date();
    const batch = new ChunkedBatch(db);
    batch.update(ref, { lectureHours, tutorialHours, practicalHours, hoursPerWeek, credits, updatedAt: now });
    for (const s of plan.sync) batch.update(s.ref, { hoursPerWeek: s.hoursPerWeek, updatedAt: now });
    try { await batch.commit(); } finally { expireCatalogSubjects(session.collegeId); }

    await writeAuditLogSafe(db, session.collegeId, {
      action: "SUBJECT_UPDATED", performedBy: session.uid, performedByName: session.email, targetId: body.id,
      details: { instance: true, by: "HOD", code: cur.subjectCode, departmentId: cur.departmentId, semester: cur.semester, lectureHours, tutorialHours, practicalHours, credits },
    });
    return NextResponse.json({ success: true, teachingAssignmentsUpdated: plan.sync.length });
  } catch (err) {
    return subjectErrorResponse(err, "[hod/subject-semester PATCH]");
  }
}

// Remove: ?subjectId&departmentId&semester&confirm=1. The HOD has seen the impact (GET ./impact) and confirmed.
// Deletes this semester's teaching assignments of the subject (with their timetable periods) and the semester copy.
// Refused (409) while any of those assignments has attendance or marks. The master subject, other departments'
// copies, and every attendance / marks / bank / result record are never touched.
export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const { searchParams } = new URL(request.url);
    const subjectId = searchParams.get("subjectId") ?? "";
    const departmentId = searchParams.get("departmentId") ?? "";
    const semester = Number(searchParams.get("semester"));
    if (!subjectId || !departmentId || !Number.isInteger(semester) || semester < 1) {
      return NextResponse.json({ error: "Select a subject, department and semester." }, { status: 400 });
    }
    if (searchParams.get("confirm") !== "1") return NextResponse.json({ error: "Confirm the removal after reviewing what it affects." }, { status: 400 });
    const denied = await ownDepartmentOr403(session, departmentId);
    if (denied) return denied;

    const db = getAdminDb();
    const impact = await loadSubjectImpact(db, session.collegeId, subjectId, departmentId, semester);
    if (!impact) return NextResponse.json({ error: "Subject not found in this semester. It may have been removed." }, { status: 404 });
    if (impact.blockers.length > 0) return NextResponse.json({ error: impact.blockers[0], impact }, { status: 409 });

    const live = await liveAssignmentsForInstance(db, session.collegeId, subjectId, departmentId, semester, impact.year ?? undefined);
    let removedPeriods = 0;
    for (const a of live) {
      const gone = await deleteAssignmentWithSlots(db, session.collegeId, a.id, session.uid);
      removedPeriods += gone?.slotCount ?? 0;
    }
    await new SubjectInstanceService(db).unassignSubjectInstance(session.collegeId, subjectId, departmentId, semester)
      .finally(() => expireCatalogSubjects(session.collegeId));

    await writeAuditLogSafe(db, session.collegeId, {
      action: "SUBJECT_UNASSIGNED", performedBy: session.uid, performedByName: session.email, targetId: subjectId,
      details: { by: "HOD", departmentId, semester, code: impact.subjectCode, teachingAssignmentsRemoved: live.length, timetablePeriodsRemoved: removedPeriods },
    });
    return NextResponse.json({ success: true, teachingAssignmentsRemoved: live.length, timetablePeriodsRemoved: removedPeriods });
  } catch (err) {
    if (err instanceof Error && err.message.includes("active faculty teaching assignments")) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return subjectErrorResponse(err, "[hod/subject-semester DELETE]");
  }
}
